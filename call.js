$(document).ready(function () {

    // ==========================================
    // CALL ELEMENTS
    // ==========================================

    const $audioCallButton = $("#audioCallButton");
    const $callModal = $("#callModal");

    const $callUserAvatar = $("#callUserAvatar");
    const $callUserName = $("#callUserName");
    const $callStatus = $("#callStatus");
    const $callDuration = $("#callDuration");

    const $callIncomingActions = $("#callIncomingActions");
    const $callActiveActions = $("#callActiveActions");

    const $acceptCallButton = $("#acceptCallButton");
    const $rejectCallButton = $("#rejectCallButton");
    const $endCallButton = $("#endCallButton");

    const $toggleMuteButton = $("#toggleMuteButton");
    const $toggleSpeakerButton = $("#toggleSpeakerButton");
    const $toggleMicrophoneDeviceButton = $("#toggleMicrophoneDeviceButton");
    const $nativeAudioRouteSelect = $("#nativeAudioRouteSelect");
    const nativeCallAudio = window.Capacitor && window.Capacitor.Plugins
        ? window.Capacitor.Plugins.DMSCallAudio
        : null;
    const nativeCallKit = window.Capacitor && window.Capacitor.Plugins
        ? window.Capacitor.Plugins.DMSCallKit
        : null;


    // ==========================================
    // CALL STATE
    // ==========================================

    let callState = "idle";

    let isMuted = true;
    let isSpeakerOutput = false;

    let defaultMicrophoneDeviceId = null;
    let currentMicrophoneDeviceId = null;
    let alternateMicrophoneDeviceId = null;

    let defaultMicrophoneLabel = "";
    let currentMicrophoneLabel = "";

    let isExternalMicrophone = false;
    let isSwitchingMicrophone = false;

    let callTimer = null;
    let callSeconds = 0;

    let callStartedAt = null;

    let callAudioStream = null;
    let microphoneRequestId = 0;

    let peerConnection = null;
    let remoteAudioStream = null;
    let remoteAudioElement = null;

    let pendingIceCandidates = [];

    let callTargetUserId = null;
    let callConversationId = null;
    let callId = null;
    let ringTimer;
    function ringDeadline() {
        clearTimeout(ringTimer);
        ringTimer = setTimeout(() => {
            if (callState === "calling" || callState === "incoming") {
                if (isCallInitiator) sendCallSignal("call_end", {});
                resetCall(false);
            }
        }, 60000);
    }

    let isCallInitiator = false;
    let isRemoteDescriptionSet = false;
    let isEndingCall = false;
    let isNegotiating = false;
    let iceRestartTimer = null;
    let iceRestartAttempts = 0;


    // ==========================================
    // CALL AUDIO MODE
    // ==========================================

    function setCallAudioMode() {

        if (nativeCallAudio) {
            nativeCallAudio.startCallAudio().then(updateNativeAudioRoutes).catch(function (error) {
                console.warn("Native zəng səs rejimi qurulmadı:", error);
            });
            return true;
        }
        if (nativeCallKit) {
            nativeCallKit.startCallAudio().catch(function (error) {
                console.warn("iOS zəng audio sessiyası qurulmadı:", error);
            });
            return true;
        }

        try {

            if ("audioSession" in navigator) {

                navigator.audioSession.type = "play-and-record";

                console.log("Audio rejimi: play-and-record");

                return true;

            }

            console.warn(
                "Bu brauzer Audio Session API dəstəkləmir."
            );

            return false;

        } catch (error) {

            console.error("Audio rejimi dəyişdirilmədi:", error);

            return false;

        }

    }


    async function updateNativeAudioRoutes() {
        if (!nativeCallAudio || !$nativeAudioRouteSelect.length) {
            return;
        }
        try {
            const result = await nativeCallAudio.listDevices();
            const devices = result.devices || [];
            $nativeAudioRouteSelect.empty().append(
                $("<option>").val("system").text("Avtomatik çıxış")
            );
            devices.forEach(function (device) {
                $nativeAudioRouteSelect.append(
                    $("<option>").val(String(device.id)).text(device.label)
                );
            });
            $nativeAudioRouteSelect.prop("hidden", false);
            if (Number(result.selectedId) >= 0) {
                $nativeAudioRouteSelect.val(String(result.selectedId));
            } else {
                $nativeAudioRouteSelect.val("system");
            }
        } catch (error) {
            console.warn("Android səs çıxışları oxunmadı:", error);
        }
    }


    // ==========================================
    // ICE SERVERS
    // ==========================================

    const iceServers = {
        iceServers: [
            {
                urls: "stun:stun.relay.metered.ca:80"
            },
            {
                urls: "turn:middle-east.relay.metered.ca:80",
                username: "22e964ddf1698d218c3e3a47",
                credential: "WS/apdJKbgQh6krZ"
            },
            {
                urls: "turn:middle-east.relay.metered.ca:80?transport=tcp",
                username: "22e964ddf1698d218c3e3a47",
                credential: "WS/apdJKbgQh6krZ"
            },
            {
                urls: "turn:middle-east.relay.metered.ca:443",
                username: "22e964ddf1698d218c3e3a47",
                credential: "WS/apdJKbgQh6krZ"
            },
            {
                urls: "turns:middle-east.relay.metered.ca:443?transport=tcp",
                username: "22e964ddf1698d218c3e3a47",
                credential: "WS/apdJKbgQh6krZ"
            }
        ]
    };


    // ==========================================
    // MICROPHONE HELPERS
    // ==========================================

    function isExternalMicrophoneLabel(label) {

        return /(bluetooth|headset|headphone|airpods|earbuds|usb|wired|hands.?free|external|qulaqlıq)/i
            .test(label || "");

    }


    function isInternalMicrophoneLabel(label) {

        return /(built.?in|internal|microphone array|array|iphone|ipad|macbook|internal microphone|daxili)/i
            .test(label || "");

    }


    function getPhysicalMicrophones(devices) {

        return devices.filter(function (device) {

            return (
                device.kind === "audioinput" &&
                device.deviceId &&
                device.deviceId !== "default" &&
                device.deviceId !== "communications"
            );

        });

    }


    function getMicrophoneType(device) {

        if (!device) {
            return "unknown";
        }

        if (isExternalMicrophoneLabel(device.label)) {
            return "external";
        }

        if (isInternalMicrophoneLabel(device.label)) {
            return "internal";
        }

        return "unknown";

    }


    async function getAvailableMicrophones() {

        if (
            !navigator.mediaDevices ||
            !navigator.mediaDevices.enumerateDevices
        ) {
            return [];
        }

        const devices = await navigator.mediaDevices.enumerateDevices();

        return getPhysicalMicrophones(devices);

    }


    function getAudioTransceiver() {

        if (!peerConnection) {
            return null;
        }

        return peerConnection.getTransceivers().find(function (transceiver) {

            return (
                transceiver.sender &&
                transceiver.receiver &&
                transceiver.receiver.track &&
                transceiver.receiver.track.kind === "audio"
            );

        }) || null;

    }


    function getMicrophoneDeviceById(devices, deviceId) {

        if (!deviceId) {
            return null;
        }

        return devices.find(function (device) {

            return device.deviceId === deviceId;

        }) || null;

    }


    // ==========================================
    // CURRENT CHAT USER
    // ==========================================

    function getChatUser() {

        const otherUser = window.DMSOtherUser || {};

        const userName = $("#chatUserName").text().trim();
        const userAvatar = $("#chatUserAvatar").text().trim();

        return {
            id: otherUser.id || null,
            name: userName || "İstifadəçi",
            avatar: userAvatar || "U"
        };

    }


    // ==========================================
    // GET CURRENT USER ID
    // ==========================================

    function getCurrentUserId() {

        if (
            !window.DMSCallSocket ||
            typeof window.DMSCallSocket.getCurrentUser !== "function"
        ) {
            return null;
        }

        const currentUser = window.DMSCallSocket.getCurrentUser();

        return currentUser && currentUser.id
            ? String(currentUser.id)
            : null;

    }


    // ==========================================
    // GET CURRENT CONVERSATION ID
    // ==========================================

    function getCurrentConversationId() {

        const urlParams = new URLSearchParams(
            window.location.search
        );

        return urlParams.get("conversation");

    }


    // ==========================================
    // SEND CALL SIGNAL
    // ==========================================

    function sendCallSignal(type, extraData, targetUserId) {

        if (
            !window.DMSCallSocket ||
            typeof window.DMSCallSocket.sendSignal !== "function"
        ) {
            console.error("Call WebSocket mövcud deyil.");
            return false;
        }

        const recipientId = targetUserId || callTargetUserId;

        if (!recipientId) {
            console.error("Zəng ediləcək istifadəçinin ID-si yoxdur.");
            return false;
        }

        if (!callConversationId) {
            console.error("Zəng üçün conversation_id yoxdur.");
            return false;
        }

        const signal = Object.assign(
            {},
            extraData || {},
            {
                type: type,
                to_user_id: Number(recipientId),
                conversation_id: Number(callConversationId),
                call_id: callId
            }
        );

        try {

            return window.DMSCallSocket.sendSignal(signal) === true;

        } catch (error) {

            console.error("Zəng siqnalı göndərilmədi:", error);

            return false;

        }

    }


    // ==========================================
    // UPDATE CALL USER
    // ==========================================

    function updateCallUser() {

        const user = getChatUser();

        $callUserName.text(user.name);
        $callUserAvatar.find("span").text(user.avatar);

    }


    // ==========================================
    // MICROPHONE BUTTON
    // ==========================================

    function updateMicrophoneButton() {

        $toggleMuteButton
            .toggleClass("muted", isMuted)
            .attr("aria-pressed", String(isMuted))
            .attr(
                "aria-label",
                isMuted
                    ? "Mikrofonu aktiv et"
                    : "Mikrofonu söndür"
            );

        $toggleMuteButton
            .find("i")
            .toggleClass("fa-microphone-slash", isMuted)
            .toggleClass("fa-microphone", !isMuted);

    }


    // ==========================================
    // MICROPHONE SWITCH BUTTON
    // ==========================================

    function updateSpeakerButton() {

        $toggleSpeakerButton
            .toggleClass("speaker-off", !isSpeakerOutput)
            .attr("aria-pressed", String(isSpeakerOutput))
            .attr(
                "aria-label",
                isSpeakerOutput
                    ? "Sistem səs çıxışına keç"
                    : "Alternativ səs çıxışına keç"
            );

        $toggleSpeakerButton
            .find("i")
            .toggleClass("fa-volume-xmark", !isSpeakerOutput)
            .toggleClass("fa-volume-high", isSpeakerOutput);

    }


    function updateMicrophoneDeviceButton() {
        $toggleMicrophoneDeviceButton
            .toggleClass("muted", !isExternalMicrophone)
            .attr("aria-pressed", String(isExternalMicrophone))
            .attr(
                "aria-label",
                isExternalMicrophone ? "Daxili mikrofona keç" : "Xarici mikrofona keç"
            );
        $toggleMicrophoneDeviceButton
            .find("i")
            .toggleClass("fa-microphone-slash", !isExternalMicrophone)
            .toggleClass("fa-microphone", isExternalMicrophone);

    }


    // ==========================================
    // CALL ACTIONS
    // ==========================================

    function showIncomingActions() {

        $callIncomingActions
            .prop("hidden", false)
            .show();

        $callActiveActions
            .prop("hidden", true)
            .hide();

    }


    function showActiveActions() {

        $callIncomingActions
            .prop("hidden", true)
            .hide();

        $callActiveActions
            .prop("hidden", false)
            .show();

    }


    // ==========================================
    // CREATE REMOTE AUDIO ELEMENT
    // ==========================================

    function createRemoteAudioElement() {

        if (!remoteAudioElement) {

            remoteAudioElement = document.createElement("audio");

            remoteAudioElement.id = "dmsRemoteAudio";
            remoteAudioElement.autoplay = true;
            remoteAudioElement.playsInline = true;

            remoteAudioElement.setAttribute("autoplay", "");
            remoteAudioElement.setAttribute("playsinline", "");

            remoteAudioElement.style.display = "none";

            document.body.appendChild(remoteAudioElement);

        }

        return remoteAudioElement;

    }


    // ==========================================
    // CREATE WEBRTC CONNECTION
    // ==========================================

    async function createPeerConnection() {

        if (peerConnection) {
            return peerConnection;
        }

        if (!window.RTCPeerConnection) {

            $callStatus.text(
                "Bu brauzer WebRTC zənglərini dəstəkləmir."
            );

            return null;

        }

        try {

            peerConnection = new RTCPeerConnection(iceServers);

        } catch (error) {

            console.error("WebRTC bağlantısı yaradıla bilmədi:", error);

            $callStatus.text("WebRTC bağlantısı yaradıla bilmədi.");

            return null;

        }

        remoteAudioStream = new MediaStream();

        createRemoteAudioElement();

        remoteAudioElement.srcObject = remoteAudioStream;


        peerConnection.ontrack = async function (event) {

            if (!remoteAudioElement || !event.track) {
                return;
            }

            if (event.track.kind !== "audio") {
                return;
            }

            if (event.streams && event.streams[0]) {

                remoteAudioStream = event.streams[0];

            } else {

                const existingTrack = remoteAudioStream
                    .getTracks()
                    .some(function (track) {
                        return track.id === event.track.id;
                    });

                if (!existingTrack) {
                    remoteAudioStream.addTrack(event.track);
                }

            }

            remoteAudioElement.srcObject = remoteAudioStream;

            event.track.onmute = function () {
                console.warn("Qarşı tərəfin audio treki səssizləşdi.");
            };

            event.track.onunmute = async function () {

                try {
                    setCallAudioMode();
                    await remoteAudioElement.play();
                } catch (error) {
                    console.warn("Audio başladılmadı:", error);
                }

            };

            try {
                setCallAudioMode();

                await remoteAudioElement.play();

            } catch (error) {

                console.warn(
                    "Audio avtomatik başlamadı:",
                    error
                );

                $callStatus.text(
                    "Səsi eşitmək üçün ekrana toxunun və dinamiki yoxlayın."
                );

            }

        };


        peerConnection.onicecandidate = function (event) {

            if (
                !event.candidate ||
                callState === "idle" ||
                callState === "ending"
            ) {
                return;
            }

            sendCallSignal(
                "ice_candidate",
                {
                    candidate: event.candidate.toJSON()
                }
            );

        };


        peerConnection.onconnectionstatechange = function () {

            if (!peerConnection) {
                return;
            }

            const state = peerConnection.connectionState;

            console.log("WebRTC connection state:", state);

            if (state === "connected") {

                callState = "active";

                $callStatus.text("Zəng aktivdir");

                showActiveActions();

                startCallTimer();
                if (nativeCallAudio) {
                    nativeCallAudio.keepCallActive().catch(() => {
                        $callStatus.text("Zəngi davam etdirmək üçün tətbiqi açıq saxlayın");
                    });
                }
                if (nativeCallKit && callId) {
                    nativeCallKit.markCallConnected({ callId: callId }).catch(function (error) {
                        console.warn("CallKit zəngin qoşulduğunu almadı:", error);
                    });
                }

            } else if (state === "connecting") {

                $callStatus.text("Bağlantı yaradılır...");

            } else if (state === "disconnected") {

                $callStatus.text(
                    "Bağlantı kəsildi. Yenidən qoşulma gözlənilir..."
                );

            } else if (state === "failed") {

                $callStatus.text(
                    "Bağlantı uğursuz oldu. Şəbəkəni yoxlayın."
                );

                stopCallTimer();
                scheduleIceRestart();

            } else if (state === "closed") {

                stopCallTimer();

            }

        };


        peerConnection.oniceconnectionstatechange = function () {

            if (!peerConnection) {
                return;
            }

            const state = peerConnection.iceConnectionState;

            console.log("WebRTC ICE state:", state);

            if (
                state === "connected" ||
                state === "completed"
            ) {

                iceRestartAttempts = 0;
                if (iceRestartTimer) {
                    clearTimeout(iceRestartTimer);
                    iceRestartTimer = null;
                }

                if (
                    callState !== "idle" &&
                    callState !== "ending"
                ) {

                    callState = "active";

                    $callStatus.text("Zəng aktivdir");

                    showActiveActions();

                    startCallTimer();

                }

            } else if (state === "failed") {

                $callStatus.text(
                    "Şəbəkə bağlantısı uğursuz oldu. TURN server lazım ola bilər."
                );

                stopCallTimer();

            }

        };

        return peerConnection;

    }


    // ==========================================
    // ENSURE AUDIO TRANSCEIVER
    // ==========================================

    function scheduleIceRestart() {
        if (!isCallInitiator || callState === "idle" || callState === "ending" || iceRestartTimer) {
            return;
        }
        if (iceRestartAttempts >= 3) {
            $callStatus.text("Şəbəkə bərpa olunmadı. Zəngi yenidən başlatmaq lazımdır.");
            return;
        }
        iceRestartTimer = setTimeout(async function () {
            iceRestartTimer = null;
            if (!peerConnection || peerConnection.iceConnectionState === "connected" || peerConnection.iceConnectionState === "completed") {
                return;
            }
            try {
                iceRestartAttempts++;
                $callStatus.text("Şəbəkə dəyişdi. Zəng bağlantısı bərpa edilir...");
                if (typeof peerConnection.restartIce === "function") {
                    peerConnection.restartIce();
                }
                const offer = await peerConnection.createOffer({ iceRestart: true });
                await peerConnection.setLocalDescription(offer);
                sendCallSignal("ice_restart_offer", { description: peerConnection.localDescription });
            } catch (error) {
                console.warn("ICE bağlantısı yenilənmədi:", error);
                scheduleIceRestart();
            }
        }, 1200 * Math.max(1, iceRestartAttempts + 1));
    }


    async function handleIceRestartOffer(data) {
        if (!peerConnection || !data.description) {
            return;
        }
        try {
            await peerConnection.setRemoteDescription(new RTCSessionDescription(data.description));
            const answer = await peerConnection.createAnswer();
            await peerConnection.setLocalDescription(answer);
            sendCallSignal("ice_restart_answer", { description: peerConnection.localDescription });
        } catch (error) {
            console.warn("ICE restart təklifi qəbul edilmədi:", error);
        }
    }


    function ensureAudioTransceiver() {

        if (!peerConnection) {
            return null;
        }

        let audioTransceiver = peerConnection
            .getTransceivers()
            .find(function (transceiver) {

                return (
                    transceiver.receiver &&
                    transceiver.receiver.track &&
                    transceiver.receiver.track.kind === "audio"
                );

            });

        if (!audioTransceiver) {

            audioTransceiver = peerConnection.addTransceiver(
                "audio",
                {
                    direction: "sendrecv"
                }
            );

        } else if (audioTransceiver.direction !== "sendrecv") {

            audioTransceiver.direction = "sendrecv";

        }

        return audioTransceiver;

    }


    // ==========================================
    // ACTIVATE MICROPHONE
    // ==========================================

    async function activateMicrophone() {

        if (
            callState !== "calling" &&
            callState !== "incoming" &&
            callState !== "active"
        ) {
            return false;
        }

        if (
            callAudioStream &&
            callAudioStream.getAudioTracks().some(function (track) {
                return track.readyState === "live";
            })
        ) {

            const existingTrack = callAudioStream.getAudioTracks()[0];

            existingTrack.enabled = true;

            const existingTransceiver = ensureAudioTransceiver();

            if (
                existingTransceiver &&
                existingTransceiver.sender.track !== existingTrack
            ) {

                await existingTransceiver.sender.replaceTrack(existingTrack);

            }

            isMuted = false;

            updateMicrophoneButton();

            return true;

        }

        if (
            !navigator.mediaDevices ||
            !navigator.mediaDevices.getUserMedia
        ) {

            $callStatus.text(
                "Mikrofon üçün HTTPS və ya localhost lazımdır."
            );

            return false;

        }

        const requestId = ++microphoneRequestId;

        $toggleMuteButton.prop("disabled", true);

        let stream = null;

        try {

            stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                },
                video: false
            });

            if (
                requestId !== microphoneRequestId ||
                callState === "idle" ||
                callState === "ending"
            ) {

                stream.getTracks().forEach(function (track) {
                    track.stop();
                });

                return false;

            }

            const audioTrack = stream.getAudioTracks()[0];

            if (!audioTrack) {

                stream.getTracks().forEach(function (track) {
                    track.stop();
                });

                $callStatus.text("Mikrofon audio treki əldə edilmədi.");

                return false;

            }

            if (!peerConnection && !(await createPeerConnection())) {

                stream.getTracks().forEach(function (track) {
                    track.stop();
                });

                return false;

            }

            const transceiver = ensureAudioTransceiver();

            if (!transceiver) {

                stream.getTracks().forEach(function (track) {
                    track.stop();
                });

                return false;

            }

            audioTrack.enabled = true;

            await transceiver.sender.replaceTrack(audioTrack);

            if (
                requestId !== microphoneRequestId ||
                callState === "idle" ||
                callState === "ending"
            ) {

                stream.getTracks().forEach(function (track) {
                    track.stop();
                });

                return false;

            }

            if (callAudioStream) {

                callAudioStream.getTracks().forEach(function (track) {
                    track.stop();
                });

            }

            callAudioStream = stream;

            currentMicrophoneDeviceId =
                audioTrack.getSettings().deviceId || null;

            currentMicrophoneLabel = audioTrack.label || "";

            // İlkin seçilmiş mikrofonu yadda saxla.

            if (!defaultMicrophoneDeviceId) {

                defaultMicrophoneDeviceId =
                    currentMicrophoneDeviceId;

                defaultMicrophoneLabel =
                    currentMicrophoneLabel;

            }

            // Mikrofonun növünü müəyyən et.

            const microphoneType = getMicrophoneType({
                deviceId: currentMicrophoneDeviceId,
                label: currentMicrophoneLabel
            });

            isExternalMicrophone =
                microphoneType === "external";

            // Brauzerin təqdim etdiyi cihazları yoxla.

            try {

                const devices = await getAvailableMicrophones();

                const currentDevice = getMicrophoneDeviceById(
                    devices,
                    currentMicrophoneDeviceId
                );

                if (currentDevice) {

                    currentMicrophoneLabel = currentDevice.label || currentMicrophoneLabel;

                }

                if (!defaultMicrophoneLabel) {
                    defaultMicrophoneLabel = currentMicrophoneLabel;
                }

            } catch (deviceError) {

                console.warn(
                    "Mikrofon siyahısı əldə edilmədi:",
                    deviceError
                );

            }

            isMuted = false;

            updateMicrophoneButton();

            updateSpeakerButton();
            updateMicrophoneDeviceButton();

            return true;

        } catch (error) {

            if (stream) {

                stream.getTracks().forEach(function (track) {
                    track.stop();
                });

            }

            console.error("Mikrofon xətası:", error);

            isMuted = true;

            updateMicrophoneButton();

            if (
                error.name === "NotAllowedError" ||
                error.name === "PermissionDeniedError"
            ) {

                $callStatus.text("Mikrofon icazəsi verilməyib.");

            } else if (error.name === "NotFoundError") {

                $callStatus.text("Mikrofon tapılmadı.");

            } else if (error.name === "NotReadableError") {

                $callStatus.text("Mikrofon istifadə edilə bilmir.");

            } else {

                $callStatus.text(
                    "Mikrofonu aktivləşdirmək mümkün olmadı."
                );

            }

            return false;

        } finally {

            if (requestId === microphoneRequestId) {
                $toggleMuteButton.prop("disabled", false);
            }

        }

    }


    // ==========================================
    // STOP MICROPHONE
    // ==========================================

    function stopMicrophone() {

        microphoneRequestId++;

        const transceiver = getAudioTransceiver();

        if (transceiver) {

            transceiver.sender.replaceTrack(null).catch(function (error) {
                console.warn("Mikrofon treki ayrılmadı:", error);
            });

        }

        if (callAudioStream) {

            callAudioStream.getTracks().forEach(function (track) {
                track.stop();
            });

            callAudioStream = null;

        }

    }


    // ==========================================
    // CREATE CALL OFFER
    // ==========================================

    async function createCallOffer() {

        if (isNegotiating) {
            return;
        }

        isNegotiating = true;

        try {

            if (!peerConnection) {
                return;
            }

            const transceiver = ensureAudioTransceiver();

            if (!transceiver) {
                throw new Error("Audio transceiver yaradılmadı.");
            }

            const offer = await peerConnection.createOffer();

            await peerConnection.setLocalDescription(offer);

            const sent = sendCallSignal(
                "call_offer",
                {
                    description: {
                        type: peerConnection.localDescription.type,
                        sdp: peerConnection.localDescription.sdp
                    }
                }
            );

            if (!sent) {

                $callStatus.text(
                    "Zəng siqnalı göndərilmədi. WebSocket bağlantısını yoxlayın."
                );

            }

        } catch (error) {

            console.error("Zəng təklifi yaradılmadı:", error);

            $callStatus.text("Zəng başlatmaq mümkün olmadı.");

        } finally {

            isNegotiating = false;

        }

    }


    // ==========================================
    // OPEN CALL MODAL
    // ==========================================

    async function openCallModal() {

        if (callState !== "idle") {
            return;
        }

        const user = getChatUser();

        if (
            !user.id ||
            String(user.id) === String(getCurrentUserId())
        ) {

            alert("Zəng ediləcək istifadəçi tapılmadı.");

            return;

        }

        callConversationId = getCurrentConversationId();
        callId = window.crypto && typeof window.crypto.randomUUID === "function"
            ? window.crypto.randomUUID()
            : "call-" + Date.now() + "-" + Math.random().toString(36).slice(2);

        if (!callConversationId) {

            alert("Cari söhbətin ID-si tapılmadı.");

            return;

        }

        callTargetUserId = user.id;

        isCallInitiator = true;

        callStartedAt = null;

        isRemoteDescriptionSet = false;

        pendingIceCandidates = [];

        callState = "calling";
        ringDeadline();

        if (nativeCallKit) {
            try {
                await nativeCallKit.startOutgoingCall({
                    callId: callId,
                    conversationId: String(callConversationId),
                    userId: String(user.id),
                    name: user.name
                });
            } catch (error) {
                console.warn("CallKit outgoing call UI açıla bilmədi:", error);
                $callStatus.text("iOS zəng interfeysi açıla bilmədi.");
                resetCall(false);
                return;
            }
        }

        setCallAudioMode();

        isMuted = true;

        defaultMicrophoneDeviceId = null;
        currentMicrophoneDeviceId = null;
        alternateMicrophoneDeviceId = null;

        defaultMicrophoneLabel = "";
        currentMicrophoneLabel = "";

        isExternalMicrophone = false;
        isSwitchingMicrophone = false;

        callSeconds = 0;

        stopCallTimer();

        updateCallUser();

        $callStatus.text("Mikrofon aktivləşdirilir...");

        $callDuration
            .text("00:00")
            .prop("hidden", true)
            .hide();

        showActiveActions();

        $callModal
            .prop("hidden", false)
            .attr("aria-hidden", "false")
            .show();

        $("body").css("overflow", "hidden");

        updateMicrophoneButton();

        updateSpeakerButton();
        updateMicrophoneDeviceButton();

        if (!(await createPeerConnection())) {

            resetCall(false);

            return;

        }

        const microphoneEnabled = await activateMicrophone();

        if (
            !microphoneEnabled ||
            callState !== "calling"
        ) {

            $callStatus.text(
                "Mikrofon aktivləşmədi. Mikrofon icazəsini yoxlayın."
            );

            return;

        }

        $callStatus.text("Zəng edilir...");

        await createCallOffer();

    }


    // ==========================================
    // FLUSH PENDING ICE CANDIDATES
    // ==========================================

    async function flushPendingIceCandidates() {

        if (
            !peerConnection ||
            !peerConnection.remoteDescription
        ) {
            return;
        }

        while (
            pendingIceCandidates.length > 0 &&
            peerConnection &&
            peerConnection.remoteDescription
        ) {

            const candidate = pendingIceCandidates.shift();

            try {

                await peerConnection.addIceCandidate(
                    new RTCIceCandidate(candidate)
                );

            } catch (error) {

                console.warn("ICE candidate əlavə edilmədi:", error);

            }

        }

    }


    // ==========================================
    // HANDLE INCOMING CALL OFFER
    // ==========================================

    async function handleCallOffer(data) {

        const currentUserId = getCurrentUserId();

        if (
            currentUserId &&
            String(data.from_user_id) === currentUserId
        ) {
            return;
        }

        if (
            !data.description ||
            data.description.type !== "offer" ||
            !data.description.sdp ||
            !data.conversation_id
        ) {
            return;
        }

        if (callState !== "idle") {

            if (callId && data.call_id && String(callId) === String(data.call_id)) {
                return;
            }

            const previousConversationId = callConversationId;

            callConversationId = data.conversation_id;

            sendCallSignal(
                "call_busy",
                {},
                data.from_user_id
            );

            callConversationId = previousConversationId;

            return;

        }

        callTargetUserId = data.from_user_id;
        callConversationId = data.conversation_id;
        callId = data.call_id || ("call-" + data.conversation_id + "-" + data.from_user_id);

        isCallInitiator = false;

        callStartedAt = null;

        isRemoteDescriptionSet = false;

        pendingIceCandidates = [];

        callState = "incoming";
        ringDeadline();

        if (Array.isArray(data.candidates)) {
            pendingIceCandidates = data.candidates.filter(function (candidate) {
                return candidate && typeof candidate.candidate === "string" && candidate.candidate.length <= 4096;
            }).slice(0, 64);
        }

        isMuted = true;

        defaultMicrophoneDeviceId = null;
        currentMicrophoneDeviceId = null;
        alternateMicrophoneDeviceId = null;

        defaultMicrophoneLabel = "";
        currentMicrophoneLabel = "";

        isExternalMicrophone = false;
        isSwitchingMicrophone = false;

        callSeconds = 0;

        stopCallTimer();

        $callUserName.text(data.caller_name || "Gələn zəng");
        $callUserAvatar.find("span").text("U");

        $callStatus.text("Gələn səsli zəng...");

        $callDuration
            .text("00:00")
            .prop("hidden", true)
            .hide();

        showIncomingActions();

        $callModal
            .prop("hidden", false)
            .attr("aria-hidden", "false")
            .show();

        $("body").css("overflow", "hidden");

        updateMicrophoneButton();

        updateSpeakerButton();
        updateMicrophoneDeviceButton();

        if (!(await createPeerConnection())) {

            resetCall(false);

            return;

        }

        try {

            await peerConnection.setRemoteDescription(
                new RTCSessionDescription(data.description)
            );

            isRemoteDescriptionSet = true;

            await flushPendingIceCandidates();

            applyPendingNativeCallAction(data);

        } catch (error) {

            console.error("Gələn zəng təklifi qəbul edilmədi:", error);

            $callStatus.text("Gələn zəngin bağlantısı qurulmadı.");

        }

    }


    function applyPendingNativeCallAction(offer) {
        let pending;
        try {
            pending = JSON.parse(sessionStorage.getItem("dmsPendingNativeCallAction") || "null");
        } catch (error) {
            pending = null;
        }
        if (!pending || String(pending.conversation_id) !== String(offer.conversation_id)) {
            return;
        }
        if (pending.call_id && offer.call_id && String(pending.call_id) !== String(offer.call_id)) {
            return;
        }
        if (pending.from_user_id && String(pending.from_user_id) !== String(offer.from_user_id)) {
            return;
        }
        sessionStorage.removeItem("dmsPendingNativeCallAction");
        if (pending.action === "accept") {
            window.setTimeout(acceptCall, 0);
        } else if (pending.action === "reject") {
            window.setTimeout(rejectCall, 0);
        }
    }


    function handleNativeCallAction(event) {
        const action = event && event.detail;
        if (!action || callState === "idle" ||
            String(action.conversation_id) !== String(callConversationId) ||
            (action.call_id && callId && String(action.call_id) !== String(callId))) {
            return;
        }
        sessionStorage.removeItem("dmsPendingNativeCallAction");
        event.preventDefault();
        if (action.action === "accept") {
            acceptCall();
        } else if (action.action === "reject") {
            rejectCall();
        } else if (action.action === "end") {
            endCall();
        }
    }


    // ==========================================
    // ACCEPT INCOMING CALL
    // ==========================================

    async function acceptCall() {

        if (
            callState !== "incoming" ||
            !peerConnection
        ) {
            return;
        }

        if (nativeCallAudio && callId) {
            nativeCallAudio.dismissIncomingCall({callId}).catch(()=>{});
        }
        setCallAudioMode();

        $acceptCallButton.prop("disabled", true);

        try {

            $callStatus.text("Mikrofon aktivləşdirilir...");

            const microphoneEnabled = await activateMicrophone();

            if (!microphoneEnabled) {

                $callStatus.text(
                    "Mikrofon aktivləşmədi. İcazəni yoxlayın və yenidən cəhd edin."
                );

                return;

            }

            if (!peerConnection.remoteDescription) {

                $callStatus.text(
                    "Zəng təklifi hələ qəbul edilməyib."
                );

                return;

            }

            const answer = await peerConnection.createAnswer();

            await peerConnection.setLocalDescription(answer);

            const sent = sendCallSignal(
                "call_answer",
                {
                    description: {
                        type: peerConnection.localDescription.type,
                        sdp: peerConnection.localDescription.sdp
                    }
                }
            );

            if (!sent) {

                $callStatus.text(
                    "Cavab göndərilmədi. WebSocket bağlantısını yoxlayın."
                );

                return;

            }

            callState = "calling";

            showActiveActions();

            $callStatus.text("Qarşı tərəfə qoşulunur...");

            await flushPendingIceCandidates();

        } catch (error) {

            console.error("Zəng qəbul edilmədi:", error);

            $callStatus.text("Zəngi qəbul etmək mümkün olmadı.");

        } finally {

            $acceptCallButton.prop("disabled", false);

        }

    }


    // ==========================================
    // HANDLE CALL ANSWER
    // ==========================================

    async function handleCallAnswer(data) {

        if (
            !peerConnection ||
            !isCallInitiator ||
            callState === "idle" ||
            callState === "ending"
        ) {
            return;
        }

        if (
            String(data.from_user_id) !==
            String(callTargetUserId)
        ) {
            return;
        }

        if (
            !data.description ||
            data.description.type !== "answer" ||
            !data.description.sdp
        ) {
            return;
        }

        try {

            await peerConnection.setRemoteDescription(
                new RTCSessionDescription(data.description)
            );

            isRemoteDescriptionSet = true;

            await flushPendingIceCandidates();

            $callStatus.text("Qarşı tərəfə qoşulunur...");

        } catch (error) {

            console.error("Zəng cavabı qəbul edilmədi:", error);

            $callStatus.text("Zəng bağlantısı qurulmadı.");

        }

    }


    // ==========================================
    // HANDLE ICE CANDIDATE
    // ==========================================

    async function handleIceCandidate(data) {

        if (
            !callTargetUserId ||
            String(data.from_user_id) !== String(callTargetUserId)
        ) {
            return;
        }

        if (!data.candidate || typeof data.candidate !== "object") {
            return;
        }

        if (
            !peerConnection ||
            !isRemoteDescriptionSet ||
            !peerConnection.remoteDescription
        ) {

            pendingIceCandidates.push(data.candidate);

            return;

        }

        try {

            await peerConnection.addIceCandidate(
                new RTCIceCandidate(data.candidate)
            );

        } catch (error) {

            console.warn("ICE candidate əlavə edilmədi:", error);

        }

    }


    // ==========================================
    // HANDLE CALL SIGNAL
    // ==========================================

    async function handleCallSignal(event) {

        const data = event.detail;

        if (!data || !data.type) {
            return;
        }

        if (data.type === "call_taken" && callId === data.call_id && callState === "incoming") {
            resetCall(false);
            return;
        }
        if (data.type === "call_offer") {

            await handleCallOffer(data);

            return;

        }

        if (
            !callTargetUserId ||
            String(data.from_user_id) !== String(callTargetUserId) ||
            String(data.conversation_id) !== String(callConversationId) ||
            (callId && data.call_id && String(data.call_id) !== String(callId))
        ) {
            return;
        }

        switch (data.type) {

            case "ice_restart_offer":

                await handleIceRestartOffer(data);

                break;

            case "ice_restart_answer":

                if (peerConnection && data.description) {
                    try {
                        await peerConnection.setRemoteDescription(
                            new RTCSessionDescription(data.description)
                        );
                    } catch (error) {
                        console.warn("ICE restart cavabı tətbiq edilmədi:", error);
                    }
                }

                break;

            case "call_answer":

                await handleCallAnswer(data);

                break;

            case "ice_candidate":

                await handleIceCandidate(data);

                break;

            case "call_reject":

                $callStatus.text("Qarşı tərəf zəngi rədd etdi.");

                resetCall(false);

                break;

            case "call_end":

                $callStatus.text(
                    "Zəng qarşı tərəf tərəfindən bitirildi."
                );

                resetCall(false);

                break;

            case "call_busy":

                $callStatus.text(
                    "Qarşı tərəf hazırda başqa zəngdədir."
                );

                resetCall(false);

                break;

        }

    }


    // ==========================================
    // REJECT CALL
    // ==========================================

    function rejectCall() {

        if (callState !== "incoming") {
            return;
        }

        if (callTargetUserId) {
            sendCallSignal("call_reject", {});
        }

        resetCall(false);

    }


    // ==========================================
    // END CALL
    // ==========================================

    function endCall() {

        if (callState === "idle") {
            return;
        }

        if (callTargetUserId) {
            sendCallSignal("call_end", {});
        }

        resetCall(false);

    }


    // ==========================================
    // TOGGLE MICROPHONE
    // ==========================================

    async function toggleMute() {

        if (
            callState !== "active" &&
            callState !== "calling" &&
            callState !== "incoming"
        ) {
            return;
        }

        if (isMuted) {

            const activated = await activateMicrophone();

            if (!activated) {

                isMuted = true;

                updateMicrophoneButton();

            }

            return;

        }

        isMuted = true;

        if (callAudioStream) {

            callAudioStream.getAudioTracks().forEach(function (track) {
                track.enabled = false;
            });

        }

        if (peerConnection) {

            peerConnection.getSenders().forEach(function (sender) {

                if (sender.track && sender.track.kind === "audio") {
                    sender.track.enabled = false;
                }

            });

        }

        updateMicrophoneButton();

        $callStatus.text(
            callState === "active"
                ? "Zəng aktivdir — mikrofon söndürülüb"
                : "Mikrofon söndürülüb"
        );

    }


    // ==========================================
    // SWITCH MICROPHONE
    // ==========================================

    async function toggleMicrophoneDevice() {

        if (
            callState !== "active" &&
            callState !== "calling" &&
            callState !== "incoming"
        ) {
            return;
        }

        if (
            !callAudioStream ||
            isSwitchingMicrophone
        ) {
            return;
        }

        if (
            !navigator.mediaDevices ||
            !navigator.mediaDevices.enumerateDevices ||
            !navigator.mediaDevices.getUserMedia
        ) {

            $callStatus.text(
                "Bu brauzerdə mikrofon seçimi dəstəklənmir."
            );

            return;

        }

        isSwitchingMicrophone = true;

        $toggleMicrophoneDeviceButton.prop("disabled", true);

        let newStream = null;

        const activePeerConnection = peerConnection;

        try {

            // İcazə verildikdən sonra brauzerin təqdim etdiyi
            // fiziki mikrofonların siyahısını alırıq.

            const microphones = await getAvailableMicrophones();

            if (microphones.length < 2) {

                $callStatus.text(
                    "Brauzer alternativ mikrofon göstərmir."
                );

                return;

            }

            const currentTrack = callAudioStream.getAudioTracks()[0];

            if (!currentTrack || currentTrack.readyState !== "live") {

                $callStatus.text("Aktiv mikrofon tapılmadı.");

                return;

            }

            // Cari mikrofonun ID və adını yenilə.

            currentMicrophoneDeviceId =
                currentTrack.getSettings().deviceId ||
                currentMicrophoneDeviceId;

            currentMicrophoneLabel =
                currentTrack.label ||
                currentMicrophoneLabel;

            // İlkin mikrofonun ID-si məlum deyilsə,
            // cari mikrofonu ilkin mikrofon kimi saxla.

            if (!defaultMicrophoneDeviceId) {

                defaultMicrophoneDeviceId =
                    currentMicrophoneDeviceId;

                defaultMicrophoneLabel =
                    currentMicrophoneLabel;

            }

            const currentDevice = getMicrophoneDeviceById(
                microphones,
                currentMicrophoneDeviceId
            );

            const currentLabel = currentDevice
                ? currentDevice.label
                : currentMicrophoneLabel;

            const currentType = getMicrophoneType({
                deviceId: currentMicrophoneDeviceId,
                label: currentLabel
            });

            let targetDevice = null;

            // Xarici mikrofondadırsa daxili mikrofonu axtar.

            if (currentType === "external") {

                targetDevice = microphones.find(function (device) {

                    return (
                        device.deviceId !== currentMicrophoneDeviceId &&
                        getMicrophoneType(device) === "internal"
                    );

                });

            }

            // Daxili mikrofondadırsa xarici mikrofonu axtar.

            if (
                !targetDevice &&
                currentType === "internal"
            ) {

                targetDevice = microphones.find(function (device) {

                    return (
                        device.deviceId !== currentMicrophoneDeviceId &&
                        getMicrophoneType(device) === "external"
                    );

                });

            }

            // Cihaz adından növ müəyyən etmək mümkün olmadıqda
            // başqa fiziki mikrofonu seç.

            if (!targetDevice) {

                targetDevice = microphones.find(function (device) {

                    return (
                        device.deviceId !== currentMicrophoneDeviceId
                    );

                });

            }

            // Əvvəlki mikrofon siyahıda yoxdursa,
            // ilkin mikrofonu tapmağa çalış.

            if (
                !targetDevice &&
                defaultMicrophoneDeviceId
            ) {

                targetDevice = getMicrophoneDeviceById(
                    microphones,
                    defaultMicrophoneDeviceId
                );

            }

            if (!targetDevice) {

                $callStatus.text(
                    "Daxili və ya xarici mikrofon tapılmadı."
                );

                return;

            }

            if (
                targetDevice.deviceId === currentMicrophoneDeviceId
            ) {

                $callStatus.text(
                    "Hazırda seçilmiş mikrofon artıq aktivdir."
                );

                return;

            }

            // Yeni mikrofonu aç.

            newStream = await navigator.mediaDevices.getUserMedia({

                audio: {
                    deviceId: {
                        exact: targetDevice.deviceId
                    },
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                },

                video: false

            });

            if (
                callState === "idle" ||
                callState === "ending" ||
                peerConnection !== activePeerConnection
            ) {

                newStream.getTracks().forEach(function (track) {
                    track.stop();
                });

                newStream = null;

                return;

            }

            const newAudioTrack = newStream.getAudioTracks()[0];

            if (!newAudioTrack) {

                throw new Error(
                    "Yeni mikrofonun audio treki əldə edilmədi."
                );

            }

            // Mikrofonun mute vəziyyətini saxla.

            newAudioTrack.enabled = !isMuted;

            // Mövcud audio transceiver-in sender-ini tap.

            const audioTransceiver = getAudioTransceiver();

            if (!audioTransceiver) {

                throw new Error(
                    "WebRTC audio transceiver tapılmadı."
                );

            }

            // Aktiv zəngi kəsmədən mikrofonu dəyiş.

            await audioTransceiver.sender.replaceTrack(
                newAudioTrack
            );

            if (
                callState === "idle" ||
                callState === "ending" ||
                peerConnection !== activePeerConnection
            ) {

                newStream.getTracks().forEach(function (track) {
                    track.stop();
                });

                newStream = null;

                return;

            }

            // Yeni mikrofon uğurla qoşuldu.
            // İndi köhnə mikrofonu bağlamaq olar.

            const oldStream = callAudioStream;

            callAudioStream = newStream;

            newStream = null;

            currentMicrophoneDeviceId =
                newAudioTrack.getSettings().deviceId ||
                targetDevice.deviceId;

            currentMicrophoneLabel =
                newAudioTrack.label ||
                targetDevice.label ||
                "";

            alternateMicrophoneDeviceId =
                currentMicrophoneDeviceId;

            const newType = getMicrophoneType({
                deviceId: currentMicrophoneDeviceId,
                label: currentMicrophoneLabel
            });

            if (newType === "external") {
                isExternalMicrophone = true;
            } else if (newType === "internal") {
                isExternalMicrophone = false;
            } else {
                isExternalMicrophone = !isExternalMicrophone;
            }

            if (oldStream) {

                oldStream.getTracks().forEach(function (track) {
                    track.stop();
                });

            }

            updateMicrophoneDeviceButton();

            updateMicrophoneButton();

            $callStatus.text(
                isExternalMicrophone
                    ? "Daxili mikrofon aktivdir"
                    : "Xarici mikrofon aktivdir"
            );

        } catch (error) {

            console.error(
                "Mikrofon dəyişdirilmədi:",
                error
            );

            if (newStream) {

                newStream.getTracks().forEach(function (track) {
                    track.stop();
                });

            }

            if (error.name === "NotAllowedError") {

                $callStatus.text(
                    "Mikrofon icazəsi verilməyib."
                );

            } else if (error.name === "NotFoundError") {

                $callStatus.text(
                    "Seçilmiş mikrofon tapılmadı."
                );

            } else if (error.name === "NotReadableError") {

                $callStatus.text(
                    "Mikrofon hazırda istifadə edilə bilmir."
                );

            } else {

                $callStatus.text(
                    "Mikrofonu dəyişmək mümkün olmadı."
                );

            }

        } finally {

            isSwitchingMicrophone = false;

                $toggleMicrophoneDeviceButton.prop("disabled", false);

        }

    }


    async function toggleSpeaker() {
        if (nativeCallAudio) {
            try {
                if (isSpeakerOutput) {
                    await nativeCallAudio.useSystemRoute();
                    isSpeakerOutput = false;
                } else {
                    const result = await nativeCallAudio.listDevices();
                    const speaker = (result.devices || []).find(function (device) {
                        return Number(device.type) === 2;
                    });
                    if (!speaker) {
                        $callStatus.text("Android xarici dinamiki tapmadı.");
                        return;
                    }
                    await nativeCallAudio.setRoute({ deviceId: speaker.id });
                    isSpeakerOutput = true;
                }
                updateSpeakerButton();
                await updateNativeAudioRoutes();
            } catch (error) {
                console.warn("Android səs çıxışı dəyişdirilmədi:", error);
                $callStatus.text("Android səs çıxışını dəyişmək mümkün olmadı.");
            }
            return;
        }
        if (nativeCallKit) {
            try {
                isSpeakerOutput = !isSpeakerOutput;
                await nativeCallKit.setSpeakerEnabled({ enabled: isSpeakerOutput });
                updateSpeakerButton();
            } catch (error) {
                isSpeakerOutput = !isSpeakerOutput;
                console.warn("iOS səs çıxışı dəyişdirilmədi:", error);
                $callStatus.text("iOS səs çıxışını dəyişmək mümkün olmadı.");
            }
            return;
        }
        if (!remoteAudioElement || typeof remoteAudioElement.setSinkId !== "function") {
            $callStatus.text("Bu cihazda brauzer səviyyəli səs çıxışı seçimi yoxdur.");
            return;
        }
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const outputs = devices.filter(function (device) {
                return device.kind === "audiooutput" && device.deviceId;
            });
            const alternative = outputs.find(function (device) {
                return device.deviceId !== "default" && device.deviceId !== "communications";
            });
            if (!isSpeakerOutput && !alternative) {
                $callStatus.text("Brauzer alternativ səs çıxışı təqdim etmir.");
                return;
            }
            const sinkId = isSpeakerOutput ? "default" : alternative.deviceId;
            await remoteAudioElement.setSinkId(sinkId);
            isSpeakerOutput = !isSpeakerOutput;
            updateSpeakerButton();
            $callStatus.text(isSpeakerOutput ? "Alternativ səs çıxışı aktivdir" : "Sistem səs çıxışı aktivdir");
        } catch (error) {
            console.warn("Səs çıxışı dəyişdirilmədi:", error);
            $callStatus.text("Səs çıxışını dəyişmək mümkün olmadı.");
        }
    }


    // ==========================================
    // CALL TIMER
    // ==========================================

    function startCallTimer() {
        clearTimeout(ringTimer);

        if (callTimer !== null) {
            return;
        }

        callSeconds = 0;

        if (!callStartedAt) {
            callStartedAt = Date.now();
        }

        $callDuration
            .text("00:00")
            .prop("hidden", false)
            .show();

        callTimer = setInterval(function () {

            if (callState !== "active") {

                stopCallTimer();

                return;

            }

            callSeconds = Math.floor((Date.now() - callStartedAt) / 1000);

            const minutes = String(
                Math.floor(callSeconds / 60)
            ).padStart(2, "0");

            const seconds = String(
                callSeconds % 60
            ).padStart(2, "0");

            $callDuration.text(minutes + ":" + seconds);

        }, 1000);

    }


    // ==========================================
    // STOP CALL TIMER
    // ==========================================

    function stopCallTimer() {

        if (callTimer !== null) {

            clearInterval(callTimer);

            callTimer = null;

        }

    }

    function resetCall(sendEndSignal) {
        clearTimeout(ringTimer);

        if (isEndingCall) {
            return;
        }

        const endedCallId = callId;
        if (nativeCallAudio) {
            nativeCallAudio.endCallAudio().catch(function (error) {
                console.warn("Android zəng səs rejimi bağlanmadı:", error);
            });
            if (endedCallId) {
                nativeCallAudio.dismissIncomingCall({ callId: endedCallId }).catch(function () {});
            }
        }
        if (nativeCallKit) {
            nativeCallKit.endCallAudio().catch(function (error) {
                console.warn("iOS zəng audio sessiyası bağlanmadı:", error);
            });
            if (endedCallId) {
                nativeCallKit.reportCallEnded({ callId: endedCallId }).catch(function (error) {
                    console.warn("CallKit zəngi bağlaya bilmədi:", error);
                });
            }
        }

        isEndingCall = true;

        if (
            sendEndSignal &&
            callTargetUserId
        ) {

            sendCallSignal("call_end", {});

        }

        callState = "ending";

        stopCallTimer();

        stopMicrophone();

        if (peerConnection) {

            peerConnection.ontrack = null;
            peerConnection.onicecandidate = null;
            peerConnection.onconnectionstatechange = null;
            peerConnection.oniceconnectionstatechange = null;

            peerConnection.close();

            peerConnection = null;

        }

        if (remoteAudioElement) {

            remoteAudioElement.pause();

            remoteAudioElement.srcObject = null;

            remoteAudioElement.remove();

            remoteAudioElement = null;

        }

        remoteAudioStream = null;

        pendingIceCandidates = [];
        iceRestartAttempts = 0;
        if (iceRestartTimer) {
            clearTimeout(iceRestartTimer);
            iceRestartTimer = null;
        }

        callTargetUserId = null;
        callConversationId = null;
        callId = null;

        isCallInitiator = false;

        isRemoteDescriptionSet = false;

        isNegotiating = false;

        isMuted = true;

        defaultMicrophoneDeviceId = null;
        currentMicrophoneDeviceId = null;
        alternateMicrophoneDeviceId = null;

        defaultMicrophoneLabel = "";
        currentMicrophoneLabel = "";

        isExternalMicrophone = false;
        isSwitchingMicrophone = false;

        callSeconds = 0;

        callStartedAt = null;

        updateMicrophoneButton();

        updateSpeakerButton();
        updateMicrophoneDeviceButton();

        $toggleMuteButton.prop("disabled", false);
        $toggleSpeakerButton.prop("disabled", false);
        $toggleMicrophoneDeviceButton.prop("disabled", false);

        $acceptCallButton.prop("disabled", false);

        $callModal
            .prop("hidden", true)
            .attr("aria-hidden", "true")
            .hide();

        $callIncomingActions
            .prop("hidden", true)
            .hide();

        $callActiveActions
            .prop("hidden", true)
            .hide();

        $nativeAudioRouteSelect.prop("hidden", true).empty();

        $callDuration
            .text("00:00")
            .prop("hidden", true)
            .hide();

        $callStatus.text("Zəngə hazırdır");

        $("body").css("overflow", "");

        callState = "idle";

        isEndingCall = false;

    }


    // ==========================================
    // EVENT LISTENERS
    // ==========================================

    $audioCallButton.on("click", function () {

        openCallModal();

    });


    $acceptCallButton.on("click", function () {

        acceptCall();

    });


    $rejectCallButton.on("click", function () {

        rejectCall();

    });


    $endCallButton.on("click", function () {

        endCall();

    });


    $toggleMuteButton.on("click", function () {

        toggleMute();

    });


    $toggleSpeakerButton.on("click", function () {

        toggleSpeaker();

    });

    $toggleMicrophoneDeviceButton.on("click", function () {
        toggleMicrophoneDevice();
    });

    $nativeAudioRouteSelect.on("change", function () {
        if (!nativeCallAudio) return;
        const value = $(this).val();
        const routeRequest = value === "system"
            ? nativeCallAudio.useSystemRoute()
            : nativeCallAudio.listDevices().then(async function (result) {
                const selected = (result.devices || []).find(function (device) {
                    return String(device.id) === String(value);
                });
                if (selected && [7, 26, 27, 30].includes(Number(selected.type))) {
                    await nativeCallAudio.requestBluetoothPermission();
                }
                return nativeCallAudio.setRoute({ deviceId: Number(value) });
            });
        routeRequest.then(updateNativeAudioRoutes).catch(function (error) {
            console.warn("Native audio route seçilmədi:", error);
            updateNativeAudioRoutes();
        });
    });


    // ==========================================
    // RECEIVE CALL SIGNALS
    // ==========================================

    window.addEventListener(
        "dms:call-signal",
        handleCallSignal
    );

    window.addEventListener("dms:native-call-action", handleNativeCallAction);


    // ==========================================
    // INITIAL STATE
    // ==========================================

    $callModal
        .prop("hidden", true)
        .attr("aria-hidden", "true")
        .hide();

    $callIncomingActions
        .prop("hidden", true)
        .hide();

    $callActiveActions
        .prop("hidden", true)
        .hide();

    $callDuration
        .prop("hidden", true)
        .hide();

    updateMicrophoneButton();

    updateSpeakerButton();

});
