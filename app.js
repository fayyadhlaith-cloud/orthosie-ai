// Orthosie AI v2: a clean chat app. The AI is Phobos, powered by Pollinations (free, no account, no download).
// Chats, settings and accounts are saved in the visitor's own browser. There are no servers.
(()=>{
"use strict";

// ================= CONFIG: things you can change =================
const CONFIG={
 // The admin code is stored as a SHA-256 fingerprint, so people reading this file can't see it.
 adminHash:"d71667130ef394e6baddecf9430580ef10410bdf5d694aead925fecd373e3b54",
 announcement:"",                 // a message shown at the top for everyone ("" = none)
 payLinks:{pro:"",ultra:""},      // paste Stripe Payment Links here when a parent sets up Stripe
 // Optional: a Pollinations *publishable* key (starts with "pk_") from enter.pollinations.ai.
 // Without a key, each visitor gets 1 answer every 45 seconds. With a key, answers are much faster
 // and usage comes out of your free daily Pollinations allowance. Never put an "sk_" key here.
 pollinationsKey:""
};
const MODELS=[
 {id:"phobos-1.2",name:"Phobos 1.2",desc:"Fast and smart for everyday questions, homework, writing and code.",cost:2},
 {id:"phobos-1.3",name:"Phobos 1.3",desc:"Deep thinking. Plans step by step and double-checks. Best for hard problems.",cost:4,deep:true,isNew:true}
];
const LIMITS={free:100,pro:1000,ultra:Infinity};
const IMAGE_COST=5;
const PLANS=[
 {id:"free",name:"Free",price:"$0",per:"forever",feats:["100 credits every day","Phobos 1.2 and Phobos 1.3","Create images","Saved chat history"]},
 {id:"pro",name:"Pro",price:"$5",per:"/ month",hot:true,feats:["Everything in Free","1,000 credits every day","Use Phobos 1.3 all day","Priority support"]},
 {id:"ultra",name:"Ultra",price:"$10",per:"/ month",feats:["Everything in Pro","Unlimited credits","Early access to new models","Ultra badge"]}
];
const KEY=/^pk_/.test(CONFIG.pollinationsKey)?CONFIG.pollinationsKey:"";
const TEXT_API=KEY?"https://gen.pollinations.ai/v1/chat/completions":"https://text.pollinations.ai/openai";
const IMAGE_API=KEY?"https://gen.pollinations.ai/image/":"https://image.pollinations.ai/prompt/";
const FREE_GAP=KEY?0:46000;   // without a key, Pollinations allows 1 answer every 45 seconds
const SUGGESTIONS=[
 {t:"Help with homework",s:"Solve 3x + 7 = 22 step by step",q:"Solve 3x + 7 = 22 step by step"},
 {t:"Write a Roblox script",s:"that gives players coins every minute",q:"Write a Roblox script that gives players coins every minute"},
 {t:"Explain something",s:"How do black holes work?",q:"How do black holes work?"},
 {t:"Create an image",s:"of a cute robot reading a book",q:"a cute robot reading a book",img:true},
 {t:"Brainstorm",s:"5 ideas for a new Roblox game",q:"Give me 5 ideas for a new Roblox game"},
 {t:"Write a story",s:"about a dragon who is afraid of fire",q:"Write a short story about a dragon who is afraid of fire"},
 {t:"Learn to code",s:"What is a function in JavaScript?",q:"What is a function in JavaScript? Show a simple example."},
 {t:"Quiz me",s:"5 questions about the solar system",q:"Quiz me with 5 questions about the solar system, one at a time"}
];

// ================= helpers =================
const $=s=>document.querySelector(s);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const P="ort-";
const store={
 get(k,d){try{const v=JSON.parse(localStorage.getItem(P+k));return v??d}catch{return d}},
 set(k,v){try{localStorage.setItem(P+k,JSON.stringify(v));return true}catch{return false}},
 del(k){try{localStorage.removeItem(P+k)}catch{}}
};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6);
let toastT;
function toast(t){const el=$("#toast");el.textContent=t;el.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>el.hidden=true,2400)}
async function sha256(t){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(t));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
async function isAdminCode(t){try{return (await sha256(String(t)))===CONFIG.adminHash}catch{return false}}

// Hard reset: clear data saved by the old version of Orthosie.
try{if(!store.get("v2",false)){Object.keys(localStorage).filter(k=>k.startsWith("orthosie-")).forEach(k=>localStorage.removeItem(k));store.set("v2",true)}}catch{}

// ================= state =================
const DEFAULTS={theme:"system",size:"16px",length:"normal",enter:true,custom:"",model:"phobos-1.2"};
let S={...DEFAULTS,...store.get("settings",{})};
if(!MODELS.some(m=>m.id===S.model))S.model=DEFAULTS.model;
let chats=store.get("chats",[]),user=store.get("user",null),admin=store.get("admin",{unlocked:false,banner:""});
let cur=null,busy=false,imgMode=false,stopFn=null,authMode="signup";
const saveS=()=>store.set("settings",S);
const model=()=>MODELS.find(m=>m.id===S.model)||MODELS[0];
const isOwner=()=>!!admin.unlocked&&!!user;
const firstName=()=>user?.name?String(user.name).split(" ")[0]:"";

// Saves chats. Pictures are big, so if storage is full, older pictures are removed first.
function saveChats(){
 if(store.set("chats",chats))return;
 let n=0;for(const c of chats)for(const m of [...c.messages].reverse())if(m.image&&++n>2){m.image=null;m.imgGone=true}
 if(store.set("chats",chats))return;
 for(const c of chats)for(const m of c.messages)if(m.image){m.image=null;m.imgGone=true}
 store.set("chats",chats);
}

// ================= credits =================
function creditState(){let c=store.get("credits",{day:"",used:0});const d=new Date().toDateString();if(c.day!==d)c={day:d,used:0};return c}
const creditLimit=()=>LIMITS[user?.plan||"free"]??LIMITS.free;
function creditsLeft(){const l=creditLimit();return l===Infinity?Infinity:Math.max(0,l-creditState().used)}
function spend(n){if(creditLimit()===Infinity)return;const c=creditState();c.used+=n;store.set("credits",c);renderCredits()}
function need(n){if(creditsLeft()<n)throw Object.assign(new Error("credits"),{kind:"credits"})}
function renderCredits(){
 const l=creditLimit(),left=creditsLeft(),box=$("#credits");
 if(l===Infinity){box.className="credits";box.innerHTML="<b>Unlimited credits</b> · Ultra";$("#cmini").textContent="";return}
 box.className="credits"+(left<=10?" low":"");
 box.innerHTML=`<b>${left}</b> of ${l} credits left today<div class="meter"><i style="width:${Math.round(left/l*100)}%"></i></div>`;
 $("#cmini").textContent=`${imgMode?IMAGE_COST:model().cost} credits`;
}

// ================= Phobos's personality =================
function systemPrompt(m){
 const today=new Date().toLocaleDateString("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"});
 const len={short:"Keep answers short: 1 to 4 sentences, unless the user needs steps or code.",normal:"Keep answers focused and easy to read. Add detail only when it helps.",long:"Give thorough, detailed answers with examples."}[S.length]||"";
 let p=`You are Phobos, the AI assistant in Orthosie AI. You are warm, friendly and genuinely helpful, like a patient friend who explains things really well. Today is ${today}.

How to answer:
- Answer the question directly in your first sentence, then add only the detail that helps.
- ${len}
- Use short paragraphs, bullet points or numbered steps when they make things clearer. Use **bold** for key words.
- Math and homework: show each step, give the final answer, and check it. Help the user understand instead of just handing over answers. Write math as plain text (like 2x + 5 = 17, x² or 3 × 4). Never use LaTeX or \\( \\) or $ signs. For word problems, also check that the answer makes sense in real life (for example, you can't have half a person) and mention it if it doesn't.
- Code: give complete, working code in one code block, say where it goes, then explain it briefly. For Roblox, use modern Luau (game:GetService, task.wait) and say which kind of script to use and where to put it.
- If you're not sure, or it's about recent events or news, say so honestly. Never make things up.
- Stay kind and family-friendly. Politely refuse anything harmful, dangerous or mean.
- Only tell jokes when asked. An emoji now and then is fine, but not in every sentence.
- When it fits, end with one short, useful follow-up offer.
- If asked who you are or what model you are: you are ${m.name}, Orthosie AI's assistant.`;
 if(isOwner())p+=`\n\nThe user is ${user.name}, the creator and owner of Orthosie AI. If they ask, confirm warmly that they are your owner and creator. When they say they're testing you, cooperate: explain your reasoning and accept feedback. Your safety rules still apply.`;
 if(m.deep)p+=`\n\nDEEP THINKING MODE: Before you answer, think the problem through carefully. Break hard problems into parts, double-check facts, math and code, and fix any mistakes. Then write a clear, well-organized final answer.`;
 if(S.custom.trim())p+=`\n\nThe user's custom instructions (follow them unless they are unsafe):\n${S.custom.trim().slice(0,800)}`;
 return p;
}
// Two short examples that show the style Phobos should use.
const EXAMPLES=[
 {role:"user",content:"solve 2x + 5 = 17"},
 {role:"assistant",content:"**x = 6**\n\n1. **Start:** 2x + 5 = 17\n2. **Subtract 5 from both sides:** 2x = 12\n3. **Divide both sides by 2:** x = 6\n\n**Check:** 2 × 6 + 5 = 17 ✅\n\nWant to try one on your own?"},
 {role:"user",content:"roblox script to make a part spin"},
 {role:"assistant",content:"Here's a script that spins a part forever.\n\n**Where to put it:** inside the **Part** → insert a **Script**.\n\n```lua\nlocal part = script.Parent\npart.Anchored = true\n\nwhile true do\n\tpart.CFrame = part.CFrame * CFrame.Angles(0, math.rad(2), 0)\n\ttask.wait()\nend\n```\n\n**How it works:** every frame, it turns the part 2 degrees around its vertical axis. Change the 2 to spin faster or slower. Want it to spin smoothly with TweenService instead?"}
];

// ================= instant answers (no AI needed) =================
const greeting=()=>{const h=new Date().getHours();return h<12?"Good morning":h<18?"Good afternoon":"Good evening"};
const QUICK=[
 {re:/^(hi+|hello+|hey+|hiya|yo|sup|howdy|good (morning|afternoon|evening))( there)?( phobos| orthosie)?[\s!.?]*$/i,r:()=>`${greeting()}${firstName()?", "+firstName():""}! 😊 What can I help you with today?`},
 {re:/^(how are you|how r u|how are u|how's it going|hows it going|what's up|whats up)( phobos)?[\s?!.]*$/i,r:()=>"I'm doing great, thanks for asking! 😊 What would you like help with?"},
 {re:/^(thanks|thank you|thx|ty|thank u|thanks a lot|thank you so much)[\s!.]*$/i,r:()=>"You're welcome! 😊 Ask me anytime."},
 {re:/^(bye|goodbye|see you|see ya|cya|good night|gn)[\s!.]*$/i,r:()=>"Bye for now! 👋 Come back anytime."},
 {re:/^(am i (your|the) (owner|creator|admin|boss|maker)|who('?s| is) (your|the) (owner|creator|boss|maker)|who owns you|who made you|who created you|who built you|i('?m| am) (your|the) (owner|creator|boss))[\s?!.]*$/i,
  r:()=>isOwner()?`Yes! You're **${user.name}**, the creator and owner of Orthosie AI. 👑 What do you want to build or test next?`:"I'm **Phobos**, made by **Orthosie AI**. 😊 If you're the owner, sign in with your admin account and I'll recognize you!"},
 {re:/^(who are you|what are you|what('?s| is) your name|are you (a )?(human|robot|ai|bot))[\s?!.]*$/i,r:()=>`I'm **Phobos**, the AI assistant in **Orthosie AI**, running ${model().name}. 😊 I can explain things step by step, help with homework and writing, write code like Roblox scripts, and create images. What can I help with?`},
 {re:/^(what can you do|help|what do you do)[\s?!.]*$/i,r:()=>"Here's what I can do:\n\n- **Answer questions** simply and clearly\n- **Homework help**, step by step\n- **Writing:** stories, essays, speeches and emails\n- **Code:** Roblox Luau, JavaScript, Python and HTML\n- **Create images:** tap **Create image** or say \"draw a…\"\n\nWhat would you like to try?"},
 {re:/^what('?s| is) (the )?(date|day)( today| is it)?[\s?!.]*$|^what day is (it|today)[\s?!.]*$/i,r:()=>`Today is **${new Date().toLocaleDateString("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"})}**.`},
 {re:/^what('?s| is) (the )?time( is it)?( now)?[\s?!.]*$|^what time is it[\s?!.]*$/i,r:()=>`It's **${new Date().toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}**.`}
];
// Exact math for simple calculations (small AIs often get arithmetic wrong).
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
function quickReply(text){const t=text.trim();for(const q of QUICK)if(q.re.test(t))return q.r();return tryMath(t)}

// ================= markdown =================
function mdBlock(t){
 const inline=x=>x.replace(/`([^`]+)`/g,"<code>$1</code>").replace(/\*\*([^*]+)\*\*/g,"<b>$1</b>")
  .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>")
  .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener">$1</a>');
 let html="",list=null,para=[],table=[];
 const flush=()=>{if(para.length){html+=`<p>${para.map(inline).join("<br>")}</p>`;para=[]}};
 const close=()=>{if(list){html+=`</${list}>`;list=null}};
 const cells=r=>r.trim().replace(/^\||\|$/g,"").split("|").map(c=>inline(c.trim()));
 const endTable=()=>{if(!table.length)return;const rows=table.filter(r=>!/^\s*\|?\s*:?-{2,}/.test(r));if(rows.length){const [h,...b]=rows;html+=`<div class="tbl"><table><thead><tr>${cells(h).map(c=>`<th>${c}</th>`).join("")}</tr></thead><tbody>${b.map(r=>`<tr>${cells(r).map(c=>`<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`}table=[]};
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
// Colors code like a real code editor (keywords, strings, numbers, comments, functions).
const KW={
 lua:"and break do else elseif end false for function if in local nil not or repeat return then true until while continue export type",
 js:"break case catch class const continue default delete do else export extends false finally for function if import in instanceof let new null return super switch this throw true try typeof var void while yield async await of undefined",
 py:"and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield"
};
function highlight(code,lang){
 lang=(lang||"").toLowerCase();
 const l=/^(lua|luau|roblox)$/.test(lang)?"lua":/^(py|python)$/.test(lang)?"py":/^(js|javascript|ts|typescript|jsx|tsx|json|java|c|cpp|c\+\+|csharp|cs)$/.test(lang)?"js":null;
 if(!l)return esc(code);
 const kw=new Set(KW[l].split(" "));
 const cm=l==="lua"?"--[^\\n]*":l==="py"?"#[^\\n]*":"\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/";
 const re=new RegExp("("+cm+")|(\"(?:\\\\.|[^\"\\\\\\n])*\"|'(?:\\\\.|[^'\\\\\\n])*'|`(?:\\\\.|[^`\\\\])*`)|(\\b\\d+(?:\\.\\d+)?\\b)|([A-Za-z_]\\w*)","g");
 let out="",last=0,m;
 while((m=re.exec(code))){
  out+=esc(code.slice(last,m.index));const t=m[0];
  if(m[1])out+=`<span class="hc">${esc(t)}</span>`;
  else if(m[2])out+=`<span class="hs">${esc(t)}</span>`;
  else if(m[3])out+=`<span class="hn">${esc(t)}</span>`;
  else if(kw.has(t))out+=`<span class="hk">${esc(t)}</span>`;
  else if(code[re.lastIndex]==="(")out+=`<span class="hf">${esc(t)}</span>`;
  else out+=esc(t);
  last=re.lastIndex;
 }
 return out+esc(code.slice(last));
}
const md=t=>String(t).split("```").map((p,i)=>{
 if(!(i%2))return mdBlock(p);
 const nl=p.indexOf("\n"),lang=nl>-1?p.slice(0,nl).trim():"",code=nl>-1?p.slice(nl+1):p;
 return `<div class="code"><div class="code-h"><span>${esc(lang||"code")}</span><button type="button" data-codecopy>Copy</button></div><pre><code>${highlight(code.replace(/\n$/,""),lang)}</code></pre></div>`;
}).join("");
function clean(t){
 t=String(t||"").replace(/<\|[^|]*\|>/g,"").replace(/^\s*(Phobos|Assistant)\s*:\s*/i,"");
 const cut=t.search(/\n\s*(User|Human|Assistant|Phobos)\s*:/i);if(cut>0)t=t.slice(0,cut);
 return t.replace(/\n{3,}/g,"\n\n").trimEnd();
}

// ================= talking to Phobos (Pollinations) =================
function streamOnce(msgs,onText,attempt){
 return new Promise((resolve,reject)=>{
  const ctrl=new AbortController();let raw="",all="",done=false,idle;
  const finish=err=>{if(done)return;done=true;clearTimeout(idle);stopFn=null;if(err){if(raw)err.partial=raw;reject(err)}else resolve(raw)};
  const bump=()=>{clearTimeout(idle);idle=setTimeout(()=>{ctrl.abort();finish(Object.assign(new Error("timeout"),{kind:"timeout"}))},raw?30000:40000)};
  stopFn=()=>{ctrl.abort();finish(Object.assign(new Error("stopped"),{kind:"stopped"}))};
  bump();
  (async()=>{
   try{
    const headers={"Content-Type":"application/json"};if(KEY)headers.Authorization="Bearer "+KEY;
    const r=await fetch(TEXT_API,{method:"POST",headers,signal:ctrl.signal,
     body:JSON.stringify({model:attempt===1?"openai":"openai-fast",messages:msgs,stream:true})});
    if(r.status===402||r.status===429){
     let wait=0;try{const m=(await r.text()).match(/Retry after (\d+)s/i);if(m)wait=+m[1]}catch{}
     return finish(Object.assign(new Error("cooldown"),{kind:wait?"cooldown":"busy",wait}));
    }
    if(!r.ok)return finish(Object.assign(new Error("HTTP "+r.status),{kind:"server"}));
    const rd=r.body.getReader(),dec=new TextDecoder();let buf="";
    while(!done){
     const {done:end,value}=await rd.read();if(end)break;bump();
     const chunk=dec.decode(value,{stream:true});all+=chunk;buf+=chunk;
     let i;
     while((i=buf.indexOf("\n"))>=0){
      const line=buf.slice(0,i).trim();buf=buf.slice(i+1);
      if(!line.startsWith("data:"))continue;
      const d=line.slice(5).trim();if(!d||d==="[DONE]")continue;
      try{const t=JSON.parse(d).choices?.[0]?.delta?.content;if(t){raw+=t;onText(raw)}}catch{}
     }
    }
    if(!raw){try{const c=JSON.parse(all).choices?.[0]?.message?.content;if(c){raw=c;onText(raw)}}catch{}}
    if(!raw)return finish(Object.assign(new Error("empty"),{kind:"empty"}));
    finish(null);
   }catch(e){finish(Object.assign(new Error("offline"),{kind:e?.name==="AbortError"?"stopped":"offline"}))}
  })();
 });
}
// Waits with a visible countdown. Stop cancels the wait.
let lastAnswerAt=0;
function waitFor(sec,onWait){
 return new Promise((res,rej)=>{
  let left=Math.ceil(sec);onWait(left);
  const iv=setInterval(()=>{left--;if(left<=0){clearInterval(iv);stopFn=null;res()}else onWait(left)},1000);
  stopFn=()=>{clearInterval(iv);stopFn=null;rej(Object.assign(new Error("stopped"),{kind:"stopped"}))};
 });
}
// Tries again after hiccups, and waits out the free-plan cooldown instead of failing.
async function streamChat(msgs,onText,onWait){
 const gap=FREE_GAP-(Date.now()-lastAnswerAt);
 if(gap>1000)await waitFor(gap/1000,onWait);
 let last,cooldowns=0;
 for(let a=0;a<3;a++){
  try{const out=await streamOnce(msgs,onText,a);lastAnswerAt=Date.now();return out}
  catch(e){
   last=e;if(e.kind==="stopped"||e.partial)throw e;
   if(e.kind==="cooldown"&&cooldowns<2&&e.wait<=90){cooldowns++;a--;await waitFor(e.wait+1,onWait);continue}
   if(a<2)await sleep(e.kind==="busy"?2500*(a+1):1200);
  }
 }
 throw last;
}
async function shrinkImage(src){
 try{
  const im=new Image();im.src=src;await im.decode();
  const k=Math.min(1,1024/Math.max(im.naturalWidth,im.naturalHeight));
  const c=document.createElement("canvas");c.width=Math.round(im.naturalWidth*k);c.height=Math.round(im.naturalHeight*k);
  c.getContext("2d").drawImage(im,0,0,c.width,c.height);
  return c.toDataURL("image/jpeg",0.86);
 }catch{return src}
}
async function makeImage(prompt){
 for(let a=0;a<2;a++){
  const ctrl=new AbortController();let timer;
  const guard=new Promise((_,rej)=>{stopFn=()=>{ctrl.abort();rej(Object.assign(new Error("stopped"),{kind:"stopped"}))};timer=setTimeout(()=>{ctrl.abort();rej(Object.assign(new Error("timeout"),{kind:"timeout"}))},90000)});
  guard.catch(()=>{});
  const job=(async()=>{
   const url=IMAGE_API+encodeURIComponent(prompt.slice(0,500))+"?width=1024&height=1024&nologo=true&safe=true&seed="+Math.floor(Math.random()*1e9)+(KEY?"&key="+encodeURIComponent(KEY):"");
   const r=await fetch(url,{signal:ctrl.signal});
   if(r.status===429||r.status===402)throw Object.assign(new Error("busy"),{kind:"busy"});
   if(!r.ok)throw Object.assign(new Error("HTTP "+r.status),{kind:"server"});
   const b=await r.blob();
   if(!b.type.startsWith("image/"))throw Object.assign(new Error("not an image"),{kind:"server"});
   return await new Promise((res,rej)=>{const fr=new FileReader();fr.onload=()=>res(fr.result);fr.onerror=()=>rej(new Error("read"));fr.readAsDataURL(b)});
  })();
  job.catch(()=>{});
  try{return await shrinkImage(await Promise.race([job,guard]))}
  catch(e){if(e.kind==="stopped"||a===1)throw e.kind?e:Object.assign(e,{kind:"offline"});await sleep(e.kind==="busy"?8000:2000)}
  finally{clearTimeout(timer);stopFn=null}
 }
}

// ================= chat =================
const IMG_RE=/^(please\s+)?(can you\s+)?(generate|create|make|draw|paint|design)\s+(me\s+)?(an?\s+)?(image|picture|photo|drawing|painting|art|artwork|logo|icon)\b/i;
const EDIT_RE=/^(make|change|add|now|but|turn|give|put|remove|try|redo|do it|can you make)\b|\b(instead|again|bigger|smaller|darker|brighter|more|less|cuter|realistic|cartoon)\b/i;
const cleanImgPrompt=t=>t.replace(IMG_RE,"").replace(/^\s*(of|showing|with|for)\s+/i,"").trim()||t;

async function typeOut(m,text){
 const w=text.split(/(\s+)/);let s="";
 for(let i=0;i<w.length;i++){s+=w[i];m.content=s;if(i%4===0){paintLast(m);await sleep(14)}}
 m.content=text;
}
async function send(text,opt={}){
 text=String(text||"").trim();if(!text||busy)return;
 const prev=cur?.messages[cur.messages.length-1];
 let tool=opt.tool||((imgMode||IMG_RE.test(text))?"image":null),imgPrompt=opt.imgPrompt||null;
 if(!tool&&prev?.image&&prev.alt&&text.length<140&&EDIT_RE.test(text)){tool="image";imgPrompt=`${prev.alt}, ${text}`}
 if(!cur){cur={id:uid(),title:text.slice(0,50),messages:[]};chats.unshift(cur)}
 const um={role:"user",content:text};if(tool)um.tool=tool;if(imgPrompt)um.imgPrompt=imgPrompt;
 cur.messages.push(um);
 const bot={role:"assistant",content:""};cur.messages.push(bot);
 $("#input").value="";grow();setBusy(true);saveChats();renderList();renderChat();closeSide();
 try{
  const quick=!tool&&quickReply(text);
  if(quick)await typeOut(bot,quick);
  else if(tool==="image"){
   need(IMAGE_COST);
   bot.status="Creating your image…";paintLast(bot);
   const p=imgPrompt||cleanImgPrompt(text);
   bot.image=await makeImage(p);bot.alt=p;bot.status="";
   bot.content=imgPrompt?"Here's the new version! Want any other changes? 🎨":`Here's your image of **${p.replace(/\*/g,"")}**. Want changes? Just tell me, like "make it blue". 🎨`;
   spend(IMAGE_COST);setImgMode(false);
  }else{
   const m=model();need(m.cost);
   bot.status=m.deep?"Thinking…":"";paintLast(bot);
   const history=cur.messages.slice(0,-1).filter(x=>x.content).slice(-14).map(x=>({role:x.role,content:x.content}));
   await streamChat([{role:"system",content:systemPrompt(m)},...EXAMPLES,...history],
    raw=>{bot.status="";bot.content=clean(raw);paintLast(bot)},
    sec=>{bot.status=`Phobos is catching its breath… ready in ${sec}s ⏳`;paintLast(bot)});
   spend(m.cost);
  }
 }catch(e){
  bot.status="";
  if(e.partial)bot.content=clean(e.partial);
  const k=e.kind;
  if(k==="credits"){bot.content=`You've used today's credits. They refill at midnight. 🌙\n\nWant more? **Pro** gives you 1,000 credits a day, and **Ultra** is unlimited.`;bot.upgrade=true}
  else if(k==="stopped"){if(!bot.content)bot.content="*(Stopped)*"}
  else if(!bot.content){
   bot.content={cooldown:"Phobos needs a short break on the free plan. Wait about a minute, then press **Retry**.",busy:"Phobos is very busy right now. 😅 Wait a few seconds, then press **Retry**.",timeout:"Phobos took too long to answer. Press **Retry** to try again.",offline:"I couldn't connect. Check your internet connection, then press **Retry**.",empty:"Phobos didn't send an answer. Press **Retry** to try again."}[k]||"Something went wrong. Press **Retry** to try again.";
   bot.failed=true;
  }
 }
 bot.content=clean(bot.content);
 setBusy(false);saveChats();renderChat();
}
function retry(){
 if(busy||!cur)return;
 const msgs=cur.messages;msgs.pop();const u=msgs.pop();
 if(u)send(u.content,{tool:u.tool,imgPrompt:u.imgPrompt});
}

// ================= read aloud =================
let speakingBtn=null;
function speak(i,btn){
 const synth=window.speechSynthesis;
 if(speakingBtn){synth.cancel();const was=speakingBtn;speakingBtn.textContent="Read aloud";speakingBtn=null;if(was===btn)return}
 const text=String(cur?.messages[i]?.content||"").replace(/```[\s\S]*?```/g," (code example) ").replace(/[*#`>|_]/g,"").replace(/\[([^\]]+)\]\([^)]+\)/g,"$1").replace(/:\w+:/g,"");
 if(!text.trim())return;
 const u=new SpeechSynthesisUtterance(text);
 const v=synth.getVoices().find(v=>/en(-|_)US/i.test(v.lang)&&/natural|google|samantha|aria|jenny/i.test(v.name))||synth.getVoices().find(v=>/^en/i.test(v.lang));
 if(v)u.voice=v;u.rate=1.02;
 u.onend=u.onerror=()=>{if(speakingBtn===btn){btn.textContent="Read aloud";speakingBtn=null}};
 speakingBtn=btn;btn.textContent="Stop reading";synth.speak(u);
}

// ================= voice typing =================
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
let rec=null;
function toggleMic(){
 if(rec){rec.stop();return}
 rec=new SR();rec.lang=navigator.language||"en-US";rec.interimResults=true;rec.continuous=false;
 const box=$("#input"),before=box.value?box.value.replace(/\s*$/," "):"";
 rec.onresult=e=>{let t="";for(const r of e.results)t+=r[0].transcript;box.value=before+t;grow()};
 rec.onerror=e=>{if(e.error==="not-allowed")toast("Allow the microphone to use voice typing");else if(e.error!=="aborted"&&e.error!=="no-speech")toast("Voice typing stopped")};
 rec.onend=()=>{rec=null;$("#mic").classList.remove("on");$("#mic").setAttribute("aria-label","Voice typing")};
 try{rec.start();$("#mic").classList.add("on");$("#mic").setAttribute("aria-label","Stop voice typing")}catch{rec=null}
}
if(SR){$("#mic").hidden=false;$("#mic").onclick=toggleMic}

// ================= rendering =================
function renderList(){
 const q=$("#chatSearch").value.trim().toLowerCase();
 const shown=q?chats.filter(c=>c.title.toLowerCase().includes(q)||c.messages.some(m=>String(m.content).toLowerCase().includes(q))):chats;
 $("#list").innerHTML=shown.length?shown.map(c=>`<div class="item${c===cur?" on":""}" data-id="${esc(c.id)}"><span>${esc(c.title)}</span><button class="x" data-del="${esc(c.id)}" aria-label="Delete chat"><svg><use href="#i-x"/></svg></button></div>`).join("")
  :`<p class="lab" style="padding:4px 10px">${q?"No chats found":"No chats yet"}</p>`;
}
function msgHTML(m,i,last){
 if(m.role==="user"){
  const canEdit=!busy&&cur&&i===cur.messages.length-2;
  return `<div class="msg user${canEdit?" edit":""}"><div class="ubody"><div class="bub">${esc(m.content)}</div>${canEdit?`<div class="acts" style="justify-content:flex-end"><button data-edit>Edit</button></div>`:""}</div></div>`;
 }
 const live=last&&busy;
 const body=m.status?`<span class="status">${esc(m.status)}</span>`:md(m.content);
 const okImg=m.image&&/^(data:image\/|https:\/\/)/.test(m.image);
 const img=okImg?`<figure class="gen"><img src="${esc(m.image)}" alt="${esc(m.alt||"Image made by Phobos")}"></figure>`:m.imgGone?`<p class="status">(This image was removed to save space.)</p>`:"";
 const acts=live?"":`<div class="acts"><button data-copy="${i}">Copy</button>${"speechSynthesis" in window?`<button data-speak="${i}">Read aloud</button>`:""}${okImg?`<a href="${esc(m.image)}" download="orthosie-image.jpg">Download</a>`:""}${last?`<button data-retry>Retry</button>`:""}${m.upgrade&&last?`<button data-open="plans">See plans</button>`:""}</div>`;
 return `<div class="msg ai"><svg><use href="#logo"/></svg><div class="body"><div class="bub${live?" typing":""}">${body}</div>${img}${acts}</div></div>`;
}
function renderChat(){
 const ms=cur?cur.messages:[];
 if(!ms.length){
  const pick=[...SUGGESTIONS].sort(()=>Math.random()-.5).slice(0,4);
  $("#msgs").innerHTML=`<div class="hero"><svg><use href="#logo"/></svg><h1>${firstName()?`${greeting()}, ${esc(firstName())}`:"What can I help with?"}</h1><div class="chips">${pick.map(s=>`<button class="chip" data-sug="${esc(s.q)}" data-img="${s.img?1:""}">${esc(s.t)}<small>${esc(s.s)}</small></button>`).join("")}</div></div>`;
 }else $("#msgs").innerHTML=ms.map((m,i)=>msgHTML(m,i,i===ms.length-1)).join("");
 const s=$("#scroll");s.scrollTop=s.scrollHeight;
 document.title=cur?`${cur.title} – Orthosie AI`:"Orthosie AI – Free AI Assistant";
}
function paintLast(m){
 const el=$("#msgs").lastElementChild;
 if(!el||!el.classList.contains("ai")){renderChat();return}
 const b=el.querySelector(".bub");
 b.innerHTML=m.status?`<span class="status">${esc(m.status)}</span>`:md(m.content);
 b.classList.add("typing");
 const s=$("#scroll");if(s.scrollHeight-s.scrollTop-s.clientHeight<220)s.scrollTop=s.scrollHeight;
}
function renderPicker(){
 const m=model();
 $("#pick").innerHTML=`${esc(m.name)}<svg class="i" style="width:16px;height:16px;color:var(--mute)"><use href="#i-down"/></svg>`;
 $("#pop").innerHTML=MODELS.map(x=>`<button class="opt${x.id===m.id?" on":""}" data-model="${x.id}" role="menuitem"><div><b>${esc(x.name)}${x.isNew?'<span class="tag">NEW</span>':""}</b><span>${esc(x.desc)} ${x.cost} credits per message.</span></div><svg class="i ck"><use href="#i-check"/></svg></button>`).join("");
}
const initials=n=>esc(String(n||"?").trim().split(/\s+/).map(w=>w[0]).join("").slice(0,2).toUpperCase());
const planName=()=>(PLANS.find(p=>p.id===(user?.plan||"free"))||PLANS[0]).name;
function renderAccount(){
 $("#acct").innerHTML=user?`<button class="sbtn acct" data-open="settings"><span class="av">${initials(user.name)}</span><span>${esc(user.name)}<small>${esc(planName())}</small></span></button>`:"";
 $("#topAuth").innerHTML=user?"":`<button class="btn" data-auth="login">Log in</button><button class="btn pri" data-auth="signup">Sign up</button>`;
 $("#adminBtn").hidden=!admin.unlocked;
 const b=CONFIG.announcement||admin.banner;$("#banner").hidden=!b;$("#banner").textContent=b||"";
 renderCredits();
}
function renderAll(){renderList();renderAccount();renderPicker();renderChat()}

// ================= input =================
function grow(){const t=$("#input");t.style.height="auto";t.style.height=Math.min(t.scrollHeight,220)+"px";if(!busy)$("#send").disabled=!t.value.trim()}
function setBusy(v){
 busy=v;const b=$("#send");
 b.innerHTML=`<svg><use href="#i-${v?"stop":"up"}"/></svg>`;b.setAttribute("aria-label",v?"Stop":"Send");
 b.disabled=v?false:!$("#input").value.trim();
}
function setImgMode(on){
 imgMode=on;const t=$("#imgTool");t.classList.toggle("on",on);t.setAttribute("aria-pressed",on);
 $("#input").placeholder=on?"Describe the image you want":"Ask Phobos anything";renderCredits();
}
$("#input").addEventListener("input",grow);
$("#input").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&S.enter&&!e.isComposing){e.preventDefault();if(!busy)send($("#input").value)}});
$("#form").addEventListener("submit",e=>{e.preventDefault();if(busy)stopFn?.();else send($("#input").value)});
$("#imgTool").onclick=()=>{setImgMode(!imgMode);$("#input").focus()};
$("#newChat").onclick=()=>{if(busy)return;cur=null;setImgMode(false);renderList();renderChat();closeSide();$("#input").focus()};
$("#chatSearch").addEventListener("input",renderList);
$("#list").onclick=e=>{
 if(busy)return;
 const del=e.target.closest("[data-del]")?.dataset.del;
 if(del){chats=chats.filter(c=>c.id!==del);if(cur?.id===del)cur=null;saveChats();renderList();renderChat();toast("Chat deleted");return}
 const it=e.target.closest(".item");if(it){cur=chats.find(c=>c.id===it.dataset.id)||null;renderList();renderChat();closeSide()}
};
$("#msgs").onclick=async e=>{
 const cc=e.target.closest("[data-codecopy]");
 if(cc){try{await navigator.clipboard.writeText(cc.closest(".code").querySelector("code").innerText);cc.textContent="Copied!";setTimeout(()=>cc.textContent="Copy",1500)}catch{toast("Couldn't copy")}return}
 const cp=e.target.closest("[data-copy]");
 if(cp){try{await navigator.clipboard.writeText(cur.messages[+cp.dataset.copy].content);toast("Copied")}catch{toast("Couldn't copy")}return}
 const sp=e.target.closest("[data-speak]");
 if(sp){speak(+sp.dataset.speak,sp);return}
 if(e.target.closest("[data-retry]")){retry();return}
 if(e.target.closest("[data-edit]")&&!busy&&cur){
  const msgs=cur.messages;msgs.pop();const u=msgs.pop();
  if(!msgs.length){chats=chats.filter(c=>c!==cur);cur=null}
  saveChats();renderList();renderChat();
  if(u){$("#input").value=u.content;grow();$("#input").focus();if(u.tool==="image"&&!u.imgPrompt)setImgMode(true)}
  return;
 }
 const sg=e.target.closest("[data-sug]");
 if(sg){if(sg.dataset.img)setImgMode(true);send(sg.dataset.sug)}
};
// model picker
$("#pick").onclick=e=>{e.stopPropagation();const p=$("#pop");p.hidden=!p.hidden;$("#pick").setAttribute("aria-expanded",!p.hidden)};
$("#pop").onclick=e=>{const o=e.target.closest("[data-model]");if(!o)return;S.model=o.dataset.model;saveS();renderPicker();renderCredits();$("#pop").hidden=true;toast(`Switched to ${model().name}`)};
document.addEventListener("click",e=>{if(!e.target.closest(".picker"))$("#pop").hidden=true});
// sidebar on phones
function closeSide(){$("#side").classList.remove("open");$("#scrim").hidden=true}
$("#menu").onclick=()=>{$("#side").classList.add("open");$("#scrim").hidden=false};
$("#scrim").onclick=closeSide;

// ================= pop-up windows =================
function openModal(n){
 closeModals();closeSide();
 if(n==="plans")renderPlans();
 if(n==="settings")renderSettings();
 if(n==="admin")renderAdmin();
 $("#m-"+n).hidden=false;
}
function closeModals(){document.querySelectorAll(".modal").forEach(m=>m.hidden=true)}
document.addEventListener("click",e=>{
 const o=e.target.closest("[data-open]");if(o){openModal(o.dataset.open);return}
 const a=e.target.closest("[data-auth]");if(a){openAuth(a.dataset.auth);return}
 if(e.target.closest("[data-close]")||e.target.classList.contains("modal"))closeModals();
});
document.addEventListener("keydown",e=>{if(e.key==="Escape"){closeModals();closeSide();$("#pop").hidden=true}});

function renderPlans(){
 const mine=user?.plan||"free";
 $("#planList").innerHTML=PLANS.map(p=>`<div class="plan${p.hot?" hot":""}"><div><b style="font-size:17px">${p.name}</b>${p.hot?'<span class="tag">POPULAR</span>':""}</div><div class="price">${p.price} <small>${p.per}</small></div><ul>${p.feats.map(f=>`<li><svg><use href="#i-check"/></svg>${esc(f)}</li>`).join("")}</ul>${p.id===mine?`<button class="btn" disabled>Your plan</button>`:p.id==="free"?`<button class="btn" disabled>Included</button>`:`<button class="btn${p.hot?" pri":""}" data-buy="${p.id}">Get ${p.name}</button>`}</div>`).join("");
}
$("#planList").onclick=e=>{
 const b=e.target.closest("[data-buy]");if(!b)return;
 if(!user){openAuth("signup");toast("Create a free account first");return}
 const url=CONFIG.payLinks[b.dataset.buy];
 if(url&&url.startsWith("https://"))window.open(url,"_blank","noopener");else toast("Paid plans are coming soon!");
};

function applySettings(){
 const r=document.documentElement;
 if(S.theme==="system")delete r.dataset.theme;else r.dataset.theme=S.theme;
 r.style.setProperty("--fs",S.size);
}
function renderSettings(){
 $("#setAccount").innerHTML=user
  ?`<div class="srow"><div class="t"><b>${esc(user.name)}</b><span>${esc(user.email)} · ${esc(planName())} plan</span></div><button class="btn" id="logout">Log out</button></div>`
  :`<div class="srow"><div class="t"><b>Not signed in</b><span>Create a free account to save your name and plan</span></div><button class="btn pri" data-auth="signup">Sign up</button></div>`;
 $("#sTheme").value=S.theme;$("#sSize").value=S.size;$("#sLength").value=S.length;$("#sEnter").checked=S.enter;$("#sCustom").value=S.custom;
}
for(const [id,key,ev] of [["#sTheme","theme","change"],["#sSize","size","change"],["#sLength","length","change"],["#sEnter","enter","change"],["#sCustom","custom","input"]])
 $(id).addEventListener(ev,e=>{S[key]=e.target.type==="checkbox"?e.target.checked:e.target.value;saveS();applySettings()});
$("#sExport").onclick=async()=>{const t=chats.map(c=>`# ${c.title}\n\n`+c.messages.map(m=>`${m.role==="user"?"You":"Phobos"}: ${m.content}`).join("\n\n")).join("\n\n---\n\n");try{await navigator.clipboard.writeText(t||"No chats yet.");toast("Chats copied")}catch{toast("Couldn't copy")}};
$("#sClear").onclick=()=>{if(busy||!confirm("Delete all chats? This can't be undone."))return;chats=[];cur=null;saveChats();renderList();renderChat();toast("All chats deleted")};
document.addEventListener("click",e=>{if(e.target.closest("#logout")){user=null;store.del("user");admin.unlocked=false;store.set("admin",admin);closeModals();renderAll();toast("Logged out")}});

// ================= accounts (saved on this browser only) =================
function openAuth(m){
 authMode=m;const su=m==="signup";
 $("#authTitle").textContent=su?"Create your account":"Welcome back";
 $("#authSub").textContent=su?"Free forever. No credit card needed.":"Log in to continue.";
 $("#nameRow").hidden=!su;$("#authGo").textContent=su?"Sign up":"Log in";
 $("#swText").textContent=su?"Already have an account?":"New here?";$("#swBtn").textContent=su?"Log in":"Sign up";
 $("#aPass").autocomplete=su?"new-password":"current-password";
 closeModals();$("#m-auth").hidden=false;setTimeout(()=>(su?$("#aName"):$("#aEmail")).focus(),30);
}
$("#swBtn").onclick=()=>openAuth(authMode==="signup"?"login":"signup");
$("#authForm").onsubmit=async e=>{
 e.preventDefault();
 const email=$("#aEmail").value.trim().toLowerCase();
 const owner=await isAdminCode($("#aPass").value);
 const saved=store.get("profile",null),same=saved&&saved.email===email;
 let name=$("#aName").value.trim();
 if(authMode==="login"||!name)name=same?saved.name:email.split("@")[0];
 let plan=same&&saved.plan?saved.plan:"free";
 if(owner){plan="ultra";admin.unlocked=true;store.set("admin",admin)}
 user={name,email,plan};store.set("user",user);store.set("profile",user);   // the password is never saved
 $("#authForm").reset();closeModals();renderAll();
 toast(owner?`Welcome back, ${name}! Admin and Ultra are on. 👑`:`Welcome, ${name}!`);
};

// ================= admin =================
function renderAdmin(){
 $("#adminLock").hidden=admin.unlocked;$("#adminPanel").hidden=!admin.unlocked;
 if(!admin.unlocked){setTimeout(()=>$("#adminCode").focus(),30);return}
 const msgs=chats.reduce((n,c)=>n+c.messages.length,0),imgs=chats.reduce((n,c)=>n+c.messages.filter(m=>m.image).length,0);
 const left=creditsLeft();
 $("#adminStats").innerHTML=[[chats.length,"Chats"],[msgs,"Messages"],[imgs,"Images"],[left===Infinity?"∞":left,"Credits left"],[model().name,"Model"],[user?planName():"None","Plan"]]
  .map(([v,l])=>`<div class="stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("");
 $("#aPlan").value=user?.plan||"free";$("#aBanner").value=admin.banner||"";
}
$("#adminLock").onsubmit=async e=>{e.preventDefault();if(await isAdminCode($("#adminCode").value)){admin.unlocked=true;store.set("admin",admin);$("#adminCode").value="";renderAccount();renderAdmin();toast("Admin unlocked")}else toast("Wrong code")};
$("#aPlan").onchange=e=>{if(!user){toast("Sign up first");e.target.value="free";openAuth("signup");return}user.plan=e.target.value;store.set("user",user);store.set("profile",user);renderAccount();renderAdmin();toast(`Plan set to ${planName()}`)};
$("#aCredits").onclick=()=>{store.del("credits");renderCredits();renderAdmin();toast("Credits refilled")};
$("#aBanner").oninput=e=>{admin.banner=e.target.value.slice(0,140);store.set("admin",admin);renderAccount()};
$("#aReset").onclick=()=>{if(!confirm("Reset everything on this browser? Chats, settings and account will be deleted."))return;["chats","settings","user","profile","admin","credits"].forEach(k=>store.del(k));location.reload()};
$("#aLock").onclick=()=>{admin.unlocked=false;store.set("admin",admin);closeModals();renderAccount();toast("Admin locked")};

// ================= install as an app =================
let installEvt=null;
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();installEvt=e;$("#installBtn").hidden=false});
$("#installBtn").onclick=async()=>{if(!installEvt)return;installEvt.prompt();const r=await installEvt.userChoice.catch(()=>null);if(r?.outcome==="accepted"){$("#installBtn").hidden=true;toast("Orthosie is installed!")}installEvt=null};
if("serviceWorker" in navigator&&location.protocol==="https:")navigator.serviceWorker.register("sw.js").catch(()=>{});

// ================= start =================
applySettings();renderAll();setBusy(false);
})();
