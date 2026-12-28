const API_URL = "https://dms-be-fr6n.onrender.com";

// Session storage is the default in the browser. Persistent credentials are opt-in.
let authStore = sessionStorage.getItem("accessToken") ? sessionStorage : localStorage;
const credentialKeys = ["accessToken","refreshToken","currentUser"];
function startSession(pair, remember) {
    authStore = remember || window.Capacitor?.isNativePlatform() ? localStorage : sessionStorage;
    for (const key of credentialKeys) {
        sessionStorage.removeItem(key);
        localStorage.removeItem(key);
    }
    authStore.setItem("accessToken",pair.access);
    authStore.setItem("refreshToken",pair.refresh);
    authStore.setItem("currentUser",JSON.stringify(pair.user));
}
let refreshing, loggingOut;
function refreshSession() {
    if (refreshing) return refreshing;
    const refresh = authStore.getItem("refreshToken");
    if (!refresh) {
        clearSession();
        return $.Deferred().reject({status:401}).promise();
    }
    refreshing = $.ajax({
        url: API_URL+"/api/token/refresh/", type:"POST", contentType:"application/json",
        data:JSON.stringify({refresh}), timeout:12000
    }).then(result => {
        if (authStore.getItem("refreshToken") !== refresh) return $.Deferred().reject().promise();
        authStore.setItem("accessToken",result.access);
        return result.access;
    }, xhr => {
        if ([400,401,403].includes(xhr.status) && authStore.getItem("refreshToken") === refresh) clearSession();
        return $.Deferred().reject(xhr).promise();
    }).always(()=>{refreshing=null;});
    return refreshing;
}

function apiRequest({success,error,...options}) {
    if (new URL(options.url,location.href).origin !== API_URL) throw new Error("Invalid API origin");
    const request = token => $.ajax({...options, timeout:20000,
        headers:{...options.headers,Authorization:"Bearer "+token}});
    const token = authStore.getItem("accessToken");
    const session = authStore.getItem("refreshToken");
    const result = request(token).then(null,xhr=>{
        if (xhr.status!==401) return $.Deferred().reject(xhr).promise();
        const current = authStore.getItem("accessToken");
        if (!session || session !== authStore.getItem("refreshToken")) return $.Deferred().reject(xhr).promise();
        if (token !== current && current) return request(current);
        return refreshSession().then(request);
    });
    return result.done(success).fail(error);
}

function clearSession() {
    window.DMSNotifications?.syncAndroidState(false).catch(()=>{});
    const id = JSON.parse(authStore.getItem("currentUser") || "{}")?.id;
    for (const key of credentialKeys) authStore.removeItem(key);
    for (const key of ["dmsCurrentPage","dmsEmployees","dmsConversations",
        "dmsEmployees:"+id,"dmsConversations:"+id,"dmsPushEnabled"]) localStorage.removeItem(key);
    sessionStorage.removeItem("dmsPendingNativeCallAction");
    location.replace("./index.html");
}
async function logoutUser() {
    if (loggingOut) return;
    loggingOut = true;
    const refresh = authStore.getItem("refreshToken");
    try {
        if (window.DMSNotifications && localStorage.getItem("dmsPushEnabled")==="1") await window.DMSNotifications.disable();
    } catch { /* The logout endpoint also revokes this installation. */ }
    try {
        await apiRequest({url:API_URL+"/api/logout/",type:"POST",contentType:"application/json",
            data:JSON.stringify({refresh,device_id:localStorage.getItem("dmsDeviceId")})});
    } catch { /* Always clear local credentials even offline. */ }
    clearSession();
}
window.addEventListener("storage",e=>{
    if (authStore === localStorage && e.key==="currentUser" && e.oldValue !== e.newValue) location.reload();
});
// One owner, one pending connection and one reconnect timer per endpoint.
function sessionSocket(path, handlers) {
    const url = API_URL.replace(/^http/, "ws") + path;
    let socket, timer, pulse, deadline, opening = false, stopped = false;
    let attempt = 0, lastToken, waitingSince = 0, lastPing = 0;
    const active = () => !stopped && navigator.onLine !== false && !loggingOut;
    function schedule() {
        if (!active() || timer) return;
        const delay = Math.min(15000, 450 * 2 ** Math.min(attempt++, 5));
        timer = setTimeout(() => { timer = null; connect(); }, delay * (0.8 + Math.random() * .4));
    }
    function detach(code, retry = true) {
        clearInterval(pulse);
        clearTimeout(deadline);
        waitingSince = 0;
        const old = socket;
        socket = null;
        if (old) {
            old.onclose = old.onopen = old.onmessage = null;
            if (old.readyState < WebSocket.CLOSING) old.close(code === 1000 ? 1000 : 4000);
            handlers.close?.(code);
        }
        if (retry) schedule();
    }
    function ping() {
        if (socket?.readyState !== WebSocket.OPEN || waitingSince) return;
        lastPing = waitingSince = Date.now();
        try { socket.send('{"type":"ping"}'); }
        catch { detach(4002); return; }
        deadline = setTimeout(() => detach(4002), 12000);
    }
    async function connect() {
        if (!active() || socket || opening) return;
        clearTimeout(timer);
        timer = null;
        opening = true;
        try {
            let token = authStore.getItem("accessToken");
            if (!token) return;
            let expires = 0;
            try {
                expires = JSON.parse(atob(token.split(".")[1].replace(/-/g,"+").replace(/_/g,"/"))).exp * 1000;
            } catch { /* refresh invalid token */ }
            if (!expires || expires < Date.now()+15000 || lastToken === token) {
                token = await refreshSession();
            }
            if (!active() || !token || authStore.getItem("accessToken") !== token) return;
            lastToken = null;
            const ws = socket = new WebSocket(url, ["dms","dms-auth."+token]);
            deadline = setTimeout(()=>detach(4003), 25000);
            ws.onopen = () => {
                clearTimeout(deadline);
                pulse = setInterval(ping, 25000);
                ping();
                handlers.open?.();
            };
            ws.onmessage = event => {
                let data;
                try { data = JSON.parse(event.data); } catch { return; }
                if (!data || typeof data !== "object") return;
                attempt = 0;
                if (data.type === "pong") {
                    clearTimeout(deadline);
                    waitingSince = 0;
                    return;
                }
                handlers.message(data);
            };
            ws.onclose = event => {
                if (event.code === 4401) lastToken = token;
                if (event.code !== 1000) console.warn("DMS socket closed",path.split("/")[2],event.code);
                detach(event.code);
            };
        } catch {
            schedule();
        } finally { opening = false; }
    }
    function resume() {
        if (!active()) return;
        if (waitingSince && Date.now()-waitingSince > 12000) detach(4002, false);
        if (!socket) connect();
        else if (Date.now()-lastPing > 3000) ping();
        handlers.resume?.();
    }
    function close() {
        stopped = true;
        clearTimeout(timer);
        timer = null;
        detach(1000, false);
    }
    window.addEventListener("online",resume);
    window.addEventListener("offline",()=>detach(4001,false));
    window.addEventListener("pagehide",close);
    window.addEventListener("pageshow", e=>{ if(e.persisted) {stopped=false;resume();} });
    document.addEventListener("visibilitychange",()=>{if(!document.hidden) resume();});
    return {connect, close, current:()=>socket};
}

// Recover committed outbox entries after navigating away from their chat.
// The open room owns its queue. Other tabs can safely replay the same client_id.
function recoverOutbox(account, openRoom, onSent) {
    let running = false, timer, backoff = 1000, nextAttempt = 0;
    const request = r => new Promise((resolve,reject)=>{
        r.onsuccess=()=>resolve(r.result);
        r.onerror=()=>reject(r.error);
    });
    const active = () => !loggingOut && navigator.onLine !== false &&
        JSON.parse(authStore.getItem("currentUser") || "{}")?.id === account;
    async function recover() {
        if (!account || running || !active() || Date.now()<nextAttempt) return;
        running = true;
        let db, sent = false;
        try {
            const open = indexedDB.open("DMS_DB_"+account);
            open.onupgradeneeded = ()=>open.transaction.abort(); // chat.js creates the schema
            db = await request(open);
            if (!db.objectStoreNames.contains("pendingMessages")) return;
            db.onversionchange = ()=>db.close();
            const store = mode => db.transaction("pendingMessages",mode).objectStore("pendingMessages");
            const rows = await request(store("readonly").getAll());
            rows.sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
            for (const row of rows) {
                if (!active()) return;
                const room = String(row.conversationId);
                const id = row.client_id;
                if (room===openRoom || !/^[1-9]\d*$/.test(room) || row.sender?.id!==account ||
                    !id || row.failed || row.saving) continue;
                try {
                    const m = await apiRequest({url:API_URL+"/api/conversations/"+room+"/messages/create/",
                        type:"POST",contentType:"application/json",
                        data:JSON.stringify({client_id:id,content:row.content,reply_to:row.reply_to || null})});
                    if (m.id && m.sender?.id===account && m.client_id===id && String(m.conversation)===room) {
                        await request(store("readwrite").delete(id));
                        sent = true;
                    }
                } catch (e) {
                    if ([400,403,404,409,413,422].includes(e.status)) {
                        await request(store("readwrite").put({...row,failed:true}));
                        continue;
                    }
                    backoff = Math.max(Math.min(backoff*2,30000), Number(e.getResponseHeader?.("Retry-After")||0)*1000);
                    nextAttempt = Date.now()+backoff;
                    clearTimeout(timer);
                    timer = setTimeout(recover,backoff+25);
                    return;
                }
            }
            backoff = 1000;
        } catch { /* No local outbox yet or storage blocked. */ }
        finally {
            db?.close();
            running = false;
            if (sent && active()) onSent?.();
        }
    }
    window.addEventListener("online",recover);
    window.addEventListener("pageshow",recover);
    document.addEventListener("visibilitychange",()=>{if (!document.hidden) recover();});
    recover();
}
