process.env.PLAYWRIGHT_BROWSERS_PATH = require("node:path").resolve(__dirname,"../.qa");
const {chromium,firefox,webkit} = require("../.qa/node_modules/playwright");
const assert = require("node:assert/strict");
const base = "http://127.0.0.1:18764";
const engine = process.env.DMS_BROWSER || "chrome";
async function main() {
    const driver = {firefox,webkit}[engine] || chromium;
    const browser = await driver.launch(driver === chromium ? {channel:engine,
        args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]}: {});
    const issues = [];
    const start = Date.now();
    async function login(user,width,height) {
        const context = await browser.newContext({viewport:{width,height},hasTouch:width<500,
            permissions:driver===chromium ? ["clipboard-read","clipboard-write","microphone"]:[]});
        await context.route("**/*",route => route.request().url().startsWith("http://127.0.0.1:1876") ? route.continue() : route.abort());
        await context.addInitScript(probe => {
            const Socket = window.WebSocket;
            window.WebSocket = class extends Socket {
                constructor(...args) {
                    super(...args);
                    if (this.url.includes("/ws/chat/")) window.qaChat = this;
                }
            };
            // Only host candidates. Do not contact external relays in local tests.
            const RTC = window.RTCPeerConnection;
            if (typeof RTC !== "function") return;
            window.RTCPeerConnection = class extends RTC {
                constructor(config) {
                    super({iceServers:[]});
                    window.qaPeer = this;
                    if (probe && !window.iceProbe) {
                        window.iceProbe = (async () => {
                            const check = new RTC(config);
                            const types = new Set();
                            try {
                                check.createDataChannel("check");
                                const done = new Promise(resolve => {
                                    const timer = setTimeout(resolve, 12000);
                                    check.onicecandidate = ({candidate}) => {
                                        if (candidate) types.add(candidate.type);
                                        else { clearTimeout(timer); resolve(); }
                                    };
                                });
                                await check.setLocalDescription(await check.createOffer());
                                await done;
                                return {srflx:types.has("srflx"),relay:types.has("relay")};
                            } finally { check.close(); }
                        })();
                    }
                }
            };
        }, process.env.DMS_ICE_PROBE === "1" && user==="Leyla" && engine==="chrome");
        const page = await context.newPage();
        const checkWidth=async()=>{
            if (user!=="Leyla") return;
            for(const [width,height] of [[320,568],[390,844],[844,390],[768,1024],[1280,800]]) {
                await page.setViewportSize({width,height});
                await page.waitForTimeout(120);
                assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),
                    "horizontal overflow "+width+" "+new URL(page.url()).pathname);
            }
        };
        page.setDefaultTimeout(18000);
        page.on("pageerror",e=>{issues.push(e.message); console.error(e.message.slice(0,100))});
        page.on("response",r=>{if(r.status()>=400)console.log(r.status(),new URL(r.url()).pathname)});
        page.on("websocket",ws=>{if(!ws.url().startsWith("ws://127.0.0.1:18765/")||ws.url().includes("?")) issues.push("WS URL")});
        await page.goto(base+"/index.html");
        await checkWidth();
        if (user==="Leyla") {
            for (const lang of ["en","ru","az"]) {
                await page.click("#languageButton");
                await page.click('[data-language="'+lang+'"]');
                assert.equal(await page.getAttribute("html","lang"),lang);
                await page.click("#forgotHelp");
                assert.ok((await page.innerText("#loginFeedback")).length>5);
            }
            await page.click("#darkModeButton");
            assert.equal(await page.evaluate(()=>document.body.classList.contains("dark-mode")),true);
            await page.click("#darkModeButton");
            await page.click("#passwordToggle");
            assert.equal(await page.getAttribute("#password","type"),"text");
            await page.click("#passwordToggle");
            console.log("AZ/EN/RU, help, theme and password visibility OK");
        }
        const loginStarted = Date.now();
        await page.fill("#username",user);
        await page.fill("#password",process.env.DMS_QA_PASSWORD);
        if (user==="Leyla") await page.check("#rememberMe");
        await page.click("#loginButton");
        await page.waitForURL("**/chats.html");
        console.log("login ms", Date.now()-loginStarted);
        assert.equal(await page.evaluate(()=>Boolean(localStorage.getItem("accessToken"))),user==="Leyla");
        if(user==="Leyla") {
            let gets=0;
            page.on("request",r=>{if(r.method()==="GET" && r.url().endsWith("/api/employees/")) gets++;});
            // Newly created QA rooms have no last message and no visible row yet.
            await page.locator('#chatList[aria-busy="false"]').waitFor({state:"attached"});
            console.log("login -> chat list ms",Date.now()-loginStarted);
            await checkWidth();
            const nav=async name=>page.click('[data-page="'+name+'"]');
            for (let i=0;i<2;i++) {
                const t=Date.now();
                await nav("contacts");
                await page.locator("#contactsList > *").first().waitFor();
                console.log("contacts ms",Date.now()-t);
                await nav("chats");
            }
            assert.equal(gets,1);
            await nav("contacts");
            await checkWidth();
            await nav("profile");
            await checkWidth();
            await nav("chats");
            console.log("login, chats, contacts, profile width OK");
        }
        const opened=Date.now();
        await page.goto(base+"/chat.html?conversation=1");
        await page.locator("#chatUserName:not(:empty)").waitFor();
        console.log("open conversation ms",Date.now()-opened);
        return page;
    }
    try {
        const a = await login("Leyla",1280,800), b = await login("Murad",390,844);
        console.log(engine,"login + chat ms",Date.now()-start);
        const row=(p,txt)=>p.locator(".message-row:not(.optimistic-message)").filter({has:p.locator("p",{hasText:txt})}).first();
        const action=async(p,txt,key)=>{
            const t=Date.now();
            await row(p,txt).locator(".message-bubble").click();
            await p.locator("#messageContextMenu").waitFor();
            if (key==="info") console.log("message menu ms",Date.now()-t);
            await p.click('[data-message-action="'+key+'"]');
        };
        const send=async(p,txt)=>{
            await p.fill("#messageInput",txt);
            await p.click("#sendButton");
            await row(p,txt).waitFor();
        };
        const before = Date.now();
        await send(a,"Salam <b>test</b>");
        await row(b,"Salam").waitFor();
        console.log("send -> other browser ms",Date.now()-before);
        for(const [width,height] of [[320,568],[375,667],[390,844],[412,915],[844,390],[768,1024],[1440,900]]) {
            await b.setViewportSize({width,height});
            await b.focus("#messageInput");
            for(const h of [height,Math.max(220,Math.round(height*.55)),height]) {
                await b.setViewportSize({width,height:h});
                await b.waitForTimeout(130);
                const measures=await b.evaluate(()=>{
                    const rect=s=>document.querySelector(s).getBoundingClientRect();
                    const box=document.querySelector("#messagesArea");
                    const spacer=document.createElement("div");
                    spacer.style.minHeight="2500px";
                    box.append(spacer);
                    box.scrollTop=100;
                    const ok=box.scrollTop>0 && rect(".chat-header").top>=-1 &&
                        rect(".message-input-area").bottom<=visualViewport.height+1 &&
                        rect("#messageInput").bottom<=visualViewport.height+1 &&
                        rect("#audioCallButton").right<=innerWidth+1 &&
                        document.documentElement.scrollHeight<=innerHeight+1 && !scrollY;
                    spacer.remove();
                    return ok;
                });
                assert.ok(measures,"viewport "+width+"x"+h);
            }
        }
        await b.setViewportSize({width:390,height:844});
        console.log("21 viewport states OK");
        assert.equal(await b.locator(".message-bubble p b").count(),0);
        await a.locator(".message-read.is-read").first().waitFor();
        await action(a,"Salam","info");
        assert.ok(!(await a.innerText("#actionPanel")).includes("—"));
        await a.click("#closeAction");
        if(driver===chromium) {
            await action(a,"Salam","copy");
            assert.equal(await a.evaluate(()=>navigator.clipboard.readText()),"Salam <b>test</b>");
        }
        await row(b,"Salam").locator(".message-bubble").dispatchEvent("pointerdown",{pointerType:"touch",clientX:40,clientY:200});
        await b.locator("#messageContextMenu").waitFor();
        assert.equal(await b.isVisible('[data-message-action="edit"]'),false);
        await b.click('[data-message-action="reply"]');
        await send(b,"Cavab");
        await row(a,"Cavab").locator(".message-reply-preview").waitFor();
        console.log("reply, read, info, long press OK");
        await action(a,"Salam","edit");
        await a.fill("#actionPanel textarea","Düzəliş");
        await a.click("#actionPanel button");
        await row(b,"Düzəliş").waitFor();
        for(const state of ["visible","hidden"]) {
            await action(b,"Düzəliş","react");
            const clicked=Date.now();
            await b.locator("#actionPanel button").first().click();
            await a.locator(".message-reaction-chip").waitFor({state});
            console.log("reaction -> peer ms",Date.now()-clicked);
        }
        await action(a,"Düzəliş","forward");
        await a.click('[data-destination="2"]');
        await a.locator("#actionDialog").waitFor({state:"hidden"});
        const dest=await a.context().newPage();
        await dest.goto(base+"/chat.html?conversation=2");
        await row(dest,"Düzəliş").waitFor();
        await dest.close();
        console.log("edit, reaction add/remove, forward OK");
        await action(b,"Düzəliş","delete-me");
        await b.click("#actionPanel .danger");
        await row(b,"Düzəliş").waitFor({state:"hidden"});
        await row(a,"Düzəliş").waitFor();
        await b.reload();
        await row(b,"Cavab").waitFor();
        assert.equal(await row(b,"Düzəliş").count(),0);
        await action(b,"Cavab","delete-everyone");
        await b.click("#actionPanel .danger");
        await a.locator(".deleted-message").waitFor();
        await a.setViewportSize({width:768,height:1024});
        for(const p of [a,b]) assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        console.log("both deletes, reload, tablet/mobile OK");
        await b.evaluate(()=>document.body.classList.add("dark-mode"));
        await b.screenshot({path:".qa/mobile.png"});
        await a.screenshot({path:".qa/tablet.png"});
        if(engine === "chrome") {
            await a.click("#audioCallButton");
            await b.click("#rejectCallButton");
            await a.locator("#callModal").waitFor({state:"hidden"});
            console.log("rejection OK");
            const dial=Date.now();
            await a.click("#audioCallButton");
            await b.click("#acceptCallButton");
            for(const p of [a,b]) {
                await p.waitForFunction(()=>window.qaPeer?.connectionState==="connected");
                await p.waitForFunction(async()=>{
                    for(const r of (await window.qaPeer.getStats()).values())
                        if(r.type==="inbound-rtp" && r.kind==="audio" && r.bytesReceived>0) return true;
                });
            }
            console.log("call to bidirectional RTP ms",Date.now()-dial);
            for (const muted of [true,false]) {
                await a.click("#toggleMuteButton");
                await a.waitForFunction(muted=>window.qaPeer.getSenders().some(s=>s.track?.kind==="audio" && s.track.enabled!==muted),muted);
            }
            await a.waitForFunction(()=>/00:0[1-9]/.test(document.querySelector("#callDuration").textContent));
            await b.click("#endCallButton");
            await a.locator("#callModal").waitFor({state:"hidden"});
            console.log("bidirectional RTP, mute/unmute, duration, end OK");
            if (process.env.DMS_ICE_PROBE==="1") console.log("ICE types",await a.evaluate(()=>window.iceProbe));
            const history=await a.evaluate(async()=>{
                const messages=await apiRequest({url:API_URL+"/api/conversations/1/messages/"});
                return messages.filter(m=>m.message_type==="call").map(m=>m.call_duration);
            });
            assert.ok(history.length===2 && history[0]===0 && history[1]>0);
            console.log("exactly one rejected and one answered call record OK");
            await a.context().setOffline(true);
            await a.evaluate(()=>window.qaChat.close());
            await a.waitForFunction(()=>window.qaChat.readyState !== WebSocket.OPEN);
            const queued = ["Offline-1", "Offline-2"];
            for (const msg of queued) {
                await a.fill("#messageInput",msg);
                await a.click("#sendButton");
                await a.locator(".optimistic-message").filter({hasText:msg}).first().waitFor();
                assert.equal(await row(b,msg).count(),0);
            }
            await a.context().setOffline(false);
            for (const msg of queued) await row(b,msg).waitFor({timeout:20000});
            await b.reload();
            await row(b,queued[1]).waitFor();
            const arrived = await b.locator(".message-row p").filter({hasText:"Offline-"}).allTextContents();
            assert.deepEqual(arrived,queued);
            console.log("offline -> reconnect order, no duplicates on reload OK");
            const auth = await a.evaluate(async () => {
                const base = API_URL + "/api/notification-preferences/";
                let refused = false;
                try { apiRequest({url:"https://invalid.example/"}); } catch { refused = true; }
                const [first,second] = await Promise.all([refreshSession(),refreshSession()]);
                const prefs = await apiRequest({url:base,type:"GET"});
                return [refused, Boolean(first) && first===second, typeof prefs.messages_enabled];
            });
            assert.deepEqual(auth,[true,true,"boolean"]);
            await a.evaluate(()=>{ logoutUser(); });
            await a.waitForURL("**/index.html");
            assert.equal(await a.evaluate(()=>["accessToken","refreshToken","currentUser"].some(k=>localStorage.getItem(k)!==null)),false);
            console.log("API origin guard, simultaneous refresh, logout OK");
        }
        assert.deepEqual(issues,[]);
    } finally { await browser.close(); }
}
main().catch(e=>{console.error(e.message.slice(0,650),e.stack.split("\n").filter(l=>l.includes("browser.cjs")).slice(-3));process.exitCode=1});
