const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function loadServiceWorker(overrides = {}) {
    const handlers = {};
    const shown = [];
    const self = {
        registration: {
            scope: "https://dms.example.test/app/",
            showNotification: async (...args) => shown.push(args)
        },
        clients: {
            matchAll: async () => [],
            openWindow: async (url) => ({ opened: url })
        },
        skipWaiting: async () => {},
        addEventListener: (name, handler) => { handlers[name] = handler; },
        ...overrides
    };
    const filename = path.join(__dirname, "..", "sw.js");
    vm.runInNewContext(fs.readFileSync(filename, "utf8"), { self, URL });
    return { handlers, self, shown };
}

test("push shows one tagged notification with a conversation deep link", async () => {
    const { handlers, shown } = loadServiceWorker();
    let waited;
    handlers.push({
        data: { json: () => ({
            title: "Alice", body: "Salam", notification_id: "msg-42",
            conversation_id: 42, kind: "message"
        }) },
        waitUntil: (promise) => { waited = promise; }
    });
    await waited;
    assert.equal(shown.length, 1);
    assert.equal(shown[0][1].tag, "dms-msg-42");
    assert.equal(shown[0][1].renotify, false);
    assert.match(shown[0][1].data.url, /chat\.html\?conversation=42$/);
});

test("a visible matching chat receives the push without a duplicate OS alert", async () => {
    let posted = null;
    const client = {
        visibilityState: "visible",
        url: "https://dms.example.test/app/chat.html?conversation=42",
        postMessage: (message) => { posted = message; }
    };
    const { handlers, self, shown } = loadServiceWorker({
        clients: { matchAll: async () => [client] }
    });
    let waited;
    handlers.push({
        data: { json: () => ({ notification_id: "msg-42", conversation_id: 42 }) },
        waitUntil: (promise) => { waited = promise; }
    });
    await waited;
    assert.equal(posted.type, "dms:message");
    assert.equal(shown.length, 0);
    assert.ok(self);
});

test("notification click focuses and navigates an existing app window", async () => {
    let navigated = null;
    let focused = false;
    let closed = false;
    const client = {
        url: "https://dms.example.test/app/chats.html",
        navigate: async (url) => { navigated = url; },
        focus: async () => { focused = true; }
    };
    const { handlers } = loadServiceWorker({
        clients: { matchAll: async () => [client] }
    });
    let waited;
    handlers.notificationclick({
        notification: {
            data: { url: "./chat.html?conversation=42" },
            close: () => { closed = true; }
        },
        waitUntil: (promise) => { waited = promise; }
    });
    await waited;
    assert.equal(closed, true);
    assert.match(navigated, /chat\.html\?conversation=42$/);
    assert.equal(focused, true);
});
