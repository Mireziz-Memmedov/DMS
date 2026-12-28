// Run via qa_browser.py --delivery. Live writes require an explicit, verified QA pair.
const {chromium} = require("../.qa/node_modules/playwright");
const assert = require("node:assert/strict");
const live = process.argv.includes("--live-pair");
const redisDown = !live && process.argv.includes("--redis-down");
const base = live ? "https://mireziz-memmedov.github.io/DMS" : "http://127.0.0.1:18764";
const api = live ? "https://dms-be-fr6n.onrender.com" : "http://127.0.0.1:18765";
const prefix = "DMS-QA-" + Date.now().toString(36) + "-";
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
const stats = values=>{
    const v=values.sort((a,b)=>a-b);
    return {n:v.length,median:v[Math.ceil(v.length*.5)-1],p95:v[Math.ceil(v.length*.95)-1],max:v.at(-1)};
};
async function verify(tag, names, password) {
    assert.ok(live && /^DMS-QA-[a-z0-9]+-$/.test(tag));
    async function request(path, headers, body) {
        const r = await fetch(api+"/api/"+path, {
            method:body?"POST":"GET", headers, body, redirect:"error", signal:AbortSignal.timeout(90000)
        });
        console.log("verify HTTP",r.status);
        if (!r.ok) throw Error("request failed");
        return r.json();
    }
    const auth = await request("login/",{"Content-Type":"application/json"},
        JSON.stringify({username:names[0],password}));
    const headers = {Authorization:"Bearer "+auth.access};
    const rooms = (await request("conversations/",headers)).filter(r=>
        r.participants.length===2 && names.every(n=>r.participants.some(u=>u.username===n)));
    assert.equal(rooms.length,1);
    const matches=[];
    let before="";
    for(let i=0;i<10;i++) {
        const page=await request("conversations/"+rooms[0].id+"/messages/"+before, headers);
        for(const m of page) if(m.sender.username===names[0] && m.content.startsWith(tag)
            && /^\d{3}$/.test(m.content.slice(tag.length))) matches.push(m);
        if(page.length<20 || matches.length>=100) break;
        before="?before="+Math.min(...page.map(m=>m.id));
    }
    console.log("server history", {rows:matches.length, unique:new Set(matches.map(m=>m.content)).size,
        delivered:matches.filter(m=>m.delivered_at).length, read:matches.filter(m=>m.read_at).length,
        numbers:matches.map(m=>Number(m.content.slice(tag.length))).sort((a,b)=>a-b)});
}
async function main() {
    const names = live ? process.argv.slice(-2) : ["Leyla","Murad"];
    assert.ok(names[0]!==names[1] && names.every(n=>/^[\w.]+$/.test(n)));
    const password = process.env.DMS_QA_PASSWORD;
    assert.ok(password);
    if(process.argv.includes("--verify")) return verify(process.argv[process.argv.indexOf("--verify")+1],names,password);
    const browser = await chromium.launch({channel:"chrome",args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]});
    const failures = [];
    try {
        const users = await Promise.all(names.map(async username=>{
            const context = await browser.newContext({serviceWorkers:"block"});
            await context.route("**/*",route=>{
                const url = new URL(route.request().url());
                if (url.origin!==new URL(base).origin && url.origin!==api) return route.abort();
                return route.continue();
            });
            await context.addInitScript(tag=>{
                const Native = WebSocket;
                const qa = window.qa = {sent:{},seen:{},acks:{},events:[],sockets:{}};
                window.WebSocket = class extends Native {
                    constructor(...args) {
                        super(...args);
                        const kind = this.url.includes("/ws/chat/")?"chat":"call";
                        qa.sockets[kind]=this;
                        const start=Date.now();
                        this.addEventListener("open",()=>qa.events.push([kind,"open",Date.now()-start]));
                        this.addEventListener("close",e=>qa.events.push([kind,"close",e.code]));
                        this.addEventListener("message",e=>{
                            const data=JSON.parse(e.data);
                            if (qa.drop && (data.type==="inbox" || data.event==="message_ack")) {
                                e.stopImmediatePropagation();
                                return;
                            }
                            const msg=data.message;
                            if(msg?.content?.startsWith(tag)) qa.acks[msg.content] ??= Date.now();
                        });
                    }
                    send(body) {
                        const s=JSON.parse(body);
                        if(qa.reject && s.message) s.reply_to=999999;
                        if(s.message?.startsWith(tag)) qa.sent[s.message] ??= Date.now();
                        super.send(JSON.stringify(s));
                    }
                };
                const RTC=window.RTCPeerConnection;
                window.RTCPeerConnection=class extends RTC {
                    constructor(){super({iceServers:[]});qa.peer=this;}
                };
                document.addEventListener("DOMContentLoaded",()=>{
                    const box=document.querySelector("#messagesArea");
                    if(!box) return;
                    new MutationObserver(changes=>{
                        for (const change of changes) for(const node of change.addedNodes){
                            if(!node.matches?.(".received"))continue;
                            const txt=node.querySelector("p")?.textContent;
                            if(txt?.startsWith(tag)) qa.seen[txt] ??= Date.now();
                        }
                    }).observe(box,{childList:true});
                });
            },prefix);
            const p=await context.newPage();
            if (!live) {
                p.on("requestfailed",r=>console.log("asset failure",new URL(r.url()).pathname,r.failure()?.errorText));
                p.on("pageerror",e=>console.log(e.message.slice(0,100)));
                p.on("response",r=>{if(r.status()>=400)console.log("status",r.status(),new URL(r.url()).pathname)});
            }
            p.setDefaultTimeout(live?90000:20000);
            p.on("pageerror",e=>{failures.push(e.name);console.log("pageerror",e.name)});
            p.on("websocket",socket=>socket.on("socketerror",()=>console.log("socket error",new URL(socket.url()).pathname.split("/")[2])));
            p.on("response",r=>{if(r.url().startsWith(api+"/api/")&&r.request().method()==="GET")console.log("API",new URL(r.url()).pathname.split("/")[2],r.status(),Math.round(r.request().timing().responseStart))});
            p.on("response",r=>{if(r.status()>=500) console.log("HTTP",r.status(),new URL(r.url()).pathname.split("/")[2])});
            await p.goto(base+"/index.html");
            await p.waitForFunction(()=>typeof API_URL==="string",null,{timeout:5000});
            assert.equal(await p.evaluate(()=>API_URL),api);
            await p.fill("#username",username);
            await p.fill("#password",password);
            const start=Date.now();
            const auth=p.waitForResponse(r=>r.url()===api+"/api/login/"&&r.request().method()==="POST");
            await p.click("#loginButton");
            const reply=await auth;
            console.log("login HTTP",reply.status(),"ms",Date.now()-start);
            assert.equal(reply.status(),200);
            await p.waitForURL("**/chats.html");
            const uid=await p.evaluate(()=>JSON.parse(authStore.getItem("currentUser")).id);
            return {p,uid};
        }));
        const [a,b]=users.map(u=>u.p);
        assert.notEqual(users[0].uid,users[1].uid);
        const cid=live ? await a.evaluate(async ids=>{
            const c=await apiRequest({url:API_URL+"/api/conversations/create/",type:"POST",
                contentType:"application/json",data:JSON.stringify({participants:[ids[1]]})});
            if(c.participants.length!==2 || !ids.every(id=>c.participants.some(u=>u.id===id))) throw Error("wrong participants");
            return c.id;
        },users.map(u=>u.uid)):1;
        assert.ok(Number.isSafeInteger(cid));
        const open = async p=>{
            const t=Date.now();
            await p.goto(base+"/chat.html?conversation="+cid);
            try {
                await p.waitForFunction(down=>(down || window.qa?.sockets.chat?.readyState===1 && qa.sockets.call?.readyState===1) && document.querySelector("#chatUserName").textContent.trim(),redisDown,{timeout:35000});
            } catch(e) {
                console.log("open failure",await p.evaluate(()=>[location.pathname,window.qa?.events?.slice(-12),!!document.querySelector("#chatUserName")?.textContent.trim()]));
                throw e;
            }
            console.log("chat ready ms",Date.now()-t,await p.evaluate(()=>qa.events));
        };
        if(live) {
            // Separate the two page transitions from the simultaneous-connection test.
            await a.waitForFunction(()=>qa.sockets.call?.readyState===1);
            await b.waitForFunction(()=>qa.sockets.call?.readyState===1);
            await open(a);
            await open(b);
        } else await Promise.all([open(a),open(b)]);
        const send=(p,labels,ms=0)=>p.evaluate(async ({labels,ms})=>{
            for (const s of labels) {
                document.querySelector("#messageInput").value=s;
                document.querySelector("#sendButton").click();
                if(ms) await new Promise(r=>setTimeout(r,ms));
            }
        },{labels,ms});
        const has=(p,label,timeout=20000)=>p.waitForFunction(label=>!!qa.seen[label],label,{timeout});
        const status = (p,label,level,timeout=20000)=>p.locator('.sent[data-status="'+level+'"]')
            .filter({hasText:label}).waitFor({timeout});
        if(redisDown) {
            const sent=Date.now();
            await send(a,[prefix+"http1",prefix+"http2"]);
            await has(b,prefix+"http2",30000);
            console.log("no Redis: HTTP -> peer ms",Date.now()-sent);
            await status(a,prefix+"http2","read",30000);
            for(const p of [a,b]) {
                const events=await p.evaluate(()=>qa.events);
                assert.ok(events.some(e=>e[1]==="close") && !events.some(e=>e[1]==="open"));
                assert.deepEqual(await p.locator(".message-row p").allTextContents(),[prefix+"http1",prefix+"http2"]);
            }
            console.log("no Redis: ordered, no duplicates, read receipt recovered OK");
            assert.deepEqual(failures,[]);
            return;
        }
        if(!process.argv.includes("--recovery")) {
        const labels=Array.from({length:100},(_,i)=>prefix+String(i+1).padStart(3,"0"));
        console.log("batch",prefix);
        const started=Date.now();
        await send(a,labels,120);
        for(let n=0;n<(live?120:45);n++) {
            const got=await b.evaluate(()=>Object.keys(qa.seen).length);
            if(n%6===0||got===100) console.log("received",got,"elapsed ms",Date.now()-started);
            if(got>=100)break;
            await delay(live?5000:1000);
        }
        const [sender,recipient]=await Promise.all([a,b].map(p=>p.evaluate(tag=>({
            sent:qa.sent,acks:qa.acks,seen:qa.seen,events:qa.events,
            rows:[...document.querySelectorAll(".message-row:not(.optimistic-message) p")].map(r=>r.textContent).filter(t=>t.startsWith(tag)),
            pending:document.querySelectorAll(".optimistic-message").length,
        }),prefix)));
        const timing=(map)=>stats(labels.filter(k=>sender.sent[k]&&map[k]).map(k=>map[k]-sender.sent[k]));
        console.log("batch ms",JSON.stringify({ack:timing(sender.acks),visible:timing(recipient.seen),
            count:recipient.rows.length,missing:labels.filter(k=>!recipient.rows.includes(k)).length,
            duplicate:recipient.rows.length-new Set(recipient.rows).size,order:labels.every((k,i)=>recipient.rows[i]===k),
            pending:sender.pending,sockets:[sender.events,recipient.events]}));
        assert.deepEqual(recipient.rows,labels);
        assert.deepEqual(sender.rows,labels);
        }
        await Promise.all([send(a,[prefix+"A"]),send(b,[prefix+"B"])]);
        await Promise.all([has(a,prefix+"B",60000),has(b,prefix+"A",60000)]);
        console.log("simultaneous OK");
        const opens=await b.evaluate(()=>qa.events.filter(e=>e[0]==="chat"&&e[1]==="open").length);
        const t=Date.now();
        await b.evaluate(()=>qa.sockets.chat.close(4000));
        await b.waitForFunction(n=>qa.events.filter(e=>e[0]==="chat"&&e[1]==="open").length>n,opens);
        console.log("reconnect ms",Date.now()-t,await b.evaluate(()=>qa.events));
        await a.context().setOffline(true);
        await a.evaluate(()=>qa.sockets.chat.close(4001));
        await send(a,[prefix+"off1",prefix+"off2"],35);
        console.log("offline pending/checks",await a.evaluate(()=>[document.querySelectorAll(".optimistic-message").length,document.querySelectorAll(".optimistic-message .fa-check").length]));
        if(!live) assert.equal(await a.locator('.optimistic-message[data-status="sending"] .fa-clock').count(),2);
        await a.context().setOffline(false);
        await has(b,prefix+"off2",60000);
        await b.reload();
        await b.waitForFunction(t=>document.querySelectorAll(".received p").length&&[...document.querySelectorAll(".received p")].filter(n=>n.textContent.startsWith(t)).length===2,prefix+"off");
        console.log("offline + reload OK");
        if(!live) {
            const fallback = a.waitForResponse(r=>/messages\/create\/$/.test(r.url()) && r.request().method()==="POST");
            await a.evaluate(()=>{qa.drop=true;});
            await send(a,[prefix+"lost-ack"]);
            await has(b,prefix+"lost-ack");
            assert.equal((await fallback).status(),200);
            await a.evaluate(()=>{qa.drop=false;qa.reject=true;});
            await send(a,[prefix+"rejected"]);
            await a.locator(".retry-send").waitFor();
            await a.evaluate(()=>{qa.reject=false;});
            await a.click(".retry-send");
            await has(b,prefix+"rejected");
            assert.equal(await b.locator(".received p").filter({hasText:prefix+"lost-ack"}).count(),1);
            console.log("lost ACK -> idempotent HTTP 200, explicit rejection + retry OK");
            const gap=Array.from({length:27},(_,i)=>prefix+"gap-"+i);
            await b.context().setOffline(true);
            await b.waitForFunction(()=>qa.sockets.chat.readyState!==1);
            await send(a,gap);
            await a.waitForFunction(()=>!document.querySelector(".optimistic-message"));
            await b.context().setOffline(false);
            await has(b,gap.at(-1));
            assert.deepEqual(await b.locator(".received p").filter({hasText:prefix+"gap-"}).allTextContents(),gap);
            console.log("offline recipient 27/27 ordered OK");
            await b.evaluate(()=>{
                Object.defineProperty(document,"hidden",{configurable:true,value:true});
                document.dispatchEvent(new Event("visibilitychange"));
            });
            await send(a,[prefix+"hidden"]);
            await status(a,prefix+"hidden","delivered");
            await b.evaluate(()=>{
                delete document.hidden;
                document.dispatchEvent(new Event("visibilitychange"));
            });
            await status(a,prefix+"hidden","read");
            console.log("simulated hidden -> delivered, visible -> read OK");
            const cdp=await b.context().newCDPSession(b);
            await cdp.send("Page.setWebLifecycleState",{state:"frozen"});
            try {
                await send(a,[prefix+"frozen"]);
                await status(a,prefix+"frozen","sent");
                await delay(1200);
            } finally {
                await cdp.send("Page.setWebLifecycleState",{state:"active"});
                await b.bringToFront();
                await cdp.detach();
            }
            await has(b,prefix+"frozen");
            await status(a,prefix+"frozen","read");
            console.log("Chrome frozen -> sent, resumed -> read OK");
            await a.waitForFunction(()=>qa.events.some(e=>e[0]==="chat" && e[2]===4401),null,{timeout:70000});
            await a.waitForFunction(()=>qa.sockets.chat.readyState===1 && qa.sockets.call.readyState===1);
            await send(a,[prefix+"renewed"]);
            await has(b,prefix+"renewed");
            console.log("actual JWT expiry and delivery after renew OK",await a.evaluate(()=>qa.events));
        }
        await b.waitForFunction(()=>qa.sockets.call?.readyState===1);
        await a.waitForFunction(()=>qa.sockets.call?.readyState===1);
        const dial=Date.now();
        await a.click("#audioCallButton");
        await b.click("#acceptCallButton",{timeout:30000});
        for(const p of [a,b])await p.waitForFunction(async()=>qa.peer && [...(await qa.peer.getStats()).values()].some(r=>r.type==="inbound-rtp"&&r.kind==="audio"&&r.bytesReceived>0));
        console.log("RTP ms",Date.now()-dial);
        await send(a,[prefix+"audio"]);
        await has(b,prefix+"audio",30000);
        await b.click("#endCallButton");
        await a.locator("#callModal").waitFor({state:"hidden"});
        console.log("message during call OK");
        if(live && process.argv.includes("--observe")) {
            const start=Date.now();
            for(let i=0;i<15;i++) {
                await delay(60000);
                const states=await Promise.all([a,b].map(p=>p.evaluate(()=>({
                    chat:qa.sockets.chat.readyState,call:qa.sockets.call.readyState,
                    closes:qa.events.filter(e=>e[1]==="close").map(e=>e[2]),
                    pending:document.querySelectorAll(".optimistic-message").length
                }))));
                console.log("observe",Math.round((Date.now()-start)/1000),JSON.stringify(states));
            }
            await send(b,[prefix+"after-idle"]);
            await has(a,prefix+"after-idle",30000);
            console.log("delivery after 15 minutes OK");
        }
        if (!live) {
            await a.context().setOffline(true);
            await send(a,[prefix+"leave1",prefix+"leave2"],40);
            const outboxCount=async expected=>{
                const db=await new Promise(ok=>{
                    const r=indexedDB.open("DMS_DB_"+JSON.parse(authStore.getItem("currentUser")).id);
                    r.onsuccess=()=>ok(r.result);
                });
                const n=await new Promise(ok=>{
                    const r=db.transaction("pendingMessages").objectStore("pendingMessages").count();
                    r.onsuccess=()=>ok(r.result);
                });
                db.close();
                return n===expected;
            };
            await a.waitForFunction(outboxCount,2);
            // Navigation while the network is unavailable. Only the next page can replay.
            await a.goto("about:blank");
            await a.context().setOffline(false);
            await a.goto(base+"/chats.html");
            await has(b,prefix+"leave2");
            assert.deepEqual(await b.locator(".received p").filter({hasText:prefix+"leave"}).allTextContents(),
                [prefix+"leave1",prefix+"leave2"]);
            await open(a);
            const resumed=Date.now();
            await a.waitForFunction(s=>[...document.querySelectorAll(".sent:not(.optimistic-message) p")]
                .some(p=>p.textContent===s),prefix+"leave2",{timeout:6000});
            await a.waitForFunction(outboxCount,0,{timeout:6000});
            console.log("return to room -> confirmed and outbox empty ms",Date.now()-resumed);
            assert.equal(await a.locator(".optimistic-message").count(),0);
            assert.equal(await a.locator(".sent p").filter({hasText:prefix+"leave"}).count(),2);
            assert.equal(await b.locator(".received p").filter({hasText:prefix+"leave"}).count(),2);
            console.log("navigation with durable outbox -> chats list recovery OK");
        }
        assert.deepEqual(failures,[]);
    } finally {await browser.close()}
}
main().catch(e=>{console.error("QA stopped",e.name,e.status||"",live?"":e.message.slice(0,180),e.stack?.split("\n").filter(l=>l.includes("delivery.cjs")).slice(-3));process.exitCode=1});
