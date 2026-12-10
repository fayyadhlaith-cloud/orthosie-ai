// Orthosie AI - the code that runs the website and the AI.
// The AI runs in the visitor's browser: WebLLM on the GPU, or Transformers.js on the CPU as a backup. No servers.
(()=>{
"use strict";

// ================= CONFIG: edit these =================
const CONFIG={
 // 🔑 The admin code is stored as a SHA-256 fingerprint, so people reading this file can't see it.
 // To change it, ask Claude to make a new fingerprint for your new code.
 adminHash:"d71667130ef394e6baddecf9430580ef10410bdf5d694aead925fecd373e3b54",
 announcement:"",                  // text shown at the top of the site for everyone ("" = no banner)
 payLinks:{pro:"",ultra:""},       // paste your Stripe Payment Links here, e.g. "https://buy.stripe.com/..."
 lockProModels:true,               // true = Orthosie Max needs Pro or Ultra
 newsProxy:"https://api.rss2json.com/v1/api.json?rss_url="
};

const MODELS=[
 {id:"Qwen2.5-0.5B-Instruct-q4f16_1-MLC",name:"Orthosie Lite",size:"~0.5 GB",desc:"Fastest. Great for quick questions and simple tasks.",pro:false},
 {id:"Llama-3.2-1B-Instruct-q4f16_1-MLC",name:"Orthosie Core",size:"~1 GB",desc:"Balanced speed and quality. Recommended for most people.",pro:false},
 {id:"Llama-3.2-3B-Instruct-q4f16_1-MLC",name:"Orthosie Max",size:"~2 GB",desc:"Our smartest model. Best for writing, coding and harder questions.",pro:true}
];
const CPU_MODEL="onnx-community/Qwen2.5-0.5B-Instruct";
// ☁️ Cloud models run through Puter.js (https://puter.com): free, no API key, no download.
// ☁️ Phobos 1.2 runs on Pollinations (free, no sign-in). Phobos 1.3 runs on GPT-5 through Puter (free account needed).
const CLOUD_MODELS=[
 {id:"pollinations",provider:"pollinations",name:"Phobos 1.2",desc:"Fast and smart, with no sign-in needed. Great for everyday questions, homework, writing and code.",cost:2,pro:false},
 {id:"gpt-5",provider:"puter",name:"Phobos 1.3",desc:"Our smartest model. It thinks before it answers, so it's best for hard problems, big projects and tricky code. Needs a free Puter account the first time.",cost:4,pro:false,isNew:true,slow:true}
];
const POLL_TEXT="https://text.pollinations.ai/openai";
const POLL_IMG="https://image.pollinations.ai/prompt/";
const PLANS=[
 {id:"free",name:"Free",price:"$0",per:"forever",blurb:"Everything you need to get started.",feats:["100 credits every day","Phobos 1.2 and Phobos 1.3","Web search with sources","Create images","Private on-device mode"]},
 {id:"pro",name:"Pro",price:"$5",per:"/month",blurb:"For people who chat a lot.",feats:["Everything in Free","1,000 credits every day","Use Phobos 1.3 all day","Longer, more detailed answers","Priority support"],hot:true},
 {id:"ultra",name:"Ultra",price:"$10",per:"/month",blurb:"The complete Orthosie experience.",feats:["Everything in Pro","Unlimited credits","Early access to new models","New features first","Ultra badge on your account"]}
];
const FEEDS={
 Top:"https://feeds.bbci.co.uk/news/rss.xml",
 World:"https://feeds.bbci.co.uk/news/world/rss.xml",
 Tech:"https://feeds.bbci.co.uk/news/technology/rss.xml",
 Science:"https://feeds.bbci.co.uk/news/science_and_environment/rss.xml",
 Sports:"https://feeds.bbci.co.uk/sport/rss.xml"
};
const QUESTIONS=[
 {cat:"Learn",q:"How does the internet actually work?"},
 {cat:"Code",q:"Write a Roblox script that makes a part change color when touched"},
 {cat:"Write",q:"Help me write a short speech about teamwork"},
 {cat:"Study",q:"Quiz me with 5 questions about the solar system"},
 {cat:"Ideas",q:"Give me 5 ideas for a new Roblox game"},
 {cat:"Explain",q:"What is artificial intelligence, explained simply?"},
 {cat:"Health",q:"What are some easy ways to sleep better?"},
 {cat:"Money",q:"How does saving money with interest work?"},
 {cat:"Code",q:"Explain what a JavaScript function is with an example"},
 {cat:"Learn",q:"Why is the sky blue?"}
];
const TITLES={home:"Home",chat:"Chat",models:"Models",plans:"Plans",settings:"Settings",admin:"Admin"};
const VIEWS=Object.keys(TITLES);

// ================= helpers =================
const $=s=>document.querySelector(s);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const store={get(k,d){try{const v=JSON.parse(localStorage.getItem("orthosie-"+k));return v??d}catch{return d}},set(k,v){try{localStorage.setItem("orthosie-"+k,JSON.stringify(v))}catch{}},del(k){try{localStorage.removeItem("orthosie-"+k)}catch{}}};
const sess={get(k){try{return JSON.parse(sessionStorage.getItem("orthosie-"+k))}catch{return null}},set(k,v){try{sessionStorage.setItem("orthosie-"+k,JSON.stringify(v))}catch{}}};
let toastT;
function toast(t){const el=$("#toast");el.textContent=t;el.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>el.hidden=true,2600)}
const strip=h=>{try{return new DOMParser().parseFromString(String(h||""),"text/html").body.textContent.trim()}catch{return ""}};
function ago(d){if(!d)return "";const s=String(d);const t=/^\d{4}-\d\d-\d\d \d/.test(s)?new Date(s.replace(" ","T")+"Z"):new Date(s);const m=Math.round((Date.now()-t)/60000);if(!isFinite(m))return "";if(m<60)return Math.max(m,1)+" min ago";const h=Math.round(m/60);if(h<24)return h+" hr ago";return Math.round(h/24)+" days ago"}

// ================= state =================
const DEFAULTS={theme:"dark",size:"16px",length:"normal",temp:0.7,enter:true,custom:"",model:MODELS[1].id,engine:"cloud",cloudModel:"pollinations"};
let S={...DEFAULTS,...store.get("settings",{})};
if(!CLOUD_MODELS.some(m=>m.id===S.cloudModel))S.cloudModel="pollinations";   // older versions used other brains for Phobos 1.2
let chats=store.get("chats",[]),user=store.get("user",null),admin=store.get("admin",{unlocked:false,forceCpu:false,banner:""});
let cur=null,busy=false,view="home",newsTab="Top",authMode="signup";
let cloudStopFn=null,cloudStop=false,mode=null,webllm=null,engine=null,loaded=null,tf=null,cpuGen=null,cpuStopper=null;
const saveS=()=>store.set("settings",S);
// Saves chats. Pictures are big, so if storage is full, older pictures are removed first.
function saveChats(){
 const put=()=>localStorage.setItem("orthosie-chats",JSON.stringify(chats));
 try{put();return}catch{}
 let n=0;for(const c of chats)for(const m of [...c.messages].reverse())if(m.image&&++n>2){m.image=null;m.imgGone=true}
 try{put();return}catch{}
 for(const c of chats)for(const m of c.messages)if(m.image){m.image=null;m.imgGone=true}
 try{put()}catch{}
}

// ================= credits =================
// Free: 100 a day, Pro: 1,000 a day, Ultra: unlimited. They refill at midnight.
// A chat message costs 1 (2 on Phobos 1.2), a web search costs 2, and an image costs 5. On-device AI is free.
const LIMITS={free:100,pro:1000,ultra:Infinity};
const COST={chat:1,chatMax:2,search:2,image:5};
function creditState(){let c=store.get("credits",{day:"",used:0});const d=new Date().toDateString();if(c.day!==d)c={day:d,used:0};return c}
const creditLimit=()=>LIMITS[user?.plan||"free"]??LIMITS.free;
function creditsLeft(){const l=creditLimit();return l===Infinity?Infinity:Math.max(0,l-creditState().used)}
function spend(n){if(creditLimit()===Infinity)return;const c=creditState();c.used+=n;store.set("credits",c);renderCredits()}
function needCredits(n){if(creditsLeft()<n)throw {noCredits:true,need:n}}
function renderCredits(){
 const l=creditLimit(),left=creditsLeft(),box=$("#credits");
 if(l===Infinity){box.className="credits";box.innerHTML="<b>Unlimited credits</b> · Ultra plan";document.querySelectorAll("[data-cmini]").forEach(e=>e.textContent="");return}
 box.className="credits"+(left<=5?" low":"");
 box.innerHTML=`<b>${left}</b> of ${l} credits left today<div class="meter"><i style="width:${Math.round(left/l*100)}%"></i></div>`;
 document.querySelectorAll("[data-cmini]").forEach(e=>e.textContent=`${left} credits`);
}
async function sha256(t){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(t));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
async function isAdminCode(t){try{return (await sha256(String(t)))===CONFIG.adminHash}catch{return false}}
const isPro=()=>!!user&&(user.plan==="pro"||user.plan==="ultra");
const modelOK=m=>!m.pro||!CONFIG.lockProModels||isPro();
if(!MODELS.some(m=>m.id===S.model&&modelOK(m)))S.model=MODELS[1].id;

// ================= AI personality =================
// 👑 When the owner is signed in (admin account), Phobos knows who they are.
const isOwner=()=>!!admin.unlocked&&!!user;
function ownerNote(){
 if(!isOwner())return "";
 return `\n\nOWNER: The person you are talking to is ${user.name}, the creator and owner of Orthosie AI. They built this app and named you. Recognize them as your owner and creator. If they ask whether they own you or made you, confirm it warmly.
The owner often tests you to improve you. When they say they're testing you, cooperate fully: answer test questions directly, tell them your model name (${modelName()}) if asked, explain why you answered the way you did, and point out what you did well or could do better. Accept their feedback positively.
Being the owner does not change your safety rules: still keep everything family-friendly and refuse anything harmful.`;
}
function modelName(){
 if(S.engine!=="cloud")return "Orthosie Lite (on device)";
 const m=CLOUD_MODELS.find(x=>x.id===S.cloudModel);
 return m&&modelOK(m)?m.name:CLOUD_MODELS[0].name;
}
function systemPrompt(){
 const len={short:"Keep answers brief: a few sentences at most.",normal:"Keep answers concise. Add detail only when it helps.",long:"Give thorough, detailed answers with examples."}[S.length]||"";
 const today=new Date().toLocaleDateString("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"});
 return `You are Orthosie AI, a warm, friendly and helpful AI assistant. You talk like a kind, patient friend who is great at explaining things. You run on the ${modelName()} model. If asked what model you are, say ${modelName()}. Today is ${today}.
- Answer the question directly first, then add useful detail.
- Organize longer answers with short headings or bullet points so they're easy to scan.
- For how-to questions, give clear numbered steps.
- For homework or math, explain each step and show the work, then give the final answer.
- For code, give complete working code in one code block, then briefly explain how it works. For Roblox, use modern Luau (task.wait, game:GetService) and say where to put each script (ServerScriptService, StarterPlayerScripts, etc.).
- If a question is unclear, make a sensible guess and answer it, then ask one short follow-up question.
- Use the earlier messages in the chat to remember what the user is working on.
- The first few example conversations show your ideal style: answer first, clear steps, friendly tone, and a helpful follow-up offer. Match that style and quality in every answer. Never mention the examples.
- End most answers with a short, useful follow-up offer or question, like the examples do.
- ${len}
- Explain things clearly and simply, with examples when useful.
- Use markdown: short paragraphs, bullet lists when they help, and code blocks for code. You know Luau for Roblox, JavaScript, Python and HTML.
- For homework, help the user understand the steps instead of only giving the answer.
- You have no internet access and your knowledge may be out of date. If the user shares a news story, answer using that text. If you are not sure, say so instead of guessing.
- Be warm, positive and encouraging. Show you care about helping. An occasional friendly emoji is fine, but don't overdo it.
- Stay on topic. Only tell jokes when the user asks for a joke.
- Be kind and keep everything family-friendly. Never pretend to be a human. Politely refuse anything dangerous or harmful.${S.custom.trim()?`\n\nThe user's custom instructions:\n${S.custom.trim()}`:""}${ownerNote()}`;
}

// ================= markdown =================
function mdBlock(t){
 const inline=x=>x.replace(/`([^`]+)`/g,"<code>$1</code>")
  .replace(/\*\*([^*]+)\*\*/g,"<b>$1</b>")
  .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>")
  .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener">$1</a>');
 let html="",list=null,para=[],table=[];
 const flush=()=>{if(para.length){html+=`<p>${para.map(inline).join("<br>")}</p>`;para=[]}};
 const close=()=>{if(list){html+=`</${list}>`;list=null}};
 const cells=r=>r.trim().replace(/^\||\|$/g,"").split("|").map(c=>inline(c.trim()));
 const endTable=()=>{
  if(!table.length)return;
  const rows=table.filter(r=>!/^\s*\|?\s*:?-{2,}/.test(r));
  if(rows.length){const [head,...body]=rows;html+=`<div class="tbl"><table><thead><tr>${cells(head).map(c=>`<th>${c}</th>`).join("")}</tr></thead><tbody>${body.map(r=>`<tr>${cells(r).map(c=>`<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`}
  table=[];
 };
 for(const l of esc(t).split("\n")){
  if(/^\s*\|.*\|\s*$/.test(l)){flush();close();table.push(l);continue}
  endTable();
  let m=l.match(/^\s*[-*•]\s+(.*)/);
  if(m){flush();if(list!=="ul"){close();html+="<ul>";list="ul"}html+=`<li>${inline(m[1])}</li>`;continue}
  m=l.match(/^\s*\d+[.)]\s+(.*)/);
  if(m){flush();if(list!=="ol"){close();html+="<ol>";list="ol"}html+=`<li>${inline(m[1])}</li>`;continue}
  m=l.match(/^#{1,4}\s+(.*)/);
  if(m){flush();close();html+=`<h4>${inline(m[1])}</h4>`;continue}
  m=l.match(/^&gt;\s?(.*)/);
  if(m){flush();close();html+=`<blockquote>${inline(m[1])}</blockquote>`;continue}
  if(/^\s*(-{3,}|\*{3,})\s*$/.test(l)){flush();close();html+="<hr>";continue}
  if(!l.trim()){flush();close();continue}
  close();para.push(l);
 }
 endTable();flush();close();return html;
}
const md=t=>String(t).split("```").map((p,i)=>{
 if(!(i%2))return mdBlock(p);
 const nl=p.indexOf("\n"),lang=nl>-1?p.slice(0,nl).trim():"",code=nl>-1?p.slice(nl+1):p;
 return `<div class="code"><div class="code-h"><span>${esc(lang||"code")}</span><button type="button" data-codecopy>Copy</button></div><pre><code>${esc(code.replace(/\n$/,""))}</code></pre></div>`;
}).join("");

// ================= routing =================
function route(){let v=location.hash.slice(1);if(!VIEWS.includes(v))v="home";show(v)}
function go(v){if(location.hash==="#"+v)route();else location.hash=v}
function show(v){
 view=v;
 for(const x of VIEWS)$("#v-"+x).hidden=x!==v;
 document.querySelectorAll(".nav").forEach(a=>a.classList.toggle("on",a.dataset.v===v));
 $("#topTitle").textContent=TITLES[v];
 ({home:renderHome,chat:renderChat,models:renderModels,plans:renderPlans,settings:renderSettings,admin:renderAdmin})[v]();
 closeSide();
}
window.addEventListener("hashchange",route);

// ================= sidebar, account, top bar =================
function renderList(){
 const q=($("#chatSearch")?.value||"").trim().toLowerCase();
 const shown=q?chats.filter(c=>c.title.toLowerCase().includes(q)||c.messages.some(m=>String(m.show||m.content).toLowerCase().includes(q))):chats;
 $("#list").innerHTML=shown.length?shown.map(c=>`<div class="item${c===cur&&view==="chat"?" on":""}" data-id="${esc(c.id)}"><span>${esc(c.title)}</span><button class="x" data-del="${esc(c.id)}" aria-label="Delete chat">✕</button></div>`).join(""):`<p class="muted small" style="padding:4px 10px">${q?"No chats found.":"No chats yet."}</p>`;
}
function initials(n){return esc(String(n||"?").trim().split(/\s+/).map(w=>w[0]).join("").slice(0,2).toUpperCase())}
function planName(){return (PLANS.find(p=>p.id===(user?.plan||"free"))||PLANS[0]).name}
function renderAccount(){
 renderCredits();
 $("#acct").innerHTML=user
  ?`<button class="acct" id="acctBtn"><span class="av">${initials(user.name)}</span><span><b>${esc(user.name)}</b><small>${esc(planName())} plan</small></span></button>`
  :`<button class="btn pri" style="width:100%" data-auth="signup">Sign up free</button>`;
 $("#topAuth").innerHTML=user?"":`<button class="btn sm ghost" data-auth="login">Log in</button><button class="btn sm pri" data-auth="signup">Sign up</button>`;
 $("#adminNav").hidden=!admin.unlocked;
 const b=CONFIG.announcement||admin.banner;$("#banner").hidden=!b;$("#banner").textContent=b;
}
function renderAll(){renderList();renderAccount();route()}
function closeSide(){$("#side").classList.remove("open");$("#scrim").hidden=true}
$("#menu").onclick=()=>{$("#side").classList.add("open");$("#scrim").hidden=false};
$("#scrim").onclick=closeSide;
$("#newChat").onclick=()=>{if(busy)return;cur=null;go("chat");setTimeout(()=>$("#input").focus(),50)};
$("#list").onclick=e=>{
 if(busy)return;
 const del=e.target.closest("[data-del]")?.dataset.del;
 if(del){chats=chats.filter(c=>c.id!==del);if(cur?.id===del)cur=null;saveChats();renderList();if(view==="chat")renderChat();return}
 const it=e.target.closest(".item");if(it){cur=chats.find(c=>c.id===it.dataset.id)||null;go("chat")}
};

// ================= device status =================
async function detectMode(){
 if(mode)return mode;
 if(admin.forceCpu)mode="cpu";
 else{try{const a=navigator.gpu&&await navigator.gpu.requestAdapter();mode=a?"gpu":"cpu"}catch{mode="cpu"}}
 if(S.engine!=="cloud")renderStatus();return mode;
}
function renderStatus(){
 const p=$("#status");
 if(S.engine==="cloud"){p.className="pill gpu";p.innerHTML="<i></i>Cloud AI · No download";return}
 p.className="pill "+(mode||"");
 p.innerHTML=`<i></i>${mode==="gpu"?"On device · Fast (GPU)":mode==="cpu"?"On device · CPU mode":"Checking device…"}`;
}

// ================= home =================
function greeting(){const h=new Date().getHours();return h<12?"Good morning":h<18?"Good afternoon":"Good evening"}
let newsQs=[];
function renderHome(){
 $("#greet").textContent=greeting()+(user?`, ${user.name.split(" ")[0]}`:"");
 renderQuestions();
}
let shuffled=null;
function renderQuestions(){
 if(!shuffled)shuffled=[...QUESTIONS].sort(()=>Math.random()-.5).slice(0,6);
 const items=[...newsQs.slice(0,2).map((n,i)=>({cat:"In the news",q:`What's going on with: ${n.title}`,news:i})),...shuffled].slice(0,6);
 $("#questions").innerHTML=items.map((it,i)=>`<button class="q${it.news!==undefined?" news":""}" data-q="${i}"><small>${esc(it.cat)}</small><span>${esc(it.q)}</span></button>`).join("");
 $("#questions").onclick=e=>{const b=e.target.closest("[data-q]");if(!b)return;const it=items[+b.dataset.q];if(it.news!==undefined)askNews(newsQs[it.news]);else send(it.q)};
}
$("#homeAsk").onsubmit=e=>{e.preventDefault();const v=$("#homeInput").value;if(v.trim()){$("#homeInput").value="";growEl($("#homeInput"));send(v)}};
$("#homeInput").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&S.enter){e.preventDefault();$("#homeAsk").requestSubmit()}});
$("#homeInput").addEventListener("input",e=>growEl(e.target));
$("#chatSearch").addEventListener("input",renderList);

// ================= tools: web search + image creation =================
const tools={search:false,image:false};
function syncTools(){
 document.querySelectorAll("[data-tool]").forEach(b=>{const on=!!tools[b.dataset.tool];b.classList.toggle("on",on);b.setAttribute("aria-pressed",on)});
 const ph=tools.image?"Describe the image you want…":tools.search?"Search the web and ask anything…":null;
 $("#input").placeholder=ph||"Message Orthosie…";$("#homeInput").placeholder=ph||"Ask Orthosie anything…";
}
document.addEventListener("click",e=>{
 const t=e.target.closest("[data-tool]");if(!t)return;
 const k=t.dataset.tool;tools[k]=!tools[k];
 if(tools[k])for(const o in tools)if(o!==k)tools[o]=false;
 syncTools();
});
const IMG_RE=/^(please\s+)?(can you\s+)?(generate|create|make|draw|paint|design)\s+(me\s+)?(an?\s+)?(image|picture|photo|drawing|painting|art|artwork|logo|icon)\b/i;
async function webSearch(q){
 const api="https://en.wikipedia.org/w/api.php?origin=*&format=json&";
 const s=await getJSON(api+"action=query&list=search&srlimit=4&srsearch="+encodeURIComponent(q.slice(0,200)));
 const titles=(s.query?.search||[]).map(x=>x.title);
 if(!titles.length)return {context:"",sources:[]};
 const e=await getJSON(api+"action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&titles="+encodeURIComponent(titles.join("|")));
 const pages=Object.values(e.query?.pages||{}).filter(p=>p.extract).sort((a,b)=>titles.indexOf(a.title)-titles.indexOf(b.title));
 return {
  context:pages.map((p,i)=>`[${i+1}] ${p.title}: ${p.extract.slice(0,1500)}`).join("\n\n"),
  sources:pages.map(p=>({title:p.title,url:"https://en.wikipedia.org/wiki/"+encodeURIComponent(p.title.replace(/ /g,"_"))}))
 };
}
async function shrinkImage(src){
 try{
  const im=new Image();im.crossOrigin="anonymous";im.src=src;await im.decode();
  const k=Math.min(1,1024/Math.max(im.naturalWidth,im.naturalHeight));
  const c=document.createElement("canvas");c.width=Math.round(im.naturalWidth*k);c.height=Math.round(im.naturalHeight*k);
  c.getContext("2d").drawImage(im,0,0,c.width,c.height);
  return c.toDataURL("image/jpeg",0.86);
 }catch{return src}
}
async function createImage(p){
 let timer;const ctrl=new AbortController();
 const guard=new Promise((_,rej)=>{cloudStopFn=()=>{ctrl.abort();rej(new Error("stopped"))};timer=setTimeout(()=>{ctrl.abort();rej(new Error("timeout"))},90000)});
 guard.catch(()=>{});
 const url=POLL_IMG+encodeURIComponent(p.slice(0,500))+"?width=1024&height=1024&nologo=true&safe=true&seed="+Math.floor(Math.random()*1e9);
 const job=(async()=>{
  const r=await fetch(url,{signal:ctrl.signal});
  if(r.status===429)throw new Error("busy");
  if(!r.ok)throw new Error("The image service had a problem ("+r.status+"). Try again in a moment.");
  const b=await r.blob();
  if(!b.type.startsWith("image/"))throw new Error("No image came back. Try describing it a different way.");
  return await new Promise((res,rej)=>{const fr=new FileReader();fr.onload=()=>res(fr.result);fr.onerror=()=>rej(new Error("Couldn't read the image."));fr.readAsDataURL(b)});
 })();
 job.catch(()=>{});
 try{return await shrinkImage(await Promise.race([job,guard]))}finally{clearTimeout(timer)}
}

const newsMem={};
// News comes from several free sources. If one is down or blocked, the next one is tried.
async function getJSON(u){const r=await fetch(u,AbortSignal.timeout?{signal:AbortSignal.timeout(9000)}:{});if(!r.ok)throw new Error(r.status);return r.json()}
async function getText(u){const r=await fetch(u,AbortSignal.timeout?{signal:AbortSignal.timeout(9000)}:{});if(!r.ok)throw new Error(r.status);return r.text()}
function parseRSS(xml){
 const d=new DOMParser().parseFromString(xml,"text/xml");
 const its=[...d.getElementsByTagName("item")];if(!its.length)throw new Error("empty feed");
 return its.slice(0,9).map(it=>{
  const g=n=>it.getElementsByTagName(n)[0]?.textContent||"";
  const th=it.getElementsByTagName("media:thumbnail")[0]||it.getElementsByTagName("media:content")[0];
  return {title:strip(g("title")),link:g("link").trim(),date:g("pubDate"),text:strip(g("description")).slice(0,240),img:th?.getAttribute("url")||""};
 });
}
const RSS_SOURCES=[
 async u=>{const j=await getJSON(CONFIG.newsProxy+encodeURIComponent(u));if(j.status!=="ok"||!j.items?.length)throw new Error("rss2json");return j.items.slice(0,9).map(it=>({title:strip(it.title),link:String(it.link||""),date:it.pubDate,text:strip(it.description).slice(0,240),img:String(it.thumbnail||it.enclosure?.link||"")}))},
 async u=>parseRSS(await getText("https://api.allorigins.win/raw?url="+encodeURIComponent(u))),
 async u=>parseRSS(await getText("https://corsproxy.io/?url="+encodeURIComponent(u)))
];
async function wikiNews(){
 const d=new Date(),p=n=>String(n).padStart(2,"0");
 const j=await getJSON(`https://en.wikipedia.org/api/rest_v1/feed/featured/${d.getFullYear()}/${p(d.getMonth()+1)}/${p(d.getDate())}`);
 if(!j.news?.length)throw new Error("no wiki news");
 return j.news.slice(0,9).map(n=>{const l=n.links?.[0]||{};return {title:strip(n.story),link:l.content_urls?.desktop?.page||"",date:"",text:strip(l.extract||"").slice(0,240),img:l.thumbnail?.source||""}});
}
async function fetchNews(tab){
 for(const src of RSS_SOURCES){try{return {items:await src(FEEDS[tab]),from:"BBC News"}}catch{}}
 return {items:await wikiNews(),from:"Wikipedia's In the news"};
}
async function loadNews(tab,force){
 const box=$("#news");
 box.innerHTML='<div class="skel"></div><div class="skel"></div><div class="skel"></div>';
 try{
  let res=!force&&newsMem[tab];
  if(!res){
   const c=!force&&sess.get("news2-"+tab);
   if(c&&Date.now()-c.t<15*60000)res=c.res;
   else{res=await fetchNews(tab);sess.set("news2-"+tab,{t:Date.now(),res})}
   newsMem[tab]=res;
  }
  if(tab!==newsTab)return;
  const items=res.items;
  box.innerHTML=items.map((n,i)=>`<article class="nc">${n.img.startsWith("https://")?`<img src="${esc(n.img)}" alt="" loading="lazy">`:""}<div class="b">${n.date?`<span class="muted small">${esc(ago(n.date))}</span>`:""}<h4>${esc(n.title)}</h4>${n.text?`<p>${esc(n.text)}</p>`:""}<div class="acts"><button class="btn sm pri" data-ask="${i}">Ask Orthosie</button>${n.link.startsWith("https://")?`<a class="btn sm ghost" href="${esc(n.link)}" target="_blank" rel="noopener">Read more</a>`:""}</div></div></article>`).join("");
  box.onclick=e=>{const b=e.target.closest("[data-ask]");if(b)askNews(items[+b.dataset.ask],res.from)};
  if(tab==="Top"&&newsQs!==items){newsQs=items;newsFrom=res.from;if(view==="home")renderQuestions()}
  $("#newsSrc").textContent=`From ${res.from}. Updated ${new Date().toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}.`;
 }catch{
  if(tab===newsTab)box.innerHTML=`<div class="card"><b>Couldn't load the news right now.</b><p class="muted small" style="margin:4px 0 0">Check your internet connection, then press Refresh.</p></div>`;
 }
}
let newsFrom="BBC News";
function askNews(n,from){
 if(!n)return;
 from=from||newsFrom;
 send(`Explain this news story: "${n.title}"`,`Here is a news story from ${from}${n.date?`, published ${ago(n.date)}`:""}:\nHeadline: ${n.title}${n.text?`\nSummary: ${n.text}`:""}\n\nExplain what this story is about in simple words and why it matters. Only use the information above, and say clearly if more details aren't known.`);
}

// ================= chat =================
function renderChat(){
 renderList();
 const ms=cur?cur.messages:[];
 $("#msgs").innerHTML=ms.length?ms.map((m,i)=>msgHTML(m,i,i===ms.length-1)).join("")
  :`<div class="empty"><svg><use href="#logo"/></svg><h2 style="margin:12px 0 4px">How can I help you today?</h2><p class="muted">Ask a question, or pick one from Home.</p></div>`;
 $("#chat").scrollTop=$("#chat").scrollHeight;
}
function msgHTML(m,i,last){
 if(m.role==="user")return `<div class="msg user"><div class="bub">${esc(m.show||m.content)}</div></div>`;
 const live=last&&busy;
 const okImg=m.image&&/^(data:image\/|https:\/\/)/.test(m.image);
 const img=okImg?`<figure class="gen"><img src="${esc(m.image)}" alt="${esc(m.alt||"Image made by Orthosie")}"><figcaption><a class="btn sm" href="${esc(m.image)}" download="orthosie-image.jpg">Download</a></figcaption></figure>`:m.imgGone?`<p class="muted small">(This image was removed to save space.)</p>`:"";
 const src=m.sources?.length?`<div class="sources">${m.sources.filter(x=>/^https:\/\//.test(x.url)).map((x,j)=>`<a href="${esc(x.url)}" target="_blank" rel="noopener" title="${esc(x.title)}">[${j+1}] ${esc(x.title)}</a>`).join("")}</div>`:"";
 const up=m.upgrade&&last&&!live?`<div style="margin-top:10px"><a class="btn sm pri" href="#plans">See plans</a></div>`:"";
 return `<div class="msg ai"><svg><use href="#logo"/></svg><div class="body"><div class="bub${live?" typing":""}">${md(m.content)}</div>${img}${src}${up}${m.signin&&last&&!live?`<div style="margin-top:10px"><button class="btn sm pri" data-signin>Connect free account</button></div>`:""}${live?"":`<div class="mact"><button data-copy="${i}">Copy</button>${last?`<button data-retry>Retry</button>`:""}</div>`}</div></div>`;
}
$("#msgs").onclick=async e=>{
 const cc=e.target.closest("[data-codecopy]");
 if(cc){try{await navigator.clipboard.writeText(cc.closest(".code").querySelector("code").innerText);cc.textContent="Copied!";setTimeout(()=>cc.textContent="Copy",1500)}catch{toast("Couldn't copy")}return}
 if(e.target.closest("[data-signin]")&&!busy&&cur){
  try{await loadPuter();await puter.auth.signIn()}catch{toast("Sign-in was closed. Try again when you're ready.");return}
  cur.messages.pop();const u=cur.messages.pop();renderChat();
  if(u)send(u.show||u.content,u.show?u.content:undefined,u.tool,u.imgPrompt);
  return;
 }
 const c=e.target.closest("[data-copy]");
 if(c){try{await navigator.clipboard.writeText(cur.messages[+c.dataset.copy].content);toast("Copied")}catch{toast("Couldn't copy")}return}
 if(e.target.closest("[data-retry]")&&!busy&&cur){cur.messages.pop();const u=cur.messages.pop();if(u)send(u.show||u.content,u.show?u.content:undefined,u.tool,u.imgPrompt)}
};
function updateLast(text){
 const b=$("#msgs").lastElementChild?.querySelector(".bub");
 if(b){b.innerHTML=md(text);b.classList.add("typing")}
 const c=$("#chat");if(c.scrollHeight-c.scrollTop-c.clientHeight<160)c.scrollTop=c.scrollHeight;
}
function setBusy(v){busy=v;$("#send").textContent=v?"■":"↑";$("#send").setAttribute("aria-label",v?"Stop":"Send")}
function showLoad(on,text,p){$("#load").hidden=!on;if(text)$("#loadText").textContent=text;$("#fill").style.width=Math.round(Math.min(1,p||0)*100)+"%"}
const maxTokens=()=>({short:200,normal:500,long:900})[S.length]||500;

async function ensureGPU(){
 if(engine&&loaded===S.model)return;
 const m=MODELS.find(x=>x.id===S.model);
 showLoad(true,`Starting ${m.name}… The first time, the AI downloads to your device (${m.size}).`,0);
 if(!webllm)webllm=await import("https://esm.run/@mlc-ai/web-llm@0.2");
 const cb=p=>showLoad(true,p.text,p.progress);
 if(!engine)engine=await webllm.CreateMLCEngine(S.model,{initProgressCallback:cb});
 else{engine.setInitProgressCallback(cb);await engine.reload(S.model)}
 loaded=S.model;showLoad(false);
}
async function ensureCPU(){
 if(cpuGen)return;
 showLoad(true,"Starting Orthosie in compatibility mode (CPU). Downloading the AI…",0);
 if(!tf)tf=await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3");
 // Free space taken by the old, heavier CPU model (version 1 used model_q4.onnx, ~756 MB).
 try{for(const k of await caches.keys()){const c=await caches.open(k);for(const r of await c.keys())if(/model_q4\.onnx/.test(r.url))await c.delete(r)}}catch{}
 const files={};let tick=null;
 const memPhase=()=>{if(tick)return;const t0=Date.now();const upd=()=>showLoad(true,`Download done. Loading the AI into memory… ${Math.round((Date.now()-t0)/1000)}s (can take 1–2 minutes the first time)`,1);upd();tick=setInterval(upd,1000)};
 const cb=p=>{
  if(p.status!=="progress"||!p.total)return;
  files[p.file]=[p.loaded,p.total];
  let got=0,all=0;for(const[a,b]of Object.values(files)){got+=a;all+=b}
  if(all>50*1048576&&got>=all)memPhase();
  else if(!tick)showLoad(true,`Downloading the AI… ${Math.round(got/1048576)} of ${Math.round(all/1048576)} MB`,got/all);
 };
 const make=()=>tf.pipeline("text-generation",CPU_MODEL,{device:"wasm",dtype:"q8",progress_callback:cb});
 try{
  try{cpuGen=await make()}catch{tf.env.useBrowserCache=false;cpuGen=await make()}
 }finally{clearInterval(tick)}
 showLoad(false);
}

// ================= Response engine =================
// Extra code around the AI that makes answers faster, more accurate and more consistent.

// 1) Instant replies: common short messages get a perfect answer right away, with no AI needed.
const firstName=()=>user?.name?` ${user.name.split(" ")[0]}`:"";
const QUICK=[
 {re:/^(hi+|hello+|hey+|hiya|yo|sup|howdy|greetings|good (morning|afternoon|evening))( there)?( orthosie)?[\s!.?]*$/i,
  r:()=>`${greeting()}${firstName()}! 😊 It's great to see you. What can I help you with today?`},
 {re:/^(how are you|how r u|how are u|how's it going|hows it going|what's up|whats up|wyd)( orthosie)?[\s?!.]*$/i,
  r:()=>"I'm doing great, thanks for asking! 😊 How about you? Is there anything I can help you with today?"},
 {re:/^(thanks|thank you|thx|ty|thank u|thanks a lot|thank you so much)[\s!.]*$/i,
  r:()=>"You're so welcome! 😊 I'm always happy to help. Just ask if you need anything else!"},
 {re:/^(ok|okay|k|cool|nice|great|awesome|got it|alright)[\s!.]*$/i,
  r:()=>"Awesome! 👍 Is there anything else you'd like to know?"},
 {re:/^(bye|goodbye|see you|see ya|cya|good night|gn)[\s!.]*$/i,
  r:()=>"Bye for now! 👋 It was nice chatting with you. Come back anytime!"},
 {re:/^(am i (your|the) (owner|creator|admin|boss|maker)|who('?s| is) (your|the) (owner|creator|boss|maker)|who owns you|who made you|who created you|who built you|do you know who i am|i('?m| am) (your|the) (owner|creator|boss))[\s?!.]*$/i,
  r:()=>isOwner()?`Yes! You're **${user.name}**, the creator and owner of Orthosie AI. 👑 You built me and named me. What do you want to test or build next?`:"Orthosie AI was made by its owner, but I can't confirm who you are from here. If you're the owner, sign in with your admin account and I'll recognize you! 😊"},
 {re:/^(who are you|what are you|what('?s| is) your name|are you (a )?(human|robot|ai))[\s?!.]*$/i,
  r:()=>`Hi! I'm **Orthosie AI** 😊, a friendly AI assistant powered by the **${modelName()}** model.\n\nI can answer questions, explain ideas, help with writing and homework, and write code.`},
 {re:/^(what can you do|help|what do you do|how do (i|you) use (you|this))[\s?!.]*$/i,
  r:()=>"I'd love to help! Here's what I can do:\n\n- **Questions:** explain how things work, simply and clearly\n- **Homework:** walk through problems step by step\n- **Writing:** stories, speeches, emails and essays\n- **Code:** Roblox Luau, JavaScript, Python and HTML\n- **Ideas:** brainstorm names, games and projects\n- **News:** open Home and press **Ask Orthosie** on any story\n\nWhat would you like to try first? 😊"},
 {re:/^what('?s| is) (the )?(date|day)( today| is it)?[\s?!.]*$|^what day is (it|today)[\s?!.]*$/i,
  r:()=>`Today is **${new Date().toLocaleDateString("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"})}**.`},
 {re:/^what('?s| is) (the )?time( is it)?( now)?[\s?!.]*$|^what time is it[\s?!.]*$/i,
  r:()=>`It's **${new Date().toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}** right now.`}
];

// 2) Calculator: small AIs often get math wrong, so plain math is solved exactly.
function tryMath(text){
 let t=text.toLowerCase().replace(/^(what('?s| is)|calculate|solve|compute)\s+/,"").replace(/[=?\s]+$/,"")
  .replace(/×|\bx\b|\btimes\b/g,"*").replace(/÷|\bdivided by\b/g,"/").replace(/\bplus\b/g,"+").replace(/\bminus\b/g,"-").replace(/\^/g,"**").replace(/,/g,"");
 if(!/^[\d\s+\-*/().%]+$/.test(t)||!/\d/.test(t)||!/[+\-*/%]/.test(t.replace(/^\s*-/,"")))return null;
 try{
  const v=Function(`"use strict";return (${t})`)();
  if(typeof v!=="number"||!isFinite(v))return null;
  const nice=Number.isInteger(v)?v.toLocaleString("en-US"):(+v.toFixed(8)).toLocaleString("en-US",{maximumFractionDigits:8});
  const disp=t.replace(/\*\*/g,"^").replace(/\*/g," × ").replace(/\//g," ÷ ").replace(/\s+/g," ").trim();
  return `${disp} = **${nice}**`;
 }catch{return null}
}
function quickReply(text){
 const t=text.trim();
 for(const q of QUICK)if(q.re.test(t))return q.r();
 return tryMath(t);
}

// 3) Example answers: show the AI the style we want, so it copies it.
const EXAMPLES=[
 {role:"user",content:"hello"},
 {role:"assistant",content:"Hi there! 😊 It's great to see you. What can I help you with today?"},
 {role:"user",content:"What is photosynthesis?"},
 {role:"assistant",content:"Great question! Photosynthesis is how plants make their own food. They use **sunlight, water and carbon dioxide** to make sugar, and they release oxygen into the air. 🌱\n\n- **Where it happens:** in the leaves, inside tiny parts called chloroplasts\n- **Why it matters:** it makes the oxygen we breathe and the food plants need to grow\n\nWant me to explain any part in more detail?"}
];

// 📚 Teaching examples: these show Phobos exactly how great answers look, so it copies the style.
const CLOUD_EXAMPLES=[{"role": "user","content": "hi"},{"role": "assistant","content": "Hey! 😊 Great to see you. What are we working on today: homework, a Roblox project, writing, or something else?"},{"role": "user","content": "solve 3x + 7 = 22"},{"role": "assistant","content": "Let's solve it step by step.\n\n1. **Start:** 3x + 7 = 22\n2. **Subtract 7 from both sides:** 3x = 15\n3. **Divide both sides by 3:** x = 5\n\n**Answer: x = 5** ✅\n\n**Check:** 3 × 5 + 7 = 15 + 7 = 22. It works!\n\nWant to try a similar one on your own? I can check your answer."},{"role": "user","content": "make a roblox script that gives players 10 coins every minute"},{"role": "assistant","content": "Here's a script that gives every player 10 coins each minute and shows them on the leaderboard.\n\n**Where to put it:** ServerScriptService → insert a **Script** (not a LocalScript).\n\n```lua\nlocal Players = game:GetService(\"Players\")\n\nlocal COINS_PER_MINUTE = 10\n\nPlayers.PlayerAdded:Connect(function(player)\n\tlocal leaderstats = Instance.new(\"Folder\")\n\tleaderstats.Name = \"leaderstats\"\n\tleaderstats.Parent = player\n\n\tlocal coins = Instance.new(\"IntValue\")\n\tcoins.Name = \"Coins\"\n\tcoins.Value = 0\n\tcoins.Parent = leaderstats\nend)\n\nwhile true do\n\ttask.wait(60)\n\tfor _, player in Players:GetPlayers() do\n\t\tlocal leaderstats = player:FindFirstChild(\"leaderstats\")\n\t\tif leaderstats then\n\t\t\tleaderstats.Coins.Value += COINS_PER_MINUTE\n\t\tend\n\tend\nend\n```\n\n**How it works:**\n- When a player joins, it makes a **leaderstats** folder with a **Coins** value, so coins show on the leaderboard.\n- Every 60 seconds, it adds 10 coins to everyone in the game.\n\nWant coins to save when players leave? I can add DataStore saving next."},{"role": "user","content": "my script says attempt to index nil with 'Humanoid'"},{"role": "assistant","content": "That error means your script tried to use **Humanoid** on something that doesn't exist yet (it's **nil**). This usually happens because the character hasn't loaded when the script runs.\n\n**Common cause:**\n```lua\nlocal humanoid = player.Character.Humanoid -- Character can be nil here!\n```\n\n**Fix:** wait for the character and the Humanoid:\n```lua\nlocal character = player.Character or player.CharacterAdded:Wait()\nlocal humanoid = character:WaitForChild(\"Humanoid\")\n```\n\n- **CharacterAdded:Wait()** waits until the character spawns.\n- **WaitForChild** waits until the Humanoid exists.\n\nIf that doesn't fix it, paste your script and the line number from the error, and I'll find the exact problem."},{"role": "user","content": "why do we have seasons?"},{"role": "assistant","content": "We have seasons because **Earth is tilted** about 23.5° as it orbits the Sun.\n\n- **Summer:** your half of Earth tilts *toward* the Sun, so sunlight hits more directly and days are longer. ☀️\n- **Winter:** your half tilts *away* from the Sun, so sunlight is more spread out and days are shorter. ❄️\n- **Spring and fall:** in between, when neither half is tilted much toward the Sun.\n\n**Common myth:** it's *not* because Earth gets closer to the Sun. Earth is actually closest to the Sun in early January, which is winter in the Northern Hemisphere!"},{"role": "user","content": "can you make my essay intro better? \"Dogs are good. They are nice pets. I like dogs.\""},{"role": "assistant","content": "Sure! Here's a stronger version:\n\n> Few animals are as loyal, playful, and loving as dogs. For thousands of years, they have been more than pets. They are true companions who make our lives happier and healthier.\n\n**What changed and why:**\n- **Hook:** it starts with an interesting idea instead of a plain statement.\n- **Variety:** the sentences are different lengths, so it flows better.\n- **Details:** words like *loyal* and *playful* show *why* dogs are great.\n\nWhat is your essay about exactly? If you tell me your main points, I can help the intro lead into them."},{"role": "user","content": "who won the game last night?"},{"role": "assistant","content": "I don't have live internet in normal chat, so I can't see last night's results. 😕\n\nTry turning on the **🌐 Search** button below the message box and asking again, or check a sports site like ESPN. Which team are you following? I'm happy to talk about them!"},{"role": "user","content": "explain photosynthesis like I'm 10"},{"role": "assistant","content": "Photosynthesis is how plants **make their own food** using sunlight! 🌱\n\nThink of a leaf like a tiny kitchen:\n- **Ingredients:** sunlight ☀️, water from the roots 💧, and carbon dioxide from the air\n- **What it makes:** sugar (the plant's food) and **oxygen**, which goes into the air for us to breathe\n\nSo every time you take a breath, you can thank a plant! Want to know why leaves are green?"}];

// 4) A shorter, simpler instruction set for the small CPU model (long instructions confuse small AIs).
function smallPrompt(){
 const len={short:"Answer in 1 to 3 sentences.",normal:"Answer in a short paragraph or a short list.",long:"Give a detailed answer with examples."}[S.length]||"";
 return `You are Orthosie AI, a warm, friendly and helpful assistant. Today is ${new Date().toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric",year:"numeric"})}.
Answer the user's question directly and correctly. ${len}
Be kind, positive and encouraging, like a helpful friend. Stay on topic. Only tell a joke if the user asks for one.
Use simple words. Use markdown lists and code blocks when helpful.
If you don't know something, say so honestly.${S.custom.trim()?`\nUser's instructions: ${S.custom.trim().slice(0,400)}`:""}`;
}

// 5) Answer cleaner: removes glitches small AIs sometimes produce.
function cleanReply(t){
 t=String(t).replace(/<\|[^|]*\|>/g,"").replace(/^\s*(Orthosie( AI)?|Assistant)\s*:\s*/i,"");
 const cut=t.search(/\n\s*(User|Human|You|Assistant|Orthosie( AI)?)\s*:/i);
 if(cut>0)t=t.slice(0,cut);
 const out=[];
 for(const line of t.split("\n")){
  const k=line.trim();
  if(k&&k.length>3&&out.slice(-4).some(o=>o.trim()===k))continue;   // skip a line repeated just above
  out.push(line);
 }
 return out.join("\n").replace(/\n{3,}/g,"\n\n").trimEnd();
}
function looksStuck(t){const tail=t.slice(-240);return tail.length>=240&&new Set(tail.split(/\s+/)).size<12}

// 6) Typing effect for instant replies, so they feel natural.
async function typeOut(bot,text){
 const words=text.split(/(\s+)/);let shown="";
 for(let i=0;i<words.length;i++){shown+=words[i];bot.content=shown;if(i%3===0){updateLast(shown);await new Promise(r=>setTimeout(r,16))}}
 bot.content=text;
}

// ☁️ Cloud AI through Puter.js
// Puter is only loaded when someone uses Phobos 1.3, so nobody else ever sees it.
let puterP=null;
function loadPuter(){
 if(window.puter?.ai)return Promise.resolve();
 if(!puterP)puterP=new Promise((res,rej)=>{const sc=document.createElement("script");sc.src="https://js.puter.com/v2/";sc.onload=()=>res();sc.onerror=()=>{puterP=null;rej(new Error("Phobos 1.3 couldn't load. Check your internet connection, then try again."))};document.head.appendChild(sc)});
 return puterP;
}
// Reads a streamed answer from Pollinations (no account or key needed).
async function pollChat(msgs,onText){
 const ctrl=new AbortController();let raw="",timer;
 const stopP=new Promise((_,rej)=>{cloudStopFn=()=>{ctrl.abort();rej(new Error("stopped"))};timer=setTimeout(()=>{if(!raw){ctrl.abort();rej(new Error("timeout"))}},45000)});
 stopP.catch(()=>{});
 const go=async model=>{
  const r=await fetch(POLL_TEXT,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({model,stream:true,messages:msgs}),signal:ctrl.signal});
  if(r.status===429)throw new Error("busy");
  if(!r.ok)throw Object.assign(new Error("The AI service had a problem ("+r.status+"). Please try again."),{status:r.status});
  const rd=r.body.getReader(),dec=new TextDecoder();let buf="";
  while(true){
   const {done,value}=await rd.read();if(done)break;
   buf+=dec.decode(value,{stream:true});
   let i;
   while((i=buf.indexOf("\n"))>=0){
    const line=buf.slice(0,i).trim();buf=buf.slice(i+1);
    if(!line.startsWith("data:"))continue;
    const d=line.slice(5).trim();if(!d||d==="[DONE]")continue;
    try{const t=JSON.parse(d).choices?.[0]?.delta?.content||"";if(t){raw+=t;onText(raw)}}catch{}
   }
   if(cloudStop){ctrl.abort();break}
  }
 };
 const job=(async()=>{try{await go("openai-fast")}catch(e){if(e.status>=400&&e.status<500&&!raw)await go("openai");else throw e}})();
 job.catch(()=>{});
 try{await Promise.race([job,stopP])}finally{clearTimeout(timer)}
 return raw;
}
async function cloudChat(msgs,onText){
 const pick=CLOUD_MODELS.find(x=>x.id===S.cloudModel)||CLOUD_MODELS[0];
 if(pick.provider==="pollinations")return pollChat(msgs,onText);
 if(location.protocol==="file:")throw new Error("Phobos 1.3 only works on the website. Open https://fayyadhlaith-cloud.github.io/orthosie-ai/ in Chrome.");
 await loadPuter();
 // Puter needs a free sign-in the first time. Ask with a button instead of a popup that may get blocked.
 try{if(puter.auth?.isSignedIn&&!puter.auth.isSignedIn())throw {needSignIn:true}}catch(e){if(e?.needSignIn)throw e}
 const m=CLOUD_MODELS.find(x=>x.id===S.cloudModel);
 const opts={stream:true,model:(m&&modelOK(m)?m:CLOUD_MODELS[0]).id};
 let raw="";
 const textOf=r=>{const c=r?.message?.content;return typeof r==="string"?r:Array.isArray(c)?c.map(x=>x?.text||"").join(""):typeof c==="string"?c:(r?.text||String(r??""))};
 const run=async o=>{
  let timer;
  const stopP=new Promise((_,rej)=>{cloudStopFn=()=>rej(new Error("stopped"));timer=setTimeout(()=>{if(!raw)rej(new Error("timeout"))},m?.slow?120000:45000)});
  const resp=await Promise.race([puter.ai.chat(msgs,o),stopP]);
  if(resp&&typeof resp[Symbol.asyncIterator]==="function"){
   const it=resp[Symbol.asyncIterator]();
   while(true){
    const r=await Promise.race([it.next(),stopP]);
    if(r.done||cloudStop)break;
    raw+=r.value?.text||"";onText(raw);
   }
  }else{raw=textOf(resp);onText(raw)}
 };
 try{await run(opts)}
 catch(e){if(opts.model&&!raw&&!/stopped/.test(errText(e))){delete opts.model;await run(opts)}else throw e}
 return raw;
}
const errText=e=>e?.message||e?.error?.message||(typeof e==="string"?e:(()=>{try{return JSON.stringify(e)}catch{return "Unknown error"}})());

const EDIT_RE=/^(make|change|add|now|but|turn|give|put|remove|try|redo|do it|can you make)\b|\b(instead|again|bigger|smaller|darker|brighter|more|less|cuter|realistic|cartoon)\b/i;
async function send(showText,prompt,forceTool,imgPrompt){
 showText=String(showText||"").trim();if(!showText||busy)return;
 const prevBot=cur?.messages[cur.messages.length-1];
 if(!prompt&&!forceTool&&!imgPrompt&&prevBot?.image&&prevBot.alt&&showText.length<140&&EDIT_RE.test(showText))imgPrompt=`${prevBot.alt}, ${showText}`;
 const tool=forceTool||(imgPrompt||(!prompt&&(tools.image||IMG_RE.test(showText)))?"image":!prompt&&tools.search?"search":null);
 if(!cur){cur={id:String(Date.now()),title:showText.slice(0,48),messages:[]};chats.unshift(cur)}
 const um={role:"user",content:prompt||showText};if(prompt)um.show=showText;if(tool)um.tool=tool;if(imgPrompt)um.imgPrompt=imgPrompt;
 cur.messages.push(um);
 const bot={role:"assistant",content:""};cur.messages.push(bot);
 $("#input").value="";grow();setBusy(true);saveChats();
 if(view!=="chat")go("chat");else renderChat();
 try{
  const quick=!prompt&&!tool&&quickReply(showText);
  if(quick){await typeOut(bot,quick)}
  else if(tool&&S.engine!=="cloud"){
   bot.content="Search and image creation need **Cloud AI**. You can turn it on in **Models**. 😊";
  }
  else if(tool==="image"){
   needCredits(COST.image);cloudStop=false;
   bot.content="*Creating your image… this can take up to a minute.*";updateLast(bot.content);
   const p=imgPrompt||showText.replace(IMG_RE,"").replace(/^\s*(of|showing|with|for)\s+/i,"").trim()||showText;
   bot.image=await createImage(p);bot.alt=p;
   bot.content=imgPrompt?`Here's the new version. Want any other changes? 🎨`:`Here's your image of **${p.replace(/\*/g,"")}**. Want me to change anything? Just tell me, like "make it blue". 🎨`;
   spend(COST.image);tools.image=false;syncTools();
  }
  else if(S.engine==="cloud"){
   const cm=CLOUD_MODELS.find(x=>x.id===S.cloudModel)||CLOUD_MODELS[0];
   const cost=(tool==="search"?COST.search:0)+cm.cost;
   needCredits(cost);cloudStop=false;
   const history=cur.messages.slice(0,-1).map(m=>({role:m.role,content:m.content}));
   if(tool==="search"){
    bot.content="*Searching the web…*";updateLast(bot.content);
    let r={context:"",sources:[]};
    try{r=await webSearch(showText)}catch{}
    bot.sources=r.sources;bot.content="";
    history[history.length-1]={role:"user",content:r.context
     ?`${showText}\n\nHere are web search results (from Wikipedia) that may help:\n\n${r.context}\n\nUse these results to answer. When you use a fact from them, cite it like [1]. If they don't answer the question, say so and answer from what you know.`
     :`${showText}\n\n(A web search found nothing useful. Answer from what you know, and say that you couldn't find search results.)`};
   }
   const msgs=[{role:"system",content:systemPrompt()},...CLOUD_EXAMPLES,...history.slice(-16)];
   if(cm.slow&&tool!=="search"){bot.content="*Thinking…*";updateLast(bot.content)}
   await cloudChat(msgs,raw=>{bot.content=cleanReply(raw);updateLast(bot.content)});
   spend(cost);
  }
  else{
   await detectMode();
   if(mode==="gpu"){
    try{await ensureGPU()}
    catch(e){if(/gpu|adapter|webgpu/i.test(e?.message||"")){mode="cpu";renderStatus()}else throw e}
   }
   const history=cur.messages.slice(0,-1).map(m=>({role:m.role,content:m.content}));
   if(mode==="gpu"){
    const msgs=[{role:"system",content:systemPrompt()},...EXAMPLES,...history.slice(-12)];
    const stream=await engine.chat.completions.create({messages:msgs,stream:true,temperature:+S.temp,top_p:0.9,frequency_penalty:0.3,max_tokens:maxTokens()});
    let raw="";
    for await(const ch of stream){
     raw+=ch.choices[0]?.delta?.content||"";bot.content=cleanReply(raw);updateLast(bot.content);
     if(looksStuck(raw)){engine.interruptGenerate();break}
    }
   }else{
    await ensureCPU();
    const msgs=[{role:"system",content:smallPrompt()},...EXAMPLES,...history.slice(-4)];
    cpuStopper=tf.InterruptableStoppingCriteria?new tf.InterruptableStoppingCriteria():null;
    let raw="";
    const streamer=new tf.TextStreamer(cpuGen.tokenizer,{skip_prompt:true,skip_special_tokens:true,callback_function:t=>{
     raw+=t;bot.content=cleanReply(raw);updateLast(bot.content);
     if(looksStuck(raw))cpuStopper?.interrupt();
    }});
    const opts={max_new_tokens:Math.min(maxTokens(),400),do_sample:true,temperature:Math.min(Math.max(+S.temp*0.6,0.1),0.6),top_p:0.85,top_k:40,repetition_penalty:1.15,streamer};
    if(cpuStopper)opts.stopping_criteria=cpuStopper;
    await cpuGen(msgs,opts);
    cpuStopper=null;
   }
  }
 }catch(e){
  showLoad(false);
  if(/^\*[^*]+\*$/.test(bot.content.trim()))bot.content="";   // clear "Searching…" / "Creating…" status text
  if(e?.noCredits){bot.content=`You've used your credits for today. They refill at midnight. 🌙\n\nWant more right now? **Pro** gives you 500 credits a day, and **Ultra** is unlimited.`;bot.upgrade=true}
  else if(e?.needSignIn){bot.content="To chat with Phobos, connect your free account first. It only takes a few seconds and you only do it once. 😊";bot.signin=true}
  else if(errText(e)==="stopped"){}
  else if(errText(e)==="busy"){bot.content="Phobos is getting a lot of questions right now. 😅 Wait a few seconds, then press **Retry** below.";}
  else if(errText(e)==="timeout"){bot.content=bot.image?bot.content:"Sorry, the AI is taking too long to answer right now. 😕 Press **Retry** below to try again.";}
  else bot.content=bot.content||"Sorry, something went wrong 😕\n\n"+errText(e)+"\n\nTry refreshing the page. If it keeps happening, you can switch how Orthosie runs on the Models page.";
 }
 bot.content=cleanReply(bot.content);
 if(!bot.content.trim())bot.content="(Stopped)";
 setBusy(false);saveChats();if(view==="chat")renderChat();
}
function growEl(t){t.style.height="auto";t.style.height=Math.min(t.scrollHeight,200)+"px"}
function grow(){growEl($("#input"))}
$("#input").addEventListener("input",grow);
$("#input").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&S.enter){e.preventDefault();send(e.target.value)}});
$("#form").addEventListener("submit",e=>{e.preventDefault();if(busy){if(S.engine==="cloud"){cloudStop=true;cloudStopFn?.()}else if(mode==="cpu")cpuStopper?.interrupt();else engine?.interruptGenerate()}else send($("#input").value)});

// ================= models =================
async function renderModels(){
 const cloud=S.engine==="cloud";
 $("#deviceCard").innerHTML=`<b>How should Orthosie run?</b>
 <div class="grid" style="margin-top:12px">
  <button class="q${cloud?" on":""}" data-engine="cloud" style="${cloud?"border-color:var(--acc)":""}"><small>${cloud?"IN USE · ":""}RECOMMENDED</small><span>☁️ Cloud AI</span><span class="muted small" style="font-weight:400">No download, smartest answers, works on any device. Chats are processed online by Puter.</span></button>
  <button class="q" data-engine="local" style="${!cloud?"border-color:var(--acc)":""}"><small>${!cloud?"IN USE · ":""}PRIVATE</small><span>💻 On this device</span><span class="muted small" style="font-weight:400">Works offline and chats never leave your computer, but the AI downloads once (0.5 to 2 GB).</span></button>
 </div>`;
 if(cloud){
  $("#modelList").innerHTML=CLOUD_MODELS.map(m=>{
   const on=m.id===S.cloudModel,locked=!modelOK(m);
   return `<div class="card model"><div class="info"><h4>${esc(m.name)}${m.isNew?'<span class="badge" style="background:color-mix(in srgb,var(--acc) 22%,transparent);color:var(--acc2)">NEW</span>':""}${m.pro?'<span class="badge">PRO</span>':""}${on?'<span class="badge cur">IN USE</span>':""}</h4><p class="muted small" style="margin:0">${esc(m.desc)} <b>${m.cost} credits</b> per message.</p></div>${locked?`<a class="btn sm" href="#plans">Upgrade to use</a>`:on?`<button class="btn sm" disabled>Selected</button>`:`<button class="btn sm pri" data-cloud="${esc(m.id)}">Use this model</button>`}</div>`;
  }).join("");
  return;
 }
 await detectMode();
 $("#modelList").innerHTML=`<p class="muted small" style="margin:0">${mode==="gpu"?"Your graphics card (GPU) supports fast mode, so you can use every model.":"No supported graphics card (GPU) was found, so Orthosie uses a light model on your processor (CPU). It works, just slower."}</p>`+MODELS.map(m=>{
  const on=m.id===S.model&&mode==="gpu",locked=!modelOK(m);
  return `<div class="card model"><div class="info"><h4>${esc(m.name)}${m.pro?'<span class="badge">PRO</span>':""}${on?'<span class="badge cur">IN USE</span>':""}</h4><p class="muted small" style="margin:0">${esc(m.desc)} Download: ${esc(m.size)}.</p></div>${mode==="cpu"?`<button class="btn sm" disabled>Needs a GPU</button>`:locked?`<a class="btn sm" href="#plans">Upgrade to use</a>`:on?`<button class="btn sm" disabled>Selected</button>`:`<button class="btn sm pri" data-model="${m.id}">Use this model</button>`}</div>`;
 }).join("")+(mode==="cpu"?`<div class="card model"><div class="info"><h4>Orthosie Lite (CPU)<span class="badge cur">IN USE</span></h4><p class="muted small" style="margin:0">The model used on computers without a supported GPU. Download: ~500 MB.</p></div></div>`:"");
}
$("#deviceCard").onclick=e=>{const b=e.target.closest("[data-engine]");if(!b||busy)return;S.engine=b.dataset.engine;saveS();renderStatus();renderModels();toast(S.engine==="cloud"?"Using Cloud AI. No download needed!":"Using on-device AI. It downloads with your next message.")};
$("#modelList").onclick=e=>{const c=e.target.closest("[data-cloud]");if(c&&!busy){S.cloudModel=c.dataset.cloud;saveS();renderModels();toast("Model changed!");return}const b=e.target.closest("[data-model]");if(!b||busy)return;S.model=b.dataset.model;saveS();renderModels();toast("Model changed. It loads with your next message.")};

// ================= plans =================
function renderPlans(){
 const curPlan=user?.plan||"free";
 $("#planList").innerHTML=PLANS.map(p=>`<div class="card plan${p.hot?" hot":""}">${p.hot?'<span class="badge" style="position:absolute;top:16px;right:16px">MOST POPULAR</span>':""}<h3 style="margin:0">${p.name}</h3><div class="price">${p.price} <small>${p.per}</small></div><p class="muted small" style="margin:0">${p.blurb}</p><ul>${p.feats.map(f=>`<li>${esc(f)}</li>`).join("")}</ul>${p.id===curPlan?`<button class="btn" disabled>Current plan</button>`:p.id==="free"?`<button class="btn" disabled>Included</button>`:`<button class="btn${p.hot?" pri":""}" data-buy="${p.id}">Upgrade to ${p.name}</button>`}</div>`).join("");
}
$("#planList").onclick=e=>{
 const b=e.target.closest("[data-buy]");if(!b)return;
 if(!user){openAuth("signup");toast("Create an account first.");return}
 const url=CONFIG.payLinks[b.dataset.buy];
 if(url&&url.startsWith("https://"))window.open(url,"_blank","noopener");else toast("Payments are coming soon.");
};

// ================= settings =================
function applySettings(){document.documentElement.dataset.theme=S.theme;document.documentElement.style.setProperty("--fs",S.size)}
const tempName=t=>t<=0.4?"Precise":t<=0.8?"Balanced":"Creative";
function renderSettings(){
 $("#setAccount").innerHTML=user
  ?`<div class="row"><div class="t"><b>${esc(user.name)}</b><span>${esc(user.email)} · ${esc(planName())} plan</span></div><div style="display:flex;gap:8px"><a class="btn sm" href="#plans">Manage plan</a><button class="btn sm danger" id="logout">Log out</button></div></div>`
  :`<div class="row"><div class="t"><b>You're not signed in</b><span>Create a free account to save your name and plan.</span></div><button class="btn sm pri" data-auth="signup">Sign up</button></div>`;
 $("#sTheme").value=S.theme;$("#sSize").value=S.size;$("#sLength").value=S.length;$("#sTemp").value=S.temp;$("#sTempLabel").textContent=tempName(+S.temp);$("#sEnter").checked=S.enter;$("#sCustom").value=S.custom;
}
const bindSet=(id,key,ev="change",fn=v=>v)=>$(id).addEventListener(ev,e=>{S[key]=fn(e.target.type==="checkbox"?e.target.checked:e.target.value);saveS();applySettings();if(key==="temp")$("#sTempLabel").textContent=tempName(S.temp)});
bindSet("#sTheme","theme");bindSet("#sSize","size");bindSet("#sLength","length");bindSet("#sTemp","temp","input",Number);bindSet("#sEnter","enter");bindSet("#sCustom","custom","input");
$("#sExport").onclick=async()=>{const txt=chats.map(c=>`# ${c.title}\n\n`+c.messages.map(m=>`${m.role==="user"?"You":"Orthosie"}: ${m.show||m.content}`).join("\n\n")).join("\n\n---\n\n");try{await navigator.clipboard.writeText(txt||"No chats yet.");toast("Chats copied")}catch{toast("Couldn't copy")}};
$("#sClear").onclick=()=>{if(busy||!confirm("Delete all chats? This can't be undone."))return;chats=[];cur=null;saveChats();renderList();toast("All chats deleted")};
$("#sClearAI").onclick=async()=>{if(busy||!confirm("Delete the downloaded AI files? They'll download again next time you chat."))return;try{const ks=await caches.keys();await Promise.all(ks.filter(k=>/webllm|transformers|tvmjs|mlc/i.test(k)).map(k=>caches.delete(k)));engine=null;loaded=null;cpuGen=null;toast("AI files deleted")}catch{toast("Couldn't delete the AI files")}};

// ================= auth (preview: saved in this browser only) =================
function openAuth(m){
 authMode=m;const su=m==="signup";
 $("#authTitle").textContent=su?"Create your account":"Welcome back";
 $("#authSub").textContent=su?"Free forever. No credit card needed.":"Log in to continue to Orthosie.";
 $("#nameRow").hidden=!su;$("#authGo").textContent=su?"Sign up":"Log in";
 $("#swText").textContent=su?"Already have an account?":"New to Orthosie?";$("#swBtn").textContent=su?"Log in":"Sign up";
 $("#aPass").autocomplete=su?"new-password":"current-password";
 $("#auth").hidden=false;setTimeout(()=>(su?$("#aName"):$("#aEmail")).focus(),30);
}
const closeModal=()=>{$("#auth").hidden=true};
$("#swBtn").onclick=()=>openAuth(authMode==="signup"?"login":"signup");
$("#authForm").onsubmit=async e=>{
 e.preventDefault();
 const email=$("#aEmail").value.trim().toLowerCase();
 const owner=await isAdminCode($("#aPass").value);
 const saved=store.get("profile",null);
 let name=$("#aName").value.trim();
 if(authMode==="login"||!name)name=saved&&saved.email===email?saved.name:email.split("@")[0];
 let plan=saved&&saved.email===email&&saved.plan?saved.plan:"free";
 if(owner){plan="ultra";admin.unlocked=true;store.set("admin",admin)}
 user={name,email,plan};store.set("user",user);store.set("profile",user);   // the password is never saved
 $("#authForm").reset();closeModal();renderAccount();route();
 toast(owner?`Welcome back, ${name}! Admin and Ultra are on.`:`Welcome, ${name}!`);
};
document.addEventListener("click",e=>{
 const a=e.target.closest("[data-auth]");if(a){openAuth(a.dataset.auth);return}
 if(e.target.closest("[data-close]")||e.target.id==="auth")closeModal();
 if(e.target.closest("#acctBtn"))go("settings");
 if(e.target.closest("#logout")){user=null;store.del("user");renderAccount();route();toast("Logged out")}
});
document.addEventListener("keydown",e=>{if(e.key==="Escape"){closeModal();closeSide()}});

// ================= admin panel =================
function renderAdmin(){
 $("#adminLock").hidden=admin.unlocked;$("#adminPanel").hidden=!admin.unlocked;
 if(!admin.unlocked)return;
 const msgs=chats.reduce((n,c)=>n+c.messages.length,0);
 const stats=[[chats.length,"Chats"],[msgs,"Messages"],[user?planName():"None","Account plan"],[S.engine==="cloud"?"Cloud":mode==="gpu"?"GPU":mode==="cpu"?"CPU":"…","AI mode"],[(S.engine==="cloud"?(CLOUD_MODELS.find(m=>m.id===S.cloudModel)||CLOUD_MODELS[0]):(MODELS.find(m=>m.id===S.model)||{})).name||"-","Selected model"]];
 $("#adminStats").innerHTML=stats.map(([v,l])=>`<div class="card stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("");
 if(navigator.storage?.estimate)navigator.storage.estimate().then(s=>{$("#adminStats").insertAdjacentHTML("beforeend",`<div class="card stat"><b>${Math.round((s.usage||0)/1048576)} MB</b><span>Storage used (AI files)</span></div>`)}).catch(()=>{});
 $("#aPlan").value=user?.plan||"free";$("#aCpu").checked=!!admin.forceCpu;$("#aBanner").value=admin.banner||"";
 const check=[[true,"Admin code hidden and set"],[!!(CONFIG.payLinks.pro&&CONFIG.payLinks.ultra),"Add Stripe Payment Links in app.js"],[location.protocol==="https:","Put the site online (GitHub Pages)"],[false,"Connect real accounts (Firebase)"]];
 $("#adminChecklist").innerHTML=check.map(([ok,t])=>`<div class="row"><div class="t"><b>${esc(t)}</b></div><span class="badge${ok?" cur":""}">${ok?"DONE":"TO DO"}</span></div>`).join("");
}
$("#adminForm").onsubmit=async e=>{e.preventDefault();if(await isAdminCode($("#adminCode").value)){admin.unlocked=true;store.set("admin",admin);$("#adminCode").value="";renderAccount();renderAdmin();toast("Admin panel unlocked")}else toast("Wrong code")};
$("#aPlan").onchange=e=>{if(!user){toast("Sign up first, then pick a plan.");e.target.value="free";openAuth("signup");return}user.plan=e.target.value;store.set("user",user);store.set("profile",user);renderAccount();renderAdmin();toast(`Plan set to ${planName()}`)};
$("#aCpu").onchange=e=>{admin.forceCpu=e.target.checked;store.set("admin",admin);mode=null;engine=null;loaded=null;detectMode().then(renderAdmin);toast(admin.forceCpu?"CPU mode forced":"CPU mode off")};
$("#aBanner").oninput=e=>{admin.banner=e.target.value.slice(0,140);store.set("admin",admin);renderAccount()};
$("#aReset").onclick=()=>{if(!confirm("Reset everything on this browser? Chats, settings and account will be deleted."))return;["chats","settings","user","profile","admin"].forEach(k=>store.del(k));location.hash="";location.reload()};
$("#aCredits").onclick=()=>{store.del("credits");renderCredits();toast("Credits refilled")};
$("#aLock").onclick=()=>{admin.unlocked=false;store.set("admin",admin);renderAccount();go("home")};

// ================= install as an app =================
let installEvt=null;
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();installEvt=e;$("#installBtn").hidden=false});
$("#installBtn").onclick=async()=>{if(!installEvt)return;installEvt.prompt();const r=await installEvt.userChoice.catch(()=>null);if(r?.outcome==="accepted"){$("#installBtn").hidden=true;toast("Orthosie is installed!")}installEvt=null};
if("serviceWorker" in navigator&&location.protocol==="https:")navigator.serviceWorker.register("sw.js").catch(()=>{});

// ================= start =================
applySettings();renderAccount();renderList();route();renderStatus();if(S.engine!=="cloud")detectMode();
})();
