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

    let nativeListenersRegistered = false;

    async function enableNativePush() {
        const capacitor = window.Capacitor;
        const plugins = capacitor && capacitor.Plugins;
        const push = plugins && plugins.PushNotifications;
        if (!push) {
            throw new Error("Capacitor Push Notifications plugin-i yüklənməyib.");
        }

        let permission = await push.checkPermissions();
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
                } catch (error) {
                    console.error("Native push cihazı serverdə qeydiyyata alınmadı:", error);
                }
            });
            await push.addListener("registrationError", function (error) {
                console.error("Native push qeydiyyatı uğursuz oldu:", error);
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
                        console.error("APNs VoIP token qeydiyyatı alınmadı:", error);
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
            if (appPlugin) {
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
                visibility: 1,
                sound: "default",
                vibration: true
            });
            const callAudio = plugins.DMSCallAudio;
            if (callAudio && callAudio.requestFullScreenIntentPermission) {
                const permission = await callAudio.requestFullScreenIntentPermission();
                const permissionButton = buttonForCallPermission();
                if (!permission.granted && permissionButton) {
                    permissionButton.title = "Tam ekran zəng bildirişi üçün Android icazəsini verin.";
                }
            }
        }

        await push.register();
        return true;
    }

    function buttonForCallPermission() {
        return document.getElementById("pushNotificationsButton");
    }

    function openConversation(conversationId, callAction) {
        if (callAction) {
            const action = {
                ...callAction,
                conversation_id: String(conversationId)
            };
            sessionStorage.setItem("dmsPendingNativeCallAction", JSON.stringify(action));
            window.dispatchEvent(new CustomEvent("dms:native-call-action", { detail: action }));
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
        if (url.hostname !== "call" && url.pathname !== "/call") {
            return;
        }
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
        if (window.Capacitor && window.Capacitor.isNativePlatform()) {
            const push = window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications;
            if (push) {
                await push.unregister();
            }
            return apiRequest({
                url: API_URL + "/api/push/devices/" + encodeURIComponent(getDeviceId()) + "/",
                type: "DELETE"
            });
        }
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) {
            await subscription.unsubscribe();
        }
        return apiRequest({
            url: API_URL + "/api/push/devices/" + encodeURIComponent(getDeviceId()) + "/",
            type: "DELETE"
        });
    }

    window.DMSNotifications = { enable: enable, disable: disable };

    document.addEventListener("DOMContentLoaded", function () {
        const button = document.getElementById("pushNotificationsButton");
        if (button) {
            button.addEventListener("click", async function () {
                button.disabled = true;
                try {
                    await enable();
                    button.textContent = "Brauzer bildirişləri aktivdir";
                    button.setAttribute("aria-pressed", "true");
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

        const preferenceUrl = API_URL + "/api/notification-preferences/";
        apiRequest({ url: preferenceUrl, type: "GET" }).then(function (preferences) {
            messagePreference.checked = Boolean(preferences.messages_enabled);
            callPreference.checked = Boolean(preferences.calls_enabled);
        }, function (error) {
            console.warn("Bildiriş tənzimləri yüklənmədi:", error);
        });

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
