const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function loadNativeNotifications() {
    const requests = [];
    const pushListeners = {};
    const appListeners = {};
    const storage = new Map();
    const button = { title: "", addEventListener() {}, setAttribute() {} };
    const callAudio = { getPushStatus: async () => ({ configured: true }),
        requestFullScreenIntentPermission: async () => ({ granted: true }) };
    const push = {
        checkPermissions: async () => ({ receive: "granted" }),
        requestPermissions: async () => ({ receive: "granted" }),
        addListener: async (name, callback) => { pushListeners[name] = callback; },
        createChannel: async () => {},
        register: async () => {
            await pushListeners.registration({ value: "fcm-test-token" });
        },
        unregister: async () => {}
    };
    const app = {
        addListener: async (name, callback) => { appListeners[name] = callback; },
        getLaunchUrl: async () => null
    };
    const document = {
        addEventListener() {},
        getElementById: (id) => id === "pushNotificationsButton" ? button : null
    };
    const location = { pathname: "/chats.html", search: "", href: "" };
    const window = {
        Capacitor: {
            isNativePlatform: () => true,
            getPlatform: () => "android",
            Plugins: { PushNotifications: push, App: app, DMSCallAudio: callAudio }
        },
        crypto: { randomUUID: () => "native-device-test" },
        dispatchEvent() { return true; }
    };
    const context = {
        window,
        document,
        location,
        URL,
        URLSearchParams,
        crypto: window.crypto,
        CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init.detail; } },
        localStorage: { getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
        setTimeout, clearTimeout,
        sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
        console,
        API_URL: "https://api.example.test",
        apiRequest: async (request) => { requests.push(request); return {}; }
    };
    const source = fs.readFileSync(path.join(__dirname, "..", "notifications.js"), "utf8");
    vm.runInNewContext(source, context);
    return { context, requests, push, appListeners, storage };
}

test("native Android push registers its FCM token with the backend", async () => {
    const { context, requests } = loadNativeNotifications();
    assert.equal(await context.window.DMSNotifications.enable(), true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "https://api.example.test/api/push/devices/");
    const body = JSON.parse(requests[0].data);
    assert.equal(body.platform, "android");
    assert.equal(body.device_id, "native-device-test");
    assert.equal(body.token, "fcm-test-token");
});

test("native call URL stores accept action and opens the matching chat", async () => {
    const { context, appListeners, storage } = loadNativeNotifications();
    await context.window.DMSNotifications.enable();
    appListeners.appUrlOpen({
        url: "az.mireziz.dms://call?conversation=42&call_id=call-42&from_user_id=7&action=accept"
    });
    assert.match(context.location.href, /chat\.html\?conversation=42$/);
    const action = JSON.parse(storage.get("dmsPendingNativeCallAction"));
    assert.equal(action.action, "accept");
    assert.equal(action.call_id, "call-42");
});

test("native push does not register without Firebase config", async () => {
    const { context, requests } = loadNativeNotifications();
    context.window.Capacitor.Plugins.DMSCallAudio.getPushStatus = async () => ({configured:false});
    await assert.rejects(context.window.DMSNotifications.enable(), /Firebase/);
    assert.equal(requests.length,0);
});

test("native push rejects a failed device binding", async () => {
    const { context } = loadNativeNotifications();
    context.apiRequest = async () => { throw new Error("offline"); };
    await assert.rejects(context.window.DMSNotifications.enable(), /qeydiyyata/);
});

test("handling an incoming call in place does not unload the live connection", async () => {
    const { context, appListeners } = loadNativeNotifications();
    let actions = 0;
    context.window.dispatchEvent = () => { actions++; return false; };
    await context.window.DMSNotifications.enable();
    const url = "az.mireziz.dms://call?conversation=42&call_id=call-42&from_user_id=7&action=accept";
    appListeners.appUrlOpen({url});
    appListeners.appUrlOpen({url});
    assert.equal(actions, 1);
    assert.equal(context.location.href, "");
});
