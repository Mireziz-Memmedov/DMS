const CACHE_NAME = "dms-static-v6";
const APP_SHELL = [
    "./index.html", "./chats.html", "./chat.html", "./style.css",
    "./interface.css", "./vendor/jquery.min.js", "./vendor/css/all.min.css", "./vendor/webfonts/fa-solid-900.woff2", "./vendor/webfonts/fa-regular-400.woff2", "./reset.css", "./api.js", "./translation.js", "./dark-mode.js",
    "./login.js", "./chats.js", "./chat.js", "./call-socket.js",
    "./call.js", "./notifications.js", "./manifest.webmanifest",
    "./Assets/DMS.png"
];

self.addEventListener("install", function (event) {
    event.waitUntil(caches.open(CACHE_NAME).then(function (cache) {
        return cache.addAll(APP_SHELL);
    }).then(function () {
        return self.skipWaiting();
    }));
});

self.addEventListener("activate", function (event) {
    event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith("dms-static-") && key!==CACHE_NAME).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});

self.addEventListener("fetch", function (event) {
    const request = event.request;
    const url = new URL(request.url);
    if (request.method !== "GET" || url.origin !== self.location.origin) {
        return;
    }

    const scope = new URL(self.registration.scope);
    if (!url.pathname.startsWith(scope.pathname) || url.pathname.includes("/api/")) return;
    if (request.mode === "navigate") {
        event.respondWith(fetch(request).then(function (response) {
            if (response.ok) {
                const copy = response.clone();
                caches.open(CACHE_NAME).then(function (cache) {
                    cache.put(request, copy);
                });
            }
            return response;
        }).catch(function () {
            return caches.match(request, { ignoreSearch: true })
                .then(function (cached) {
                    return cached || caches.match("./index.html");
                });
        }));
        return;
    }

    event.respondWith(caches.match(request).then(function (cached) {
        if (cached) {
            return cached;
        }
        return fetch(request).then(function (response) {
            if (response.ok) {
                const copy = response.clone();
                caches.open(CACHE_NAME).then(function (cache) {
                    cache.put(request, copy);
                });
            }
            return response;
        });
    }));
});

self.addEventListener("push", function (event) {
    let payload = {};
    try {
        payload = event.data ? event.data.json() : {};
    } catch (error) {
        payload = { body: event.data ? event.data.text() : "Yeni bildiriş" };
    }

    const conversationId = payload.conversation_id;
    const notificationId = payload.notification_id || payload.message_id || "dms";
    const targetUrl = conversationId
        ? "./chat.html?conversation=" + encodeURIComponent(conversationId)
        : "./chats.html";

    event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clients) {
        const activeChat = clients.find(function (client) {
            if (client.visibilityState !== "visible") {
                return false;
            }
            try {
                const url = new URL(client.url);
                return url.pathname.endsWith("/chat.html") &&
                    url.searchParams.get("conversation") === String(conversationId);
            } catch (error) {
                return false;
            }
        });

        if (activeChat) {
            activeChat.postMessage({ type: "dms:message", payload: payload });
            return;
        }

        return self.registration.showNotification(payload.title || "DMS", {
            body: payload.body || "Yeni mesajınız var",
            icon: "./Assets/DMS.png",
            requireInteraction:payload.kind==="call",
            tag: "dms-" + notificationId,
            renotify: false,
            data: { url: targetUrl, notification_id: notificationId }
        });
    }));
});

self.addEventListener("notificationclick", function (event) {
    event.notification.close();
    const url = new URL(event.notification.data && event.notification.data.url || "./chats.html", self.registration.scope).href;
    event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clients) {
        const existing = clients.find(function (client) {
            return new URL(client.url).origin === new URL(url).origin;
        });
        if (existing) {
            return existing.navigate(url).then(function () { return existing.focus(); });
        }
        return self.clients.openWindow(url);
    }));
});
