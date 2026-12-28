(function () {
    const deviceStorageKey = "dmsDeviceId";

    function getDeviceId() {
        let deviceId = localStorage.getItem(deviceStorageKey);
        if (!deviceId) {
            deviceId = window.crypto && crypto.randomUUID
                ? crypto.randomUUID()
                : "web-" + Date.now() + "-" + Math.random().toString(36).slice(2);
            localStorage.setItem(deviceStorageKey, deviceId);
        }
        return deviceId;
    }

    function decodeKey(value) {
        const padding = "=".repeat((4 - value.length % 4) % 4);
        const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
        return Uint8Array.from(atob(base64), function (character) {
            return character.charCodeAt(0);
        });
    }

    async function enable() {
        if (window.Capacitor && window.Capacitor.isNativePlatform()) {
            return enableNativePush();
        }
        if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
            throw new Error("Bu brauzer Web Push dəstəkləmir.");
        }
        if (Notification.permission === "denied") {
            throw new Error("Bildiriş icazəsi brauzer parametrlərində bağlanıb.");
        }
        const permission = Notification.permission === "granted"
            ? "granted"
            : await Notification.requestPermission();
        if (permission !== "granted") {
            throw new Error("Bildiriş icazəsi verilmədi.");
        }

        const registration = await navigator.serviceWorker.register("./sw.js");
        const ready = await navigator.serviceWorker.ready;
        const config = await apiRequest({ url: API_URL + "/api/push/config/", type: "GET" });
        if (!config.web_push_public_key) {
            throw new Error("Web Push public key serverdə konfiqurasiya edilməyib.");
        }

        let subscription = await ready.pushManager.getSubscription();
        if (!subscription) {
            subscription = await ready.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: decodeKey(config.web_push_public_key)
            });
        }

        const json = subscription.toJSON();
        await apiRequest({
            url: API_URL + "/api/push/devices/",
            type: "POST",
            contentType: "application/json",
            data: JSON.stringify({
                device_id: getDeviceId(),
                platform: "web",
                endpoint: json.endpoint,
                p256dh: json.keys && json.keys.p256dh,
                auth: json.keys && json.keys.auth
            })
        });
        return true;
    }

    async function syncAndroidState(enabled) {
        const native = window.Capacitor?.Plugins?.DMSCallAudio;
        if (!native?.setPushState) return;
        const user = JSON.parse(authStore.getItem("currentUser") || "{}");
        await native.setPushState({
            enabled:enabled && !!user?.id,
            owner:enabled ? String(user?.id || "") : "",
            conversation:!document.hidden && location.pathname.endsWith("/chat.html")
                ? new URLSearchParams(location.search).get("conversation") || "" : ""
        });
    }
    let nativeListenersRegistered = false;
    let registrationResult;
    async function pushConfigured(capacitor) {
        if (capacitor.getPlatform() !== "android") return true;
        const status = await capacitor.Plugins.DMSCallAudio?.getPushStatus();
        return Boolean(status?.configured);
    }

    async function enableNativePush(resume = false) {
        const capacitor = window.Capacitor;
        const plugins = capacitor && capacitor.Plugins;
        const push = plugins && plugins.PushNotifications;
        if (!push) {
            throw new Error("Capacitor Push Notifications plugin-i yüklənməyib.");
        }

        if (!await pushConfigured(capacitor)) {
            throw new Error("Bu APK üçün Firebase konfiqurasiyası yoxdur.");
        }
        let permission = await push.checkPermissions();
        if (resume && permission.receive !== "granted") return false;
        if (permission.receive !== "granted") {
            permission = await push.requestPermissions();
        }
        if (permission.receive !== "granted") {
            throw new Error("Push bildiriş icazəsi verilmədi.");
        }

        if (!nativeListenersRegistered) {
            nativeListenersRegistered = true;
            await push.addListener("registration", async function (token) {
                try {
                    await apiRequest({
                        url: API_URL + "/api/push/devices/",
                        type: "POST",
                        contentType: "application/json",
                        data: JSON.stringify({
                            device_id: getDeviceId(),
                            platform: capacitor.getPlatform(),
                            token: token.value
                        })
                    });
                    registrationResult?.(true);
                } catch (error) {
                    registrationResult?.(false);
                }
            });
            await push.addListener("registrationError", function (error) {
                registrationResult?.(false);
            });
            await push.addListener("pushNotificationActionPerformed", function (event) {
                const data = event.notification && event.notification.data || {};
                if (data.conversation_id) {
                    openConversation(data.conversation_id, data.kind === "call" ? {
                        action: "open",
                        call_id: data.call_id,
                        from_user_id: data.from_user_id
                    } : null);
                }
            });

            if (capacitor.getPlatform() === "ios" && plugins.DMSCallKit) {
                const callKit = plugins.DMSCallKit;
                await callKit.addListener("voipToken", async function (event) {
                    try {
                        await apiRequest({
                            url: API_URL + "/api/push/devices/",
                            type: "POST",
                            contentType: "application/json",
                            data: JSON.stringify({
                                device_id: getDeviceId(),
                                platform: "ios",
                                voip_token: event.value
                            })
                        });
                    } catch (error) {
                        console.warn("APNs VoIP qeydiyyatı alınmadı.");
                    }
                });
                await callKit.addListener("callAction", function (event) {
                    if (event.conversation_id) {
                        openConversation(event.conversation_id, event);
                    }
                });
                await callKit.registerVoip();
            }

            const appPlugin = plugins.App;
            if (appPlugin && capacitor.getPlatform() === "android") {
                await appPlugin.addListener("appUrlOpen", function (event) {
                    handleNativeCallUrl(event.url);
                });
                const launch = await appPlugin.getLaunchUrl();
                if (launch && launch.url) {
                    handleNativeCallUrl(launch.url);
                }
            }
        }

        if (capacitor.getPlatform() === "android" && typeof push.createChannel === "function") {
            await push.createChannel({
                id: "dms_messages",
                name: "DMS mesajları",
                description: "Yeni DMS mesajları",
                importance: 3,
                visibility: 0,
                sound: "default",
                vibration: true
            });
            const callAudio = plugins.DMSCallAudio;
            if (!resume && callAudio && callAudio.requestFullScreenIntentPermission) {
                const permission = await callAudio.requestFullScreenIntentPermission();
                const permissionButton = buttonForCallPermission();
                if (!permission.granted && permissionButton) {
                    permissionButton.title = "Tam ekran zəng bildirişi üçün Android icazəsini verin.";
                }
            }
        }

        const registered = await new Promise((resolve) => {
            const timer = setTimeout(() => finish(false), 15000);
            function finish(success) {
                clearTimeout(timer);
                if (registrationResult === finish) registrationResult = null;
                resolve(success);
            }
            registrationResult = finish;
            push.register().catch(() => finish(false));
        });
        if (!registered) throw new Error("Cihaz bildirişlər üçün qeydiyyata alınmadı.");
        await syncAndroidState(true);
        return true;
    }

    function buttonForCallPermission() {
        return document.getElementById("pushNotificationsButton");
    }

    function openConversation(conversationId, callAction) {
        if (!/^[1-9]\d*$/.test(String(conversationId))) return;
        if (callAction) {
            const action = {
                ...callAction,
                conversation_id: String(conversationId)
            };
            sessionStorage.setItem("dmsPendingNativeCallAction", JSON.stringify(action));
            const unhandled = window.dispatchEvent(new CustomEvent("dms:native-call-action", {
                detail: action, cancelable: true
            }));
            if (!unhandled) return;
        }
        const target = "chat.html?conversation=" + encodeURIComponent(conversationId);
        if (!location.pathname.endsWith("/chat.html") ||
            new URLSearchParams(location.search).get("conversation") !== String(conversationId)) {
            location.href = target;
        }
    }

    function handleNativeCallUrl(rawUrl) {
        if (!rawUrl) {
            return;
        }
        let url;
        try {
            url = new URL(rawUrl);
        } catch (error) {
            return;
        }
        if (url.protocol !== "az.mireziz.dms:" || url.hostname !== "call") {
            return;
        }
        if (!url.searchParams.get("call_id") || sessionStorage.getItem("dmsLastNativeUrl") === rawUrl) return;
        sessionStorage.setItem("dmsLastNativeUrl", rawUrl);
        const conversationId = url.searchParams.get("conversation");
        if (!conversationId) {
            return;
        }
        openConversation(conversationId, {
            action: url.searchParams.get("action") || "open",
            call_id: url.searchParams.get("call_id"),
            from_user_id: url.searchParams.get("from_user_id")
        });
    }

    async function disable() {
        await syncAndroidState(false);
        if (window.Capacitor && window.Capacitor.isNativePlatform()) {
            const push = window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications;
            if (push && await pushConfigured(window.Capacitor)) {
                await push.unregister();
            }
            return apiRequest({
                url: API_URL + "/api/push/devices/" + encodeURIComponent(getDeviceId()) + "/",
                type: "DELETE"
            });
        }
        const registration = await navigator.serviceWorker?.getRegistration();
        const subscription = await registration?.pushManager?.getSubscription();
        if (subscription) {
            await subscription.unsubscribe();
        }
        return apiRequest({
            url: API_URL + "/api/push/devices/" + encodeURIComponent(getDeviceId()) + "/",
            type: "DELETE"
        });
    }

    window.DMSNotifications = { enable, disable, syncAndroidState };

    document.addEventListener("DOMContentLoaded", function () {
        const native = window.Capacitor?.isNativePlatform();
        const active = localStorage.getItem("dmsPushEnabled")==="1";
        if (!native && "serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(()=>{});
        if (native && authStore.getItem("accessToken")) {
            const syncVisibility = () => syncAndroidState(localStorage.getItem("dmsPushEnabled")==="1").catch(()=>{});
            document.addEventListener("visibilitychange",syncVisibility);
            syncVisibility();
            const onIndex = location.pathname.endsWith("/index.html") || location.pathname.endsWith("/");
            if (active && !onIndex) enableNativePush(true).catch(()=>{});
            const plugin = window.Capacitor.Plugins.App;
            plugin?.addListener("appStateChange",({isActive})=>{
                if (isActive) window.dispatchEvent(new Event("online"));
            });
            if (location.pathname.endsWith("/index.html") || location.pathname.endsWith("/")) {
                location.replace("./chats.html");
                return;
            }
        }
        const button = document.getElementById("pushNotificationsButton");
        if (button) {
            function renderButton(enabled) {
                button.setAttribute("aria-pressed",String(enabled));
                button.textContent = enabled ? "Bu cihazda bildirişləri söndür" : "Bu cihazda bildirişləri aktiv et";
            }
            renderButton(active);
            button.addEventListener("click", async function () {
                button.disabled = true;
                try {
                    const next = localStorage.getItem("dmsPushEnabled")!=="1";
                    await (next ? enable() : disable());
                    localStorage.setItem("dmsPushEnabled",next?"1":"0");
                    renderButton(next);
                } catch (error) {
                    button.title = error.message;
                    button.textContent = error.message;
                } finally {
                    button.disabled = false;
                }
            });
        }

        const messagePreference = document.getElementById("messagePushPreference");
        const callPreference = document.getElementById("callPushPreference");
        if (!messagePreference || !callPreference || typeof apiRequest !== "function") {
            return;
        }

        const preview = document.getElementById("previewPreference");
        preview.addEventListener("change",()=>savePreferences(preview,"previews_enabled"));
        const preferenceUrl = API_URL + "/api/notification-preferences/";
        let preferencesRequested = false;
        function loadPreferences() {
            if (preferencesRequested) return;
            preferencesRequested = true;
            const inputs = [preview,messagePreference,callPreference];
            inputs.forEach(input=>{input.disabled=true;});
            apiRequest({url:preferenceUrl}).then(preferences=>{
                preview.checked = !!preferences.previews_enabled;
                messagePreference.checked = !!preferences.messages_enabled;
                callPreference.checked = !!preferences.calls_enabled;
            }, ()=>{preferencesRequested=false;}).always(()=>{
                inputs.forEach(input=>{input.disabled=false;});
            });
        }
        if (localStorage.getItem("dmsCurrentPage")==="profile") loadPreferences();
        document.querySelector('[data-page="profile"]')?.addEventListener("click",loadPreferences);

        function savePreferences(changedInput, field) {
            changedInput.disabled = true;
            apiRequest({
                url: preferenceUrl,
                type: "PUT",
                contentType: "application/json",
                data: JSON.stringify({ [field]: changedInput.checked })
            }).then(function () {
                changedInput.disabled = false;
            }, function (error) {
                changedInput.checked = !changedInput.checked;
                console.warn("Bildiriş tənzimi saxlanmadı:", error);
                changedInput.disabled = false;
            });
        }

        messagePreference.addEventListener("change", function () {
            savePreferences(messagePreference, "messages_enabled");
        });
        callPreference.addEventListener("change", function () {
            savePreferences(callPreference, "calls_enabled");
        });
    });
}());
