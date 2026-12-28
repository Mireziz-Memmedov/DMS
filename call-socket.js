$(document).ready(function () {
    const signals = new Set(["call_taken","ice_restart_offer","ice_restart_answer",
        "call_offer","call_answer","ice_candidate","call_reject","call_end","call_busy"]);
    let opened = false;
    const connection = sessionSocket("/ws/call/", {
        open() {
            if (opened) window.dispatchEvent(new CustomEvent("dms:inbox"));
            opened = true;
        },
        message(data) {
            const type = data.type === "inbox" ? "dms:inbox" : "dms:call-signal";
            if (data.type === "inbox" || signals.has(data.type)) {
                window.dispatchEvent(new CustomEvent(type, {detail:data}));
            }
        }
    });
    window.DMSCallSocket = {
        connect:connection.connect,
        close:connection.close,
        getSocket:connection.current,
        getCurrentUser() {
            return window.currentUser || JSON.parse(authStore.getItem("currentUser") || "null");
        },
        sendSignal(signal) {
            const ws = connection.current();
            if (!signals.has(signal?.type) || ws?.readyState !== WebSocket.OPEN) return false;
            try { ws.send(JSON.stringify(signal)); return true; }
            catch { return false; }
        }
    };
    connection.connect();
});
