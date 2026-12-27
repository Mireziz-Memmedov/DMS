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
function renewSocketSession(token) {
    if (token !== authStore.getItem("accessToken")) return;
    try {
        const body = JSON.parse(atob(token.split(".")[1].replace(/-/g,"+").replace(/_/g,"/")));
        if (body.exp * 1000 < Date.now()+15000) refreshSession();
    } catch { refreshSession(); }
}
