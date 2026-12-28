// iOS can pan the visual viewport without resizing the layout viewport.
(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement.style;
    let frame;
    function update() {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(()=>{
            if (Math.abs(viewport.scale-1) > .01) return;
            root.setProperty("--chat-height",viewport.height+"px");
            root.setProperty("--chat-top",Math.max(0,viewport.offsetTop)+"px");
        });
    }
    viewport.addEventListener("resize",update);
    viewport.addEventListener("scroll",update);
    window.addEventListener("pageshow",update);
    window.addEventListener("resize",update);
    document.addEventListener("focusout",()=>setTimeout(update,350));
    update();
})();

$(document).ready(function () {

    // =========================================================
    // CONFIGURATION
    // =========================================================

    const DB_NAME = "DMS_DB_" + JSON.parse(authStore.getItem("currentUser") || "{}")?.id;

    /*
     * Version 8
     *
     * messages
     * conversations
     * pendingMessages
     */
    const DB_VERSION = 8;

    const MESSAGE_STORE = "messages";
    const CONVERSATION_STORE = "conversations";
    const PENDING_MESSAGE_STORE = "pendingMessages";


    // =========================================================
    // CONVERSATION ID
    // =========================================================

    const conversationId =
        new URLSearchParams(window.location.search)
            .get("conversation");


    if (!/^[1-9]\d*$/.test(conversationId) || !authStore.getItem("accessToken")) {
        window.location.href = "chats.html";
        return;
    }


    // =========================================================
    // CURRENT USER
    // =========================================================

    let currentUser = null;

    try {

        currentUser = JSON.parse(
            authStore.getItem("currentUser")
        );

    } catch (error) {

        currentUser = null;

    }


    // =========================================================
    // ELEMENTS
    // =========================================================

    const $messageInput =
        $("#messageInput");

    const $messagesArea =
        $("#messagesArea");

    const $newMessageButton =
        $("#newMessageButton");


    // =========================================================
    // MESSAGE STATE
    // =========================================================

    /*
     * Yalnız real server message ID-ləri.
     */
    const renderedMessageIds =
        new Set();


    /*
     * Real server mesajlarının memory cache-i.
     */
    const liveMessages =
        new Map();


    /*
     * IndexedDB hazırdır?
     */
    let db = null;


    /*
     * IndexedDB hazır olmasını gözləyən Promise.
     *
     * Əvvəlki kodda yalnız resolve var idi.
     * DB error olduqda Promise heç vaxt bitmirdi.
     */
    let dbReadyResolve;
    let dbReadyReject;

    const dbReadyPromise =
        new Promise(function (resolve, reject) {

            dbReadyResolve = resolve;
            dbReadyReject = reject;

        });
    // An open failure can precede the first write. changePending handles it.
    dbReadyPromise.catch(()=>{});


    /*
     * IndexedDB ilkin cache bir dəfə yüklənəcək.
     */
    let initialCacheLoaded = false;


    /*
     * Chat initialization yalnız bir dəfə.
     */
    let chatInitialized = false;


    const pending = new Map();
    const pendingRows = new Map();
    let lastQueued = 0, activeAck, retryTimer, draining = false;
    let connection;
    const roomUrl = API_URL + "/api/conversations/" + conversationId + "/";
    const pendingOrder = (a,b) => getMessageTimestamp(a)-getMessageTimestamp(b)
        || String(a.client_id).localeCompare(String(b.client_id));


    // =========================================================
    // CHAT STATE
    // =========================================================

    let isInitialLoading = true;

    let loadingOlderMessages = false;

    let oldestMessageId = null;

    let hasMoreMessages = true;

    let replyTargetId = null;
    let contextMessageId = null;


    // =========================================================
    // DATABASE OPEN
    // =========================================================

    const dbRequest =
        indexedDB.open(
            DB_NAME,
            DB_VERSION
        );


    // =========================================================
    // INDEXEDDB UPGRADE
    // =========================================================

    dbRequest.onupgradeneeded =
        function (event) {

            const database =
                event.target.result;

            db = database;


            // -------------------------------------------------
            // MESSAGE STORE
            // -------------------------------------------------

            if (
                !database.objectStoreNames.contains(
                    MESSAGE_STORE
                )
            ) {

                const store =
                    database.createObjectStore(
                        MESSAGE_STORE,
                        {
                            keyPath: "id"
                        }
                    );


                store.createIndex(
                    "conversationId",
                    "conversationId",
                    {
                        unique: false
                    }
                );


                store.createIndex(
                    "created_at",
                    "created_at",
                    {
                        unique: false
                    }
                );

            }


            // -------------------------------------------------
            // CONVERSATION STORE
            // -------------------------------------------------

            if (
                !database.objectStoreNames.contains(
                    CONVERSATION_STORE
                )
            ) {

                database.createObjectStore(
                    CONVERSATION_STORE,
                    {
                        keyPath: "conversationId"
                    }
                );

            }


            // -------------------------------------------------
            // PENDING MESSAGE STORE
            // -------------------------------------------------

            if (
                !database.objectStoreNames.contains(
                    PENDING_MESSAGE_STORE
                )
            ) {

                const store =
                    database.createObjectStore(
                        PENDING_MESSAGE_STORE,
                        {
                            keyPath: "client_id"
                        }
                    );


                store.createIndex(
                    "conversationId",
                    "conversationId",
                    {
                        unique: false
                    }
                );

            }


            // -------------------------------------------------
            // CLEAN OLD INVALID MESSAGE RECORDS
            // -------------------------------------------------

            const transaction =
                event.target.transaction;


            if (
                transaction &&
                database.objectStoreNames.contains(
                    MESSAGE_STORE
                )
            ) {

                const store =
                    transaction.objectStore(
                        MESSAGE_STORE
                    );


                const request =
                    store.openCursor();


                request.onsuccess =
                    function (cursorEvent) {

                        const cursor =
                            cursorEvent.target.result;


                        if (!cursor) {
                            return;
                        }


                        const message =
                            cursor.value;


                        const numericId =
                            Number(
                                message &&
                                message.id
                            );


                        /*
                         * client_xxx kimi köhnə optimistic
                         * ID-ləri silirik.
                         */
                        if (
                            !Number.isFinite(
                                numericId
                            )
                        ) {

                            cursor.delete();

                        }


                        cursor.continue();

                    };

            }

        };


    // =========================================================
    // INDEXEDDB SUCCESS
    // =========================================================

    dbRequest.onsuccess =
        function (event) {

            db =
                event.target.result;


            db.onversionchange =
                function () {

                    db.close();

                };


            dbReadyResolve(db);


            /*
             * Bütün cache-ləri bir yerdə yükləyirik.
             *
             * Əvvəlki kodda:
             *
             * loadConversationFromDB()
             * loadMessagesFromDB()
             * loadPendingMessagesFromDB()
             *
             * ayrıca işləyirdi.
             *
             * Bu isə DOM race yarada bilirdi.
             */
            loadInitialCache();

        };


    // =========================================================
    // INDEXEDDB ERROR
    // =========================================================

    dbRequest.onerror =
        function (event) {

            const error =
                event.target.error;


            console.warn(
                "IndexedDB xətası:",
                error
            );


            dbReadyReject(error);


            /*
             * DB işləməsə belə chat tam dayanmasın.
             */
            initializeChat();

        };


    // =========================================================
    // MESSAGE VALIDATION
    // =========================================================

    function isRealServerMessage(message) {

        if (!message) {
            return false;
        }


        if (
            message.id === undefined ||
            message.id === null ||
            message.id === ""
        ) {
            return false;
        }


        return Number.isFinite(
            Number(message.id)
        );

    }


    // =========================================================
    // MESSAGE ID
    // =========================================================

    function getMessageId(message) {

        if (
            !isRealServerMessage(message)
        ) {
            return null;
        }


        return Number(
            message.id
        );

    }


    // =========================================================
    // MESSAGE TIMESTAMP
    // =========================================================

    function getMessageTimestamp(message) {

        if (!message) {
            return 0;
        }


        const timestamp =
            new Date(
                message.created_at || 0
            ).getTime();


        return Number.isFinite(timestamp)
            ? timestamp
            : 0;

    }


    // =========================================================
    // CLIENT ID
    // =========================================================

    function generateClientId() {

        if (
            window.crypto &&
            typeof window.crypto.randomUUID === "function"
        ) {

            return (
                "client_" +
                window.crypto.randomUUID()
            );

        }


        return (
            "client_" +
            Date.now() +
            "_" +
            Math.random()
                .toString(36)
                .substring(2, 12)
        );

    }


    // =========================================================
    // SAVE MESSAGE TO INDEXEDDB
    // =========================================================

    function saveMessageToDB(message) {

        if (
            !db ||
            !message ||
            message.optimistic
        ) {
            return;
        }


        if (
            !isRealServerMessage(message)
        ) {
            return;
        }


        const messageId =
            getMessageId(message);


        if (messageId === null) {
            return;
        }


        try {

            const transaction =
                db.transaction(
                    MESSAGE_STORE,
                    "readwrite"
                );


            const store =
                transaction.objectStore(
                    MESSAGE_STORE
                );


            store.put({

                id:
                    messageId,

                conversationId:
                    String(conversationId),

                sender:
                    message.sender || null,

                content:
                    message.content || "",

                message_type:
                    message.message_type || "text",

                call_duration:
                    message.call_duration ?? null,

                client_id:
                    message.client_id
                        ? String(message.client_id)
                        : null,

                is_read:
                    message.is_read ?? false,

                reply_to:
                    message.reply_to ?? null,

                forwarded: message.forwarded, delivered_at: message.delivered_at, read_at: message.read_at,

                edited_at:
                    message.edited_at ?? null,

                deleted_for_everyone:
                    message.deleted_for_everyone ?? false,

                reactions:
                    Array.isArray(message.reactions) ? message.reactions : [],

                created_at:
                    message.created_at

            });


            transaction.onerror =
                function (event) {

                    console.warn(
                        "Mesaj IndexedDB-yə yazılmadı:",
                        event.target.error
                    );

                };

        } catch (error) {

            console.warn(
                "saveMessageToDB xətası:",
                error
            );

        }

    }


    // =========================================================
    // SAVE PENDING MESSAGE
    // =========================================================

    // Commit, not request.onsuccess, is the durable boundary on reload.
    async function changePending(id, item) {
        try {
            await dbReadyPromise;
            return await new Promise((resolve,reject) => {
                const tx = db.transaction(PENDING_MESSAGE_STORE,"readwrite");
                const store = tx.objectStore(PENDING_MESSAGE_STORE);
                tx.oncomplete = () => resolve(true);
                tx.onabort = () => reject(tx.error);
                if (item) store.put(item);
                else store.delete(String(id));
            });
        } catch { return false; }
    }

    function deletePendingMessageFromDB(id) {
        return changePending(id, null);
    }
    function deleteMessageFromDB(messageId) {
        if (!db || messageId === null || messageId === undefined) return;
        try {
            const transaction = db.transaction(MESSAGE_STORE, "readwrite");
            transaction.objectStore(MESSAGE_STORE).delete(Number(messageId));
        } catch (error) {
            console.warn("Mesaj cache-dən silinmədi:", error);
        }
    }


    // =========================================================
    // SAVE CONVERSATION TO INDEXEDDB
    // =========================================================

    function saveConversationToDB(otherUser) {

        if (
            !db ||
            !otherUser
        ) {
            return;
        }


        try {

            const transaction =
                db.transaction(
                    CONVERSATION_STORE,
                    "readwrite"
                );


            const store =
                transaction.objectStore(
                    CONVERSATION_STORE
                );


            store.put({

                conversationId:
                    String(conversationId),

                user:
                    otherUser

            });


            transaction.onerror =
                function (event) {

                    console.warn(
                        "İstifadəçi IndexedDB-yə yazılmadı:",
                        event.target.error
                    );

                };

        } catch (error) {

            console.warn(
                "saveConversationToDB xətası:",
                error
            );

        }

    }


    // =========================================================
    // LOAD INITIAL CACHE
    // =========================================================

    function loadInitialCache() {

        if (
            !db ||
            initialCacheLoaded
        ) {
            return;
        }


        initialCacheLoaded = true;


        try {

            const transaction =
                db.transaction(
                    [
                        CONVERSATION_STORE,
                        MESSAGE_STORE,
                        PENDING_MESSAGE_STORE
                    ],
                    "readonly"
                );


            const conversationStore =
                transaction.objectStore(
                    CONVERSATION_STORE
                );


            const messageStore =
                transaction.objectStore(
                    MESSAGE_STORE
                );


            const pendingStore =
                transaction.objectStore(
                    PENDING_MESSAGE_STORE
                );


            const conversationRequest =
                conversationStore.get(
                    String(conversationId)
                );


            const recent = [];
            const cursor = messageStore.index("conversationId").openCursor(String(conversationId),"prev");
            cursor.onsuccess = () => {
                const item = cursor.result;
                if (!item || recent.length >= 20) return;
                recent.push(item.value);
                item.continue();
            };
            const pendingRequest =
                pendingStore
                    .index("conversationId")
                    .getAll(
                        String(conversationId)
                    );


            transaction.oncomplete =
                function () {

                    const cachedConversation =
                        conversationRequest.result;


                    const cachedMessages =
                        recent;


                    const pendingMessages =
                        pendingRequest.result || [];


                    /*
                     * ------------------------------------------------
                     * CONVERSATION
                     * ------------------------------------------------
                     */

                    if (
                        cachedConversation &&
                        cachedConversation.user
                    ) {

                        renderChatUser(
                            cachedConversation.user
                        );

                    }


                    /*
                     * ------------------------------------------------
                     * REAL SERVER MESSAGES
                     * ------------------------------------------------
                     */

                    const validMessages =
                        cachedMessages
                            .filter(function (message) {

                                return (
                                    isRealServerMessage(
                                        message
                                    ) &&
                                    !message.optimistic
                                );

                            })
                            .sort(function (a, b) {

                                /*
                                 * Server ID authoritative.
                                 */
                                return (
                                    Number(a.id) -
                                    Number(b.id)
                                );

                            })
                            .slice(-20);


                    validMessages.forEach(
                        function (message) {

                            insertServerMessageInOrder(
                                {...message,cached:true},
                                false
                            );

                        }
                    );


                    if (
                        validMessages.length
                    ) {

                        oldestMessageId =
                            validMessages[0].id;

                    }


                    /*
                     * ------------------------------------------------
                     * CONFIRMED CLIENT IDS
                     * ------------------------------------------------
                     */

                    const confirmedClientIds =
                        new Set();


                    cachedMessages.forEach(
                        function (message) {

                            if (
                                message && message.sender?.id === currentUser.id &&
                                message.client_id
                            ) {

                                confirmedClientIds.add(
                                    String(
                                        message.client_id
                                    )
                                );

                            }

                        }
                    );


                    /*
                     * ------------------------------------------------
                     * PENDING MESSAGES
                     * ------------------------------------------------
                     */

                    pendingMessages
                        .filter(function (message) {

                            return (
                                message &&
                                message.client_id
                            );

                        })
                        .sort(pendingOrder)
                        .forEach(function (message) {

                            const clientId =
                                String(
                                    message.client_id
                                );


                            /*
                             * Server artıq təsdiqləyibsə,
                             * pending lazım deyil.
                             */
                            if (
                                confirmedClientIds.has(
                                    clientId
                                )
                            ) {

                                deletePendingMessageFromDB(
                                    clientId
                                );

                                return;

                            }


                            /*
                             * DOM-da artıq varsa yaratma.
                             */
                            if (
                                findOptimisticByClientId(
                                    clientId
                                )
                            ) {

                                return;

                            }


                            lastQueued = Math.max(lastQueued, getMessageTimestamp(message));
                            pending.set(clientId,message);
                            renderOptimisticMessage(message);

                        });


                    /*
                     * Cache hazırdır.
                     */
                    isInitialLoading = false;


                    /*
                     * Chat aşağıda açılır.
                     */
                    requestAnimationFrame(
                        function () {

                            if (
                                validMessages.length ||
                                pendingMessages.length
                            ) {

                                scrollToBottom();

                            }

                        }
                    );


                    /*
                     * İndi API + WebSocket başlayır.
                     */
                    initializeChat();

                };


            transaction.onerror =
                function (event) {

                    console.warn(
                        "IndexedDB initial cache xətası:",
                        event.target.error
                    );


                    isInitialLoading = false;


                    initializeChat();

                };

        } catch (error) {

            console.warn(
                "loadInitialCache xətası:",
                error
            );


            isInitialLoading = false;


            initializeChat();

        }

    }


    // =========================================================
    // INITIALIZE CHAT
    // =========================================================

    function initializeChat() {

        if (chatInitialized) {
            return;
        }


        chatInitialized = true;


        /*
         * Cache artıq göstərilib.
         *
         * Bundan sonra API və WebSocket işləyir.
         */
        loadConversation();

        loadMessages();

        document.addEventListener("visibilitychange", scheduleReceipts);

        connection.connect();
        requestOutgoingQueue();
        recoverOutbox(currentUser.id,conversationId);

    }


    // =========================================================
    // RENDER CHAT USER
    // =========================================================

    function renderChatUser(otherUser) {

        window.DMSOtherUser = otherUser;

        if (!otherUser) {
            return;
        }

        const currentUser = JSON.parse(authStore.getItem("currentUser") || "{}");

        let fullName;

        if (currentUser && Number(otherUser.id) === Number(currentUser.id)) {
            fullName = "özünlə söhbət";
        } else {
            fullName = (
                (otherUser.first_name || "") +
                " " +
                (otherUser.last_name || "")
            ).trim();

            if (!fullName) {
                fullName = otherUser.username || "İstifadəçi";
            }
        }




        $("#chatUserName")
            .text(fullName);


        // -----------------------------------------------------
        // AVATAR
        // -----------------------------------------------------

        let avatarText = "";


        if (otherUser.first_name) {

            avatarText +=
                otherUser.first_name
                    .charAt(0)
                    .toUpperCase();

        }


        if (otherUser.last_name) {

            avatarText +=
                otherUser.last_name
                    .charAt(0)
                    .toUpperCase();

        }


        if (!avatarText) {

            avatarText =
                otherUser.username
                    ? otherUser.username
                        .charAt(0)
                        .toUpperCase()
                    : "U";

        }


        $("#chatUserAvatar")
            .text(avatarText);


        // -----------------------------------------------------
        // STATUS
        // -----------------------------------------------------

        const $status =
            $("#chatUserStatus");

        const $onlineDot =
            $("#chatUserOnlineDot");

        // Özünlə söhbət
        if (Number(otherUser.id) === Number(currentUser.id)) {

            $status.text("").hide();
            $onlineDot.hide();

            return;
        }

        // Digər istifadəçilər
        $status.show();
        $onlineDot.show();

        if (otherUser.is_online === true) {

            $status
                .text("Onlayn")
                .removeClass("offline")
                .addClass("online");

            $onlineDot
                .removeClass("offline-dot")
                .addClass("online-dot");

            return;
        }

        if (otherUser.last_seen) {

            $status
                .text(
                    "Son giriş: " +
                    formatLastSeen(
                        otherUser.last_seen
                    )
                )
                .removeClass("online")
                .addClass("offline");

            $onlineDot
                .removeClass("online-dot")
                .addClass("offline-dot");

            return;
        }

        $status
            .text("Son giriş məlum deyil")
            .removeClass("online")
            .addClass("offline");

        $onlineDot
            .removeClass("online-dot")
            .addClass("offline-dot");

    }


    // =========================================================
    // LOAD CONVERSATION API
    // =========================================================

    function loadConversation() {

        apiRequest({

            url:
                API_URL +
                "/api/conversations/?id=" + conversationId,

            type:
                "GET",


            success:
                function (conversations) {

                    if (
                        !Array.isArray(
                            conversations
                        )
                    ) {
                        return;
                    }


                    const conversation =
                        conversations.find(
                            function (item) {

                                return (
                                    String(item.id) ===
                                    String(conversationId)
                                );

                            }
                        );


                    if (!conversation) {

                        window.location.href =
                            "chats.html";

                        return;

                    }


                    $("#muteChatButton").data("muted",conversation.is_muted).find("span")
                        .text(conversation.is_muted ? "Səsi aç" : "Bildirişləri susdur");
                    let otherUser = null;


                    if (
                        Array.isArray(
                            conversation.participants
                        )
                    ) {

                        otherUser = conversation.participants.find(user =>
                            String(user.id) !== String(currentUser.id)
                        ) || conversation.participants.find(user =>
                            String(user.id) === String(currentUser.id)
                        );

                    }


                    if (!otherUser) {
                        return;
                    }


                    renderChatUser(
                        otherUser
                    );


                    saveConversationToDB(
                        otherUser
                    );

                },


            error:
                function (xhr) {

                    console.warn(
                        "Söhbət API-dən yüklənmədi:",
                        xhr.status
                    );

                }

        });

    }


    // =========================================================
    // LOAD MESSAGES API
    // =========================================================

    let syncing, syncAgain = false, cursor = null, pollTimer, pollAt = 0;
    const socketOpen = () => connection.current()?.readyState === WebSocket.OPEN;

    function scheduleSync() {
        if (!document.hidden && navigator.onLine !== false) {
            const delay = socketOpen() ? 45000 : 5000;
            // Failing handshakes must never postpone the REST fallback.
            if (pollTimer && pollAt <= Date.now()+delay) return;
            clearTimeout(pollTimer);
            pollAt = Date.now()+delay;
            pollTimer = setTimeout(loadMessages,delay);
        }
    }

    function loadMessages() {
        clearTimeout(pollTimer);
        pollTimer = null;
        if (!chatInitialized || navigator.onLine === false) return;
        if (syncing) { syncAgain = true; return; }
        // Revalidate the most recent page as well as any missed events. Never
        // advance this cursor on a socket frame that could jump over a gap.
        const known = [...liveMessages.keys()].map(Number).sort((a,b)=>a-b);
        const high = cursor ?? known.at(-1);
        let after = high == null ? null : Math.min(high, (known.at(-20) || known[0] || 1)-1);
        syncing = (async () => {
            do {
                const snapshot = new Map(liveMessages);
                const page = await apiRequest({url:roomUrl+"messages/"+(after===null?"":"?after="+after)});
                if (!Array.isArray(page)) break;
                const follow = cursor === null || isNearBottom();
                const ids = new Set(page.map(m=>String(m.id)));
                for (const [id,m] of snapshot) {
                    if (liveMessages.get(id) === m && Number(id) > (after ?? 0) && !ids.has(id)
                        && (page.length < 100 || Number(id) <= page.at(-1).id)) removeLocal(id);
                }
                for (const m of page) receiveMessage(m);
                if (cursor === null) hasMoreMessages = page.length >= 20 || known.length >= 20;
                const next = Number(page.at(-1)?.id || after || 0);
                cursor = Math.max(next, cursor ?? 0);
                if (follow && page.length) scrollToBottom();
                if (page.length < 100 || next <= after) break;
                after = next;
            } while (true);
        })().catch(()=>{ /* retry on next heartbeat or network recovery */ })
          .finally(()=>{
              syncing = null;
              isInitialLoading = false;
              $messagesArea.attr("aria-busy","false");
              scheduleReceipts();
              scheduleSync();
              if (syncAgain) { syncAgain = false; loadMessages(); }
          });
    }


    const deviceId = localStorage.getItem("dmsDeviceId") || crypto.randomUUID();
    localStorage.setItem("dmsDeviceId", deviceId);
    const acknowledgements = new Map();
    let receiptTimer;
    function scheduleReceipts() {
        if (receiptTimer || navigator.onLine === false) return;
        receiptTimer = setTimeout(() => {
            receiptTimer = null;
            const box = $messagesArea[0].getBoundingClientRect();
            const batches = [[], []];
            $messagesArea.find(".received:not(.optimistic-message)").each(function () {
                const id = Number(this.dataset.messageId);
                if (acknowledgements.get(id) === 2 || liveMessages.get(String(id))?.cached) return;
                const rect = this.getBoundingClientRect();
                const visible = !document.hidden && rect.height > 0 && rect.bottom > box.top && rect.top < box.bottom;
                const level = visible ? 2 : 1;
                if ((acknowledgements.get(id) || 0) >= level) return;
                batches[level - 1].push(id);
                acknowledgements.set(id, level);
            });
            batches.forEach((ids, index) => {
                while (ids.length) {
                    const batch = ids.splice(0,100);
                    apiRequest({url:roomUrl+"read/", type:"POST",contentType:"application/json",
                        data:JSON.stringify({ids:batch,read:index===1,device_id:deviceId})})
                      .fail(()=>{
                          for (const id of batch) if (acknowledgements.get(id)===index+1) acknowledgements.delete(id);
                          setTimeout(scheduleReceipts,3000);
                      });
                }
            });
        },180);
    }
    $messagesArea.on("scroll", scheduleReceipts);
    const hiddenIds = new Set();
    function removeLocal(id) {
        id = String(id);
        hiddenIds.add(id);
        $messagesArea.find('[data-message-id="' + id + '"]').remove();
        renderedMessageIds.delete(id);
        liveMessages.delete(id);
        deleteMessageFromDB(id);
        refreshQuotes(id);
        if (String(replyTargetId) === id) $("#cancelReplyButton").trigger("click");
        if (String(contextMessageId) === id) closeMessageContextMenu();
    }
    function refreshQuotes(id) {
        const original = liveMessages.get(String(id));
        $messagesArea.find('[data-quote="' + id + '"]').text(original?.content || t("deleted"));
    }
    function applyUpdate(message) {
        const id = String(message.id);
        const old = liveMessages.get(id);
        if (!old || hiddenIds.has(id)) return;
        // A delayed history response must not roll back a receipt or tombstone.
        if (old.deleted_for_everyone && !message.deleted_for_everyone) return;
        if (old.edited_at && (!message.edited_at || old.edited_at > message.edited_at) && !message.deleted_for_everyone) return;
        const merged = {...message, delivered_at:old.delivered_at || message.delivered_at,
            read_at:old.read_at || message.read_at, is_read:old.is_read || message.is_read};
        if (!old.cached && JSON.stringify(old) === JSON.stringify(merged)) return;
        liveMessages.set(id,merged);
        $messagesArea.find('[data-message-id="' + id + '"]').replaceWith(createMessageElement(merged));
        saveMessageToDB(merged);
        if (old.content !== merged.content) refreshQuotes(id);
    }

    function setStatus(row, m) {
        const level = m.optimistic ? (m.failed ? "failed" : "sending")
            : m.read_at || m.is_read ? "read" : m.delivered_at ? "delivered" : "sent";
        const icon = {sending:"clock",failed:"circle-exclamation",sent:"check",delivered:"check-double",read:"check-double"}[level];
        row.attr("data-status",level).find(".message-read")
            .attr("class","message-read fa-solid fa-"+icon+(level==="read"?" is-read":""))
            .attr({title:t(level),"aria-label":t(level)});
        row.find(".retry-send").remove();
        if (level==="failed") $("<button type=button class=retry-send>").text(t("retry"))
            .on("click",e=>{e.stopPropagation(); retry(m.client_id);}).appendTo(row.find(".message-meta"));
    }

    function createMessageElement(message) {

        const senderId =
            message.sender &&
            message.sender.id;


        const currentUserId =
            currentUser &&
            currentUser.id;


        const isSent =
            String(senderId) ===
            String(currentUserId);


        const messageClass =
            isSent
                ? "sent"
                : "received";

        const isCall =
            message.message_type === "call";

        const callDuration =
            Number(message.call_duration) || 0;

        const minutes =
            Math.floor(callDuration / 60);

        const seconds =
            callDuration % 60;

        const formattedDuration =
            `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;


        const optimisticClass =
            message.optimistic
                ? " optimistic-message"
                : "";


        const messageId =
            message.id || "";


        const clientId =
            message.client_id || "";


        const createdAt =
            message.created_at || "";


        const $message =
            $(
                `
                <div
                    class="message-row ${messageClass}${optimisticClass}"
                    data-message-id="${escapeHtmlAttribute(messageId)}"
                    data-client-id="${escapeHtmlAttribute(clientId)}"
                    data-created-at="${escapeHtmlAttribute(createdAt)}"
                >

                    <div class="message-bubble">

                        <p></p>

                        <div class="message-meta">

                            <time></time>

                            ${isSent ? '<i class="message-read"></i>' : ''}

                        </div>

                    </div>

                </div>
                `
            );

        $message.find(".message-bubble").attr({tabindex:0, "aria-haspopup":"menu"});
        if (message.edited_at) $("<small>").text(t("edited")).prependTo($message.find(".message-meta"));
        if (message.forwarded) $("<small>").text(t("forward")).prependTo($message.find(".message-bubble"));
        if (isSent) setStatus($message,message);
        if (message.reply_to) {
            const repliedMessage = liveMessages.get(String(message.reply_to));
            const replyText = repliedMessage
                ? repliedMessage.content
                : "#" + message.reply_to;
            const $preview = $("<div>").addClass("message-reply-preview").attr("data-quote",message.reply_to).text(replyText || t("deleted"));
            $message.find(".message-bubble").prepend($preview);
        }

        if (message.deleted_for_everyone) {
            const language = window.currentLanguage || "az";
            const deletedLabel = window.translations?.[language]?.["message.deleted"] || "Bu mesaj silinib";
            $message.find("p").text(deletedLabel);
            $message.addClass("deleted-message");
        }


        if (isCall) {

            $message.addClass("call-message");

            $message
                .find("p")
                .text(message.content || "Səsli zəng");

            $message
                .find(".message-bubble")
                .prepend(`
                    <div class="call-message-info">
                        <i class="fa-solid fa-phone"></i>
                        <strong>${formattedDuration}</strong>
                    </div>
                `);

        } else if (!message.deleted_for_everyone) {

            $message
                .find("p")
                .text(message.content || "");

        }


        $message
            .find("time")
            .text(
                formatMessageTime(
                    message.created_at
                )
            );

        if (Array.isArray(message.reactions) && message.reactions.length) {
            const counts = new Map();
            message.reactions.forEach(function (reaction) {
                counts.set(reaction.emoji, (counts.get(reaction.emoji) || 0) + 1);
            });
            const $reactions = $("<div>").addClass("message-reactions");
            counts.forEach(function (count, emoji) {
                $("<span>").addClass("message-reaction-chip")
                    .text(emoji + (count > 1 ? " " + count : ""))
                    .appendTo($reactions);
            });
            $message.find(".message-bubble").append($reactions);
        }


        return $message;

    }


    // =========================================================
    // FIND OPTIMISTIC BY CLIENT ID
    // =========================================================

    function findOptimisticByClientId(id) {
        return pendingRows.get(String(id));
    }

    function insertServerMessageInOrder(message, saveToDB = true) {
        if (!isRealServerMessage(message)) return false;
        const id = String(message.id);
        if (renderedMessageIds.has(id) || hiddenIds.has(id)) return false;
        const row = createMessageElement(message);
        // Walk only the out-of-order suffix. Pending rows always follow committed ones.
        const box = $messagesArea[0];
        let node = box.lastElementChild;
        while (node && (node.classList.contains("optimistic-message") || Number(node.dataset.messageId)>Number(id))) {
            node = node.previousElementSibling;
        }
        box.insertBefore(row[0],node ? node.nextSibling : box.firstChild);
        renderedMessageIds.add(id);
        liveMessages.set(id,message);
        oldestMessageId = Math.min(oldestMessageId || Number(id),Number(id));
        if (saveToDB) saveMessageToDB(message);
        if (message.sender?.id !== currentUser.id && !message.cached) scheduleReceipts();
        return true;
    }

    function receiveMessage(message) {
        if (!isRealServerMessage(message) || String(message.conversation)!==conversationId) return false;
        const id = String(message.id);
        const clientId = message.client_id;
        const own = message.sender?.id === currentUser.id;
        if (own && clientId && pending.has(clientId)) {
            pendingRows.get(clientId)?.remove();
            pendingRows.delete(clientId);
            pending.delete(clientId);
            if (activeAck?.id === clientId) activeAck.finish(true);
            deletePendingMessageFromDB(clientId);
        }
        if (liveMessages.has(id)) {
            applyUpdate(message);
            return false;
        }
        return insertServerMessageInOrder(message);
    }

    function renderOptimisticMessage(message) {
        if (pendingRows.has(message.client_id)) return;
        const row = createMessageElement({...message,optimistic:true});
        pendingRows.set(message.client_id,row);
        $messagesArea.append(row);
    }
    function escapeHtmlAttribute(value) {

        return String(value)

            .replace(
                /&/g,
                "&amp;"
            )

            .replace(
                /"/g,
                "&quot;"
            )

            .replace(
                /</g,
                "&lt;"
            )

            .replace(
                />/g,
                "&gt;"
            );

    }


    // =========================================================
    // MESSAGE TIME
    // =========================================================

    function formatMessageTime(dateString) {

        const date =
            new Date(
                dateString
            );


        if (
            isNaN(
                date.getTime()
            )
        ) {

            return "";

        }


        return date.toLocaleTimeString(
            "az-AZ",
            {
                hour: "2-digit",
                minute: "2-digit"
            }
        );

    }


    // =========================================================
    // LAST SEEN
    // =========================================================

    function formatLastSeen(dateString) {

        const date = new Date(dateString);

        if (
            isNaN(
                date.getTime()
            )
        ) {
            return "—";
        }

        const now = new Date();

        const sameDay =
            date.getFullYear() === now.getFullYear() &&
            date.getMonth() === now.getMonth() &&
            date.getDate() === now.getDate();

        if (sameDay) {

            return `Bugün, ${String(
                date.getHours()
            ).padStart(2, "0")}:${String(
                date.getMinutes()
            ).padStart(2, "0")}`;

        }

        const day =
            String(
                date.getDate()
            ).padStart(2, "0");

        const month =
            String(
                date.getMonth() + 1
            ).padStart(2, "0");

        const year =
            date.getFullYear();

        const hour =
            String(
                date.getHours()
            ).padStart(2, "0");

        const minute =
            String(
                date.getMinutes()
            ).padStart(2, "0");

        return `${day}.${month}.${year}, ${hour}:${minute}`;
    }


    // =========================================================
    // SEND MESSAGE
    // =========================================================

    async function sendMessage() {

        const message =
            $messageInput
                .val()
                .trim();


        if (!message || message.length > 10000) {
            return;
        }


        /*
         * Hər mesaj üçün unikal client_id.
         */
        const clientId =
            generateClientId();


        /*
         * Input təmizlənir.
         */
        $messageInput.val("");


        $messageInput.css(
            "height",
            "auto"
        );


        /*
         * Optimistic message.
         */
        const optimisticMessage = {

            id:
                clientId,

            client_id:
                clientId,

            reply_to:
                replyTargetId,

            conversationId:
                String(
                    conversationId
                ),

            sender:
                currentUser,

            content:
                message,

            created_at: new Date(lastQueued = Math.max(lastQueued+1, Date.now())).toISOString(),

            optimistic:
                true

        };


        /*
         * 1. Əvvəl UI.
         */
        renderOptimisticMessage(
            optimisticMessage
        );

        replyTargetId = null;
        $("#replyComposer").prop("hidden", true);


        /*
         * 2. Scroll.
         */
        scrollToBottom();


        await stage(optimisticMessage);
    }

    async function stage(item) {
        const id = item.client_id;
        pending.set(id,item);
        item.saving = true;
        const saved = await changePending(id,{...item,saving:false});
        item.saving = false;
        if (!pending.has(id)) return;
        if (!saved) {
            item.failed = true;
            setStatus(pendingRows.get(id),item);
        }
        requestOutgoingQueue();
    }

    async function retry(id) {
        const item = pending.get(id);
        if (!item?.failed) return;
        item.failed = false;
        item.attempts = 0;
        setStatus(pendingRows.get(id),item);
        await stage(item);
    }

    function waitForAck(item) {
        return new Promise(resolve => {
            const finish = result => {
                clearTimeout(timer);
                activeAck = null;
                resolve(result);
            };
            const timer = setTimeout(()=>finish(false),4500);
            activeAck = {id:item.client_id,finish};
            try {
                connection.current().send(JSON.stringify({type:"message",ack:true,message:item.content,
                    client_id:item.client_id,reply_to:item.reply_to || null}));
            } catch { finish(false); }
        });
    }

    let nextSendAt = 0;
    function requestOutgoingQueue(delay=0) {
        if (draining || !chatInitialized || navigator.onLine===false) return;
        if (delay) nextSendAt = Date.now()+delay;
        clearTimeout(retryTimer);
        retryTimer = setTimeout(drain, Math.max(0,nextSendAt-Date.now()));
    }

    async function drain() {
        if (draining) return;
        draining = true;
        let nextDelay = 0;
        try {
            // A single in-flight operation preserves send order across both transports.
            while (navigator.onLine !== false && !loggingOut) {
                const item = [...pending.values()].filter(m=>!m.failed).sort(pendingOrder)[0];
                if (!item || item.saving) break;
                const id = item.client_id;
                if (socketOpen()) {
                    const result = await waitForAck(item);
                    if (!pending.has(id)) continue;
                    if (result === "rejected") item.failed = true;
                }
                if (navigator.onLine === false) break;
                if (!item.failed) {
                    try {
                        const response = await apiRequest({url:roomUrl+"messages/create/",
                            type:"POST",contentType:"application/json",
                            data:JSON.stringify({client_id:id,content:item.content,reply_to:item.reply_to || null})});
                        if (response.client_id === id) receiveMessage(response);
                    } catch (xhr) {
                        if ([400,403,404,409,413,422].includes(xhr.status)) item.failed = true;
                        if (xhr.status===429) nextDelay = Math.max(1000,Number(xhr.getResponseHeader("Retry-After")||5)*1000);
                    }
                }
                if (!pending.has(id)) continue;
                if (navigator.onLine === false) break;
                item.attempts = (item.attempts || 0)+1;
                if (!item.failed && item.attempts < 4) {
                    nextDelay ||= 500 * 2**item.attempts;
                    break;
                }
                item.failed = true;
                setStatus(pendingRows.get(id),item);
                await changePending(id,item);
            }
        } finally {
            draining = false;
            if (nextDelay) requestOutgoingQueue(nextDelay);
        }
    }
    $("#sendButton").on(
        "click",
        function () {

            sendMessage();

        }
    );


    // =========================================================
    // ENTER SEND
    // =========================================================

    $messageInput.on(
        "keydown",
        function (event) {

            if (
                event.key === "Enter" &&
                !event.shiftKey
            ) {

                event.preventDefault();

                sendMessage();

            }

        }
    );


    // =========================================================
    // AUTO RESIZE
    // =========================================================

    $messageInput.on(
        "input",
        function () {

            this.style.height =
                "auto";


            this.style.height =
                Math.min(
                    this.scrollHeight,
                    120
                ) + "px";

        }
    );


    // =========================================================
    // SCROLL TO BOTTOM
    // =========================================================

    function scrollToBottom() {

        const element = $messagesArea[0];

        if (!element) {
            return;
        }

        requestAnimationFrame(function () {

            element.scrollTop = element.scrollHeight;

            hideNewMessageButton();

        });
    }


    // =========================================================
    // NEW MESSAGE NOTIFICATION
    // =========================================================

    function showNewMessageButton() {

        $newMessageButton.addClass("active");

    }


    function hideNewMessageButton() {

        $newMessageButton.removeClass("active");

    }


    // Bildirişə basanda son mesaja keç.
    $newMessageButton.on("click", function () {

        scrollToBottom();

    });


    // =========================================================
    // NEAR BOTTOM
    // =========================================================

    function isNearBottom() {

        const element =
            $messagesArea[0];


        if (!element) {
            return true;
        }


        const distance =
            element.scrollHeight -
            element.scrollTop -
            element.clientHeight;


        return distance <= 100;

    }


    // =========================================================
    // LOAD OLDER MESSAGES
    // =========================================================

    function loadOlderMessages() {

        if (
            loadingOlderMessages ||
            !hasMoreMessages ||
            !oldestMessageId
        ) {

            return;

        }


        loadingOlderMessages = true;


        const element =
            $messagesArea[0];


        if (!element) {

            loadingOlderMessages = false;

            return;

        }


        const oldScrollHeight =
            element.scrollHeight;


        const oldScrollTop =
            element.scrollTop;


        apiRequest({

            url:
                API_URL +
                "/api/conversations/" +
                conversationId +
                "/messages/?before=" +
                encodeURIComponent(
                    oldestMessageId
                ),

            type:
                "GET",


            success:
                function (messages) {

                    if (
                        !Array.isArray(messages) ||
                        !messages.length
                    ) {

                        hasMoreMessages = false;

                        loadingOlderMessages = false;

                        return;

                    }


                    const validMessages =
                        messages
                            .filter(
                                isRealServerMessage
                            )
                            .sort(
                                function (a, b) {

                                    return (
                                        Number(a.id) -
                                        Number(b.id)
                                    );

                                }
                            );


                    if (
                        !validMessages.length
                    ) {

                        loadingOlderMessages = false;

                        return;

                    }


                    oldestMessageId =
                        validMessages[0].id;


                    if (
                        validMessages.length < 20
                    ) {

                        hasMoreMessages = false;

                    }


                    /*
                     * Ən köhnədən ən yeniyə prepend.
                     */
                    for (
                        let i =
                            validMessages.length - 1;

                        i >= 0;

                        i--
                    ) {

                        const message =
                            validMessages[i];


                        const messageId =
                            String(
                                message.id
                            );


                        if (
                            renderedMessageIds.has(
                                messageId
                            )
                        ) {

                            continue;

                        }


                        renderedMessageIds.add(
                            messageId
                        );


                        liveMessages.set(
                            messageId,
                            message
                        );


                        saveMessageToDB(
                            message
                        );


                        const $message =
                            createMessageElement(
                                message
                            );


                        $messagesArea.prepend(
                            $message
                        );

                    }


                    requestAnimationFrame(
                        function () {

                            const newScrollHeight =
                                element.scrollHeight;


                            const difference =
                                newScrollHeight -
                                oldScrollHeight;


                            element.scrollTop =
                                oldScrollTop +
                                difference;


                            loadingOlderMessages =
                                false;

                        }
                    );

                },


            error:
                function (xhr) {

                    console.warn(
                        "Köhnə mesajlar yüklənmədi:",
                        xhr.status
                    );


                    loadingOlderMessages = false;

                }

        });

    }


    // =========================================================
    // SCROLL EVENT
    // =========================================================

    $messagesArea.on(
        "scroll",
        function () {

            if (
                isInitialLoading
            ) {
                return;
            }

            if (isNearBottom()) {
                hideNewMessageButton();
            }


            if (
                this.scrollTop <= 10 &&
                !loadingOlderMessages
            ) {

                loadOlderMessages();

            }

        }
    );


    // =========================================================
    // WEBSOCKET CONNECT
    // =========================================================

    function handleFrame(data) {
        if (data.event==="message_rejected") {
            if (activeAck && data.client_id===activeAck.id) activeAck.finish("rejected");
            return;
        }
        if (data.event==="message_hidden") return removeLocal(data.message_id);
        if (["messages_delivered","messages_read"].includes(data.event)) {
            if (data.reader_id===currentUser.id) return;
            for (const id of data.message_ids) {
                const m = liveMessages.get(String(id));
                if (!m || m.sender.id!==currentUser.id) continue;
                m.delivered_at ||= data.at;
                if (data.event==="messages_read") {
                    m.read_at ||= data.at;
                    m.is_read = true;
                }
                setStatus($messagesArea.find('[data-message-id="'+id+'"]'),m);
                saveMessageToDB(m);
            }
            return;
        }
        if (!data.message) return;
        if (["message_updated","message_deleted"].includes(data.event)) return applyUpdate(data.message);
        const follow = isNearBottom();
        if (receiveMessage(data.message)) {
            if (follow) scrollToBottom();
            else if (data.message.sender.id!==currentUser.id) showNewMessageButton();
        }
    }

    let inboxTimer;
    window.addEventListener("dms:inbox",({detail})=>{
        if (String(detail?.conversation_id)!==conversationId) return;
        if (inboxTimer) return;
        inboxTimer = setTimeout(()=>{
            inboxTimer = null;
            if (!liveMessages.has(String(detail.message_id))) loadMessages();
        },600);
    });
    navigator.serviceWorker?.addEventListener("message",({data})=>{
        if (data?.type==="dms:message" && String(data.payload?.conversation_id)===conversationId) loadMessages();
    });
    connection = sessionSocket("/ws/chat/"+conversationId+"/", {
        open() {
            requestOutgoingQueue();
            // Cover the interval between the initial HTTP snapshot and subscription.
            loadMessages();
        },
        message:handleFrame,
        close() {
            activeAck?.finish(false);
            scheduleSync();
        },
        resume() {
            loadMessages();
            scheduleReceipts();
            requestOutgoingQueue();
        }
    });
    $("#backButton").on(
        "click",
        function () {

            window.location.href =
                "chats.html";

        }
    );


    // =========================================================
    // SEARCH
    // =========================================================

    $("#chatSearchButton").on(
        "click",
        function () {

            $("#chatSearchBox")
                .addClass("active");


            $("#messageSearch")
                .trigger("focus");

        }
    );


    $("#closeChatSearch").on(
        "click",
        function () {

            $("#messageSearch")
                .val("");


            $(".message-row")
                .show();


            $("#chatSearchBox")
                .removeClass("active");

        }
    );


    $("#messageSearch").on(
        "input",
        function () {

            const searchText =
                $(this)
                    .val()
                    .toLowerCase()
                    .trim();


            if (!searchText) {

                $(".message-row")
                    .show();

                return;

            }


            $(".message-row").each(
                function () {

                    const text =
                        $(this)
                            .find("p")
                            .text()
                            .toLowerCase();


                    $(this).toggle(
                        text.includes(
                            searchText
                        )
                    );

                }
            );

        }
    );


    // =========================================================
    // MORE MENU
    // =========================================================

    $("#chatMoreButton").on(
        "click",
        function (event) {

            event.stopPropagation();


            $("#chatMoreMenu")
                .toggleClass("active");


            $("#attachmentMenu")
                .removeClass("active");


            $("#emojiMenu")
                .removeClass("active");

        }
    );


    // =========================================================
    // ATTACHMENT MENU
    // =========================================================

    $("#attachmentButton").on(
        "click",
        function (event) {

            event.stopPropagation();


            $("#attachmentMenu")
                .toggleClass("active");


            $("#chatMoreMenu")
                .removeClass("active");


            $("#emojiMenu")
                .removeClass("active");

        }
    );


    // =========================================================
    // EMOJI MENU
    // =========================================================

    $("#emojiButton").on(
        "click",
        function (event) {

            event.stopPropagation();


            $("#emojiMenu")
                .toggleClass("active");


            $("#chatMoreMenu")
                .removeClass("active");


            $("#attachmentMenu")
                .removeClass("active");

        }
    );


    // =========================================================
    // CLOSE MENUS
    // =========================================================

    $(document).on(
        "click",
        function () {

            $("#chatMoreMenu")
                .removeClass("active");


            $("#attachmentMenu")
                .removeClass("active");


            $("#emojiMenu")
                .removeClass("active");

        }
    );


    $(
        "#chatMoreMenu, #attachmentMenu, #emojiMenu"
    ).on(
        "click",
        function (event) {

            event.stopPropagation();

        }
    );


    // =========================================================
    // PHOTO & FILE
    // =========================================================

    $("#photoButton").on(
        "click",
        function () {

            $("#fileInput")
                .attr(
                    "accept",
                    "image/*"
                )
                .trigger("click");

        }
    );


    $("#fileButton").on(
        "click",
        function () {

            $("#fileInput")
                .attr(
                    "accept",
                    "*/*"
                )
                .trigger("click");

        }
    );


    $("#fileInput").on(
        "change",
        function () {

            const file =
                this.files[0];


            if (!file) {
                return;
            }


            console.log(
                "Seçilmiş fayl:",
                file.name
            );


            $(this).val("");

        }
    );


    // =========================================================
    // MUTE
    // =========================================================

    $("#muteChatButton").on("click", function () {
        const btn = $(this);
        apiRequest({url:API_URL+"/api/conversations/"+conversationId+"/mute/",type:"POST",
            contentType:"application/json",data:JSON.stringify({muted:!btn.data("muted")})})
            .done(res=>btn.data("muted", res.is_muted).find("span").text(res.is_muted?"Səsi aç":"Bildirişləri susdur"))
            .fail(()=>sheet("error"));
        $("#chatMoreMenu").removeClass("active");
    });
    $("#clearChatButton").on("click",function () {
        apiRequest({url:API_URL+"/api/conversations/"+conversationId+"/hide/",type:"POST"})
            .done(()=>location.replace("chats.html")).fail(()=>sheet("error"));
    });
    // =========================================================
    // EMOJI SELECTION
    // =========================================================

    $(document).on(
        "click",
        ".emoji-item",
        function (event) {

            event.stopPropagation();


            const emoji =
                $(this).text();


            const textarea =
                $("#messageInput")[0];


            if (!textarea) {
                return;
            }


            const start =
                textarea.selectionStart;


            const end =
                textarea.selectionEnd;


            const text =
                textarea.value;


            textarea.value =
                text.substring(
                    0,
                    start
                ) +
                emoji +
                text.substring(
                    end
                );


            textarea.selectionStart =
                start +
                emoji.length;


            textarea.selectionEnd =
                start +
                emoji.length;


            $("#messageInput")
                .trigger("input");


            textarea.focus();

        }
    );


    // =========================================================
    // MESSAGE CONTEXT ACTIONS
    // =========================================================

    const $messageContextMenu = $("#messageContextMenu");
    const actionIcons = ["reply","copy","share","pen","face-smile","circle-info","eye-slash","trash"];
    $messageContextMenu.find("button").each(function(i) {
        $("<i aria-hidden=true>").addClass("fa-solid fa-"+actionIcons[i]).prependTo(this);
    });
    let longPressTimer = null;

    function closeMessageContextMenu() {
        $messageContextMenu.prop("hidden", true);
        contextMessageId = null;
    }

    function openMessageContextMenu(messageId, x, y) {
        const message = liveMessages.get(String(messageId));
        if (!message) return;
        contextMessageId = String(message.id);
        const ownMessage = String(message.sender?.id) === String(currentUser?.id);
        $messageContextMenu.find('[data-message-action="edit"], [data-message-action="delete-everyone"]')
            .toggle(ownMessage && !message.deleted_for_everyone);
        $messageContextMenu.find('[data-message-action="reply"], [data-message-action="forward"], [data-message-action="react"]')
            .toggle(!message.deleted_for_everyone);
        if (message.message_type === "call" || message.deleted_for_everyone) {
            $messageContextMenu.find('[data-message-action="edit"],[data-message-action="copy"],[data-message-action="forward"]').hide();
        }
        $messageContextMenu.prop("hidden", false);
        $messageContextMenu.find("button:visible").first().trigger("focus");
        const menuWidth = $messageContextMenu.outerWidth() || 190;
        const menuHeight = $messageContextMenu.outerHeight() || 300;
        $messageContextMenu.css({
            left: Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8)) + "px",
            top: Math.max(8, Math.min(y, window.innerHeight - menuHeight - 8)) + "px"
        });
    }

    $messagesArea.on("click keydown", ".message-bubble", function (event) {
        if (event.type === "keydown" && !["Enter", " "].includes(event.key)) return;
        event.stopPropagation();
        event.preventDefault();
        const rect = this.getBoundingClientRect();
        openMessageContextMenu(this.parentElement.dataset.messageId, event.clientX || rect.left, event.clientY || rect.top);
    });
    $messagesArea.on("contextmenu", ".message-row", function (event) {
        event.preventDefault();
        openMessageContextMenu($(this).attr("data-message-id"), event.clientX, event.clientY);
    });

    $messagesArea.on("pointerdown", ".message-row", function (event) {
        if (event.pointerType !== "touch") return;
        const row = this;
        const x = event.clientX;
        const y = event.clientY;
        clearTimeout(longPressTimer);
        longPressTimer = setTimeout(function () {
            openMessageContextMenu($(row).attr("data-message-id"), x, y);
        }, 550);
    });

    $messagesArea.on("pointerup pointercancel pointermove", ".message-row", function () {
        clearTimeout(longPressTimer);
    });

    $(document).on("click", function (event) {
        if (!$(event.target).closest("#messageContextMenu").length) closeMessageContextMenu();
    });

    const t = key => window.translations[window.currentLanguage]?.["message." + key] || key;
    const dialog = document.getElementById("actionDialog");
    const panel = $("#actionPanel");
    function sheet(key) {
        panel.empty();
        $("#actionTitle").text(t(key));
        if (!dialog.open) dialog.showModal();
        return panel;
    }
    function submitAction(id, action, body) {
        return apiRequest({url:API_URL + "/api/messages/" + id + "/" + action + "/",
            type:"POST", contentType:"application/json",data:JSON.stringify(body)})
            .done(message => {
                if (body.scope === "me") removeLocal(id);
                else if (action !== "forward") applyUpdate(message);
                dialog.close();
            }).fail(() => sheet("error"));
    }
    function button(label, fn) {
        return $("<button type=button>").text(label).one("click",fn).appendTo(panel);
    }
    $(document).on("keydown",event => {
        if (event.key === "Escape") closeMessageContextMenu();
    });
    $messageContextMenu.on("click", "[data-message-action]", function () {
        const action = $(this).data("message-action");
        const message = liveMessages.get(String(contextMessageId));
        closeMessageContextMenu();
        if (!message) return;


        if (action === "reply") {
            replyTargetId = message.id;
            const senderName = [message.sender?.first_name, message.sender?.last_name].filter(Boolean).join(" ") || message.sender?.username || "";
            $("#replyComposerText").text(senderName + ": " + (message.content || ""));
            $("#replyComposer").prop("hidden", false);
            $messageInput.trigger("focus");
            return;
        }
        if (action === "copy") {
            const fallback = () => $("<textarea readonly>").val(message.content).appendTo(sheet("copy")).trigger("select");
            if (navigator.clipboard) navigator.clipboard.writeText(message.content).catch(fallback);
            else fallback();
        } else if (action === "info") {
            sheet("info");
            for (const [key, value] of [["sent", message.created_at],["delivered",message.delivered_at],["read",message.read_at],["edited",message.edited_at]]) {
                if (!value && key === "edited") continue;
                $("<p>").text(t(key)+" · "+(value ? new Date(value).toLocaleString(window.currentLanguage) : "—")).appendTo(panel);
            }
        } else if (action === "forward") {
            sheet("forward");
            apiRequest({url:API_URL+"/api/conversations/"}).done(list => {
                if (!dialog.open) return;
                for (const chat of list) {
                    const peer = chat.participants.find(user => user.id !== currentUser.id) || currentUser;
                    button(peer.first_name || peer.username, () => submitAction(message.id, "forward",
                        {conversation_id:chat.id, client_id:generateClientId()})).attr("data-destination", chat.id);
                }
            }).fail(()=>sheet("error"));
        } else if (action === "edit") {
            const field = $("<textarea maxlength=10000>").val(message.content).appendTo(sheet("edit")).trigger("focus");
            button(t("save"), () => submitAction(message.id,"edit",{content:field.val()}));
        } else if (action === "react") {
            sheet("react").addClass("reactions-grid");
            for (const emoji of ["👍","❤️","😂","😮","😢","🙏","🔥","👏"]) {
                const active = message.reactions?.some(r => r.user_id === currentUser.id && r.emoji === emoji);
                button(emoji, () => submitAction(message.id,"reactions",{emoji, active:!active})).attr("aria-pressed",!!active);
            }
        } else if (action === "delete-me" || action === "delete-everyone") {
            const scope = action === "delete-me" ? "me" : "everyone";
            const label = scope === "me" ? "deleteMe" : "deleteEveryone";
            sheet(label);
            button(t(label), () => submitAction(message.id,"delete",{scope})).addClass("danger");
        }
    });
    dialog.addEventListener("close", () => panel.empty().removeClass("reactions-grid"));
    $("#closeAction").on("click", () => dialog.close());

    $("#cancelReplyButton").on("click", function () {
        replyTargetId = null;
        $("#replyComposer").prop("hidden", true);
    });

    // =========================================================
    // ESC
    // =========================================================

    $(document).on(
        "keydown",
        function (event) {

            if (
                event.key !==
                "Escape"
            ) {

                return;

            }


            $("#chatSearchBox")
                .removeClass("active");


            $("#chatMoreMenu")
                .removeClass("active");


            $("#attachmentMenu")
                .removeClass("active");


            $("#emojiMenu")
                .removeClass("active");


            $("#messageSearch")
                .val("");


            $(".message-row")
                .show();

        }
    );


});
