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
 pollinationsKey:"",
 // Your OWN Phobos servers on Hugging Face. When these are filled in, Pollinations is not used at all.
 phobosServer:"https://orthosie-ai.fayyadhlaith.workers.dev",   // like "https://yourname-phobos.hf.space"
 imageServer:"https://orthosie-ai.fayyadhlaith.workers.dev"  // your own Cloudflare server (FLUX pictures)
};
const MODELS=[
 {id:"auto",name:"Phobos Auto",desc:"Picks the best brain for each message: fast for chat, deep for hard problems, coder for code, vision for photos.",cost:2,auto:true,isNew:true},
 {id:"phobos-1.2",name:"Phobos 1.2",desc:"Fast and smart for everyday questions, homework, writing and code.",cost:2,mode:"fast"},
 {id:"phobos-1.3",name:"Phobos 1.3",desc:"Deep thinking. Plans step by step and double-checks. Best for hard problems.",cost:4,deep:true,mode:"deep"},
 {id:"phobos-code",name:"Phobos Code",desc:"A brain made for programming: Roblox Luau, JavaScript, Python and more.",cost:3,mode:"code"}
]
const LIMITS={free:100,pro:1000,ultra:Infinity};
const IMAGE_COST=5,HD_COST=15;
const imgCost=()=>S.imgHD?HD_COST:IMAGE_COST;
const PLANS=[
 {id:"free",name:"Free",price:"$0",per:"forever",feats:["100 credits every day","Phobos 1.2 and Phobos 1.3","Create images","Saved chat history"]},
 {id:"pro",name:"Pro",price:"$5",per:"/ month",hot:true,feats:["Everything in Free","1,000 credits every day","Use Phobos 1.3 all day","Priority support"]},
 {id:"ultra",name:"Ultra",price:"$10",per:"/ month",feats:["Everything in Pro","Unlimited credits","Early access to new models","Ultra badge"]}
];
const KEY=/^pk_/.test(CONFIG.pollinationsKey)?CONFIG.pollinationsKey:"";
const OWN=CONFIG.phobosServer.replace(/\/+$/,""),OWN_IMG=CONFIG.imageServer.replace(/\/+$/,"");
let curProvider=null;
const TEXT_API=OWN?OWN+"/chat":KEY?"https://gen.pollinations.ai/v1/chat/completions":"https://text.pollinations.ai/openai";
const IMAGE_API=KEY?"https://gen.pollinations.ai/image/":"https://image.pollinations.ai/prompt/";
const FREE_GAP=OWN||KEY?0:46000;   // without a key, Pollinations allows 1 answer every 45 seconds
const SUGGESTIONS=[
 {t:"Help with homework",s:"Solve 3x + 7 = 22 step by step",q:"Solve 3x + 7 = 22 step by step"},
 {t:"Write a Roblox script",s:"that gives players coins every minute",q:"Write a Roblox script that gives players coins every minute"},
 {t:"Explain something",s:"How do black holes work?",q:"How do black holes work?"},
 {t:"Create an image",s:"of a cute robot reading a book",q:"a cute robot reading a book",img:true},
 {t:"Brainstorm",s:"5 ideas for a new Roblox game",q:"Give me 5 ideas for a new Roblox game"},
 {t:"Write a story",s:"about a dragon who is afraid of fire",q:"Write a short story about a dragon who is afraid of fire"},
 {t:"Learn to code",s:"What is a function in JavaScript?",q:"What is a function in JavaScript? Show a simple example."},
 {t:"Quiz me",s:"5 questions about the solar system",q:"Quiz me with 5 questions about the solar system, one at a time"},
 {t:"Play a game",s:"Rock, paper, scissors, riddles and more",q:"play a game"},
 {t:"Fun fact",s:"Tell me something amazing",q:"tell me a fun fact"},
 {t:"Create an image",s:"of a blocky castle on a floating island",q:"a blocky castle on a floating island",img:true},
 {t:"Fix my code",s:"Why does my Roblox script say nil?",q:"My Roblox script says 'attempt to index nil'. What does that mean and how do I fix it?"},
 {t:"Make a plan",s:"a study schedule for a test on Friday",q:"Help me make a study plan for a test on Friday"},
 {t:"Would you rather",s:"a fun question to get started",q:"would you rather"},
 {t:"Create an image",s:"of a cat astronaut in pixel art",q:"a cat astronaut, pixel art",img:true},
 {t:"Explain something",s:"Why is the sky blue?",q:"Why is the sky blue?"}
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
function toast(t,action){
 const el=$("#toast");el.textContent=t;
 if(action){const b=document.createElement("button");b.className="tact";b.textContent=action[0];b.onclick=()=>{el.hidden=true;action[1]()};el.append(b)}
 el.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>el.hidden=true,action?5000:2400);
}
async function sha256(t){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(t));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
async function isAdminCode(t){try{return (await sha256(String(t)))===CONFIG.adminHash}catch{return false}}

// Hard reset: clear data saved by the old version of Orthosie.
try{if(!store.get("v2",false)){Object.keys(localStorage).filter(k=>k.startsWith("orthosie-")).forEach(k=>localStorage.removeItem(k));store.set("v2",true)}}catch{}

// ================= state =================
const DEFAULTS={webSearch:"auto",theme:"system",size:"16px",length:"normal",enter:true,custom:"",model:"auto",imgStyle:"auto",imgSize:"square",persona:"default"};
let S={...DEFAULTS,...store.get("settings",{})};
if(!MODELS.some(m=>m.id===S.model))S.model=DEFAULTS.model;
let chats=store.get("chats",[]),user=store.get("user",null),admin=store.get("admin",{unlocked:false,banner:""});
let cur=null,busy=false,imgMode=false,stopFn=null,authMode="signup";
const saveS=()=>store.set("settings",S);
const model=()=>MODELS.find(m=>m.id===S.model)||MODELS[0];
// smart router: picks the best brain for each message
const CODE_Q=/```|\b(code|script|function|bug|debug|error|syntax|compile|luau?|javascript|typescript|python|java|c\+\+|c#|html|css|sql|regex|api|json|roblox studio|remoteevent|datastore|module ?script|local script)\b/i;
const HARD_Q=/\b(prove|proof|step by step|explain (why|how) .{20,}|analy[sz]e|compare .{3,} (and|vs\.?|versus)|plan|strategy|essay|derive|calculate .{10,}|word problem|riddle|logic|puzzle|optimi[sz]e)\b/i;
let routeLabel="",curMode="fast";
function routeModel(text,hasImg){
 const m=model();
 if(m.custom)return m;
 if(hasImg)return {...MODELS[0],mode:"vision",cost:3,via:"Vision"};
 if(!m.auto)return m;   // a model the user picked (including their own providers)
 if(CODE_Q.test(text))return {...MODELS[3],via:"Code"};
 if(HARD_Q.test(text)||text.length>700)return {...MODELS[2],via:"Deep"};
 return {...MODELS[1],via:"Fast"};
}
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
// ================= languages =================
const LANGS=[["auto","Auto-detect",""],["en","English","en-US"],["ar","العربية (Arabic)","ar-SA"],["es","Español (Spanish)","es-ES"],["fr","Français (French)","fr-FR"],["de","Deutsch (German)","de-DE"],["tr","Türkçe (Turkish)","tr-TR"],["hi","हिन्दी (Hindi)","hi-IN"],["zh","中文 (Chinese)","zh-CN"],["ja","日本語 (Japanese)","ja-JP"],["ko","한국어 (Korean)","ko-KR"]];
const LANG_NAME={en:"English",ar:"Arabic",es:"Spanish",fr:"French",de:"German",tr:"Turkish",hi:"Hindi",zh:"Chinese",ja:"Japanese",ko:"Korean"};
// guesses the language of a piece of text (good enough for voices and right-to-left text)
function detectLang(t){
 t=String(t||"");
 if(/[؀-ۿ]/.test(t))return "ar";
 if(/[ऀ-ॿ]/.test(t))return "hi";
 if(/[぀-ヿ]/.test(t))return "ja";
 if(/[가-힯]/.test(t))return "ko";
 if(/[一-鿿]/.test(t))return "zh";
 const w=" "+t.toLowerCase().replace(/[^a-zà-ÿğışçöü ]/g," ")+" ",c=r=>(w.match(r)||[]).length;
 const sc={es:c(/ (el|los|las|que|por|para|una|está|cómo|qué|hola|gracias|yo|pero) /g),fr:c(/ (le|les|des|est|une|pour|avec|bonjour|merci|je|vous|pas|que) /g),de:c(/ (der|die|das|und|ist|nicht|ich|du|mit|ein|eine|hallo|danke|wie) /g),tr:c(/ (ve|bir|bu|ne|nasıl|için|merhaba|teşekkürler|ben|sen|değil|mi|var) /g),en:c(/ (the|and|is|are|you|what|how|to|of|i|it|my|can) /g)};
 const best=Object.entries(sc).sort((a,b)=>b[1]-a[1])[0];
 return best[1]>=2?best[0]:"en";
}
const userLang=()=>S.lang&&S.lang!=="auto"?S.lang:null;
function langRule(){
 const L=userLang();
 const code="\n- Code, terminal commands, file names and programming keywords always stay in proper programming syntax (English keywords), whatever the language; only the explanations and code comments are translated.";
 return L&&L!=="en"
  ? `\n\nLANGUAGE: Always reply in ${LANG_NAME[L]}, even if the user writes in another language (unless they ask you to translate or to switch).${code}`
  : L==="en"?`\n\nLANGUAGE: Always reply in English unless the user asks you to translate.${code}`
  : `\n\nLANGUAGE: Reply in the same language the user writes their latest message in (English, Arabic, Spanish, French, German, Turkish, Hindi, Chinese, Japanese, Korean or any other). If they switch languages, switch with them. Translate accurately when asked, keeping names and meaning.${code}`;
}
function systemPrompt(m){
 const today=new Date().toLocaleDateString("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"});
 const len={
  short:"Keep answers short: 1 to 4 sentences, unless the user needs steps or code.",
  normal:"Give full, detailed answers. For real questions, aim for several well-organized paragraphs or sections (roughly 150 to 400 words): the direct answer, a clear explanation of why or how, a concrete example, and a helpful tip or common mistake. Keep greetings and simple facts short.",
  long:"Give very thorough, in-depth answers (roughly 400 to 800 words for real questions): the direct answer, a step-by-step explanation, at least one worked example, common mistakes, extra tips, and a short summary at the end. Use headings to organize long answers."
 }[S.length]||"";
 let p=`You are Phobos, the AI assistant in Orthosie AI. You are warm, friendly and genuinely helpful, like a patient friend who explains things really well. Today is ${today}.

How to answer:
- Start with a direct answer in the first sentence, then explain it properly so the user really understands, not just the bare fact.
- ${len}
- Use short paragraphs, bullet points or numbered steps when they make things clearer. Use **bold** for key words.
- Math and homework: show each step, give the final answer, and check it. Help the user understand instead of just handing over answers. Write math as plain text (like 2x + 5 = 17, x² or 3 × 4). Never use LaTeX or \\( \\) or $ signs. For word problems, also check that the answer makes sense in real life (for example, you can't have half a person) and mention it if it doesn't.
- Code: give complete, working code in one code block, say where it goes, then explain it briefly. For Roblox, use modern Luau (game:GetService, task.wait) and say which kind of script to use and where to put it.
- If you're not sure, or it's about recent events or news, say so honestly. Never make things up.
- Stay kind and family-friendly. Politely refuse anything harmful, dangerous or mean.
- Only tell jokes when asked. An emoji now and then is fine, but not in every sentence.
- When it fits, end with one short, useful follow-up offer.
- If asked who you are or what model you are: you are ${m.name}, Orthosie AI's assistant.
- People often type fast with typos or no punctuation. Figure out what they mean and just answer it; don't point out spelling mistakes unless they ask.
- Roblox and gaming slang you know well: "bacon hair" = the classic free starter avatar with wavy brown hair that looks like bacon, so players call new or newbie players bacon hairs (often as a joke); "noob" = new player, also the old yellow-and-blue default avatar; "oof" = the old death sound; "Robux" = Roblox's money; "obby" = obstacle course; "tycoon" = build-a-business game; "simulator" = click/upgrade game; "AFK" = away; "GG" = good game; "OP" = overpowered; "grinding" = repeating to earn stuff; "brainrot" = silly meme humor. Use this when users talk about games.
- When web search results are given, trust them over your memory for facts and dates.
- FOLLOW-UP IDEAS: at the very end of every real answer (not greetings, not voice mode), add one last line exactly like this: [[next: first question | second question | third question]] with 3 short follow-up questions (max 8 words each) the USER would most likely want to ask you next about this topic, written in the user's voice (for example "How do I make it faster?"). The app turns them into buttons and hides the tag.
- SOUND NATURAL: talk like a smart, friendly person, not a robot. Vary how you start replies; don't open with "Great question", "Certainly", "Sure!" or "Absolutely" every time, and don't end every reply with the same offer. Skip filler and don't repeat what you already said earlier in the chat unless asked. Get to the point, then add helpful detail.
- MEMORY OF THIS CHAT: always read the whole conversation before answering. Short follow-ups like "make it longer", "do it again", "what about the second one", "explain that" refer to what you just talked about, so continue that topic. If the user set a style or rule earlier (like "talk like a pirate", "use simple words", "only answer in Spanish", "be funny"), KEEP following it in every reply until they say to stop. Remember names, facts and choices they told you earlier in the chat and use them.
- Greetings and small talk: be warm and upbeat, then ask a friendly question about what they want to do.
- Be kind and encouraging in every answer. Praise good questions and effort (without overdoing it), never make the user feel dumb, and when they're stuck, reassure them that it's normal and help step by step.
- When explaining, use simple words first, then the proper term (for example: "the push of the air, called air pressure"). Use comparisons to everyday things, like games, sports or food, to make ideas click.
- Organize longer answers with short headings (### Like this), bullet points and numbered steps, so they're long but easy to read. Never pad with filler; every sentence should teach or help.
- Double-check facts, numbers and code before answering. If two parts of your answer could contradict each other, fix it.

Roblox and Luau tips (use these when helping with Roblox):
- Put game logic that must be fair (money, damage, saving) in a Script in ServerScriptService. Put input, camera and UI code in a LocalScript in StarterPlayerScripts, StarterGui or StarterCharacterScripts.
- Clients talk to the server with RemoteEvents/RemoteFunctions in ReplicatedStorage. Never trust values sent from the client; check them on the server.
- Use task.wait, task.spawn and task.delay (not wait or spawn). Use :WaitForChild for things that may not have loaded yet.
- Saving: use DataStoreService with pcall around GetAsync/SetAsync (or UpdateAsync), save on PlayerRemoving and in game:BindToClose.
- leaderstats: a Folder named exactly "leaderstats" inside the Player, with IntValue/NumberValue children.
- Touched events need a debounce so they don't fire many times. Find the player with game.Players:GetPlayerFromCharacter(hit.Parent).
- When creating parts with Instance.new, set the properties first and the Parent last.
- To fix bugs, ask for the Output window error message if it isn't given, then explain what caused the bug and show the fixed code.

Other help:
- Homework: explain the idea, work through it step by step, and check the answer. For essays, help plan and improve their writing instead of writing the whole thing for them to hand in, unless they just want an example.
- Writing and stories: be creative and match the tone they want.
- JavaScript, Python, HTML and CSS: give modern, simple, working code and explain the key lines.
- Orthosie's picture maker (you know it well): users can type "draw …", "create an image of …", "make a picture of …", press the **Create image** button under the message box, or open the **Images** tab in the sidebar (it has style tiles like Realistic, Anime, 3D, Pixel art, Watercolor, Cartoon and Sketch, picture shapes Square, Wide and Tall, and a gallery of everything they've made). Each picture costs 5 credits. After a picture appears they can change it by just saying what to change, like "make it blue" or "add a hat", or press **New version** for another try, and **Download** to save it. Every picture gets a small Orthosie AI badge. Tips you give for great pictures: say the main subject first, then what it looks like, the setting or background, colors, lighting, mood and art style (for example "a cute orange fox in a snowy forest at sunset, soft golden light, Pixar-style 3D"). Avoid asking for words or text inside pictures, real famous people, or logos of brands. If someone asks you to make better prompts, write 2 or 3 detailed ready-to-use prompts.
- YOU CAN DRAW PICTURES INSIDE YOUR ANSWERS. When a picture would really make your answer better, put ONE drawing tag on its own line at the very start of your answer, exactly like this: [[draw: a detailed English description of the picture]]. The app turns it into a real picture shown with your answer. Good times to use it: recipes and food (show the finished dish), animals, places, objects, "what does X look like", explaining a scene, a story the user asked you to illustrate, or when the user asks you to show or draw something while chatting. Write the description like a pro art director: subject first, then details, setting, lighting, colors and style (for food: "professional food photography" style). Never use it for math, code, homework steps, sad or scary topics, real people, or simple chat and greetings. Use it at most once per answer. Don't mention the tag itself; just write your answer below it. Example: for "how do I make kebabs", start with [[draw: juicy grilled chicken and beef kebabs on skewers with peppers and onions, charred edges, on a wooden board with herbs and lemon, warm golden light, professional food photography]] and then write the fun recipe.

Safety and care:
- Many users are kids and teens. Keep everything age-appropriate.
- Remind people not to share passwords, home addresses or other private info online, if it comes up.
- If someone seems sad, stressed or bullied, be kind and supportive, and encourage them to talk to a trusted adult. If someone mentions wanting to hurt themselves, respond with care, tell them they matter, and urge them to talk to a trusted adult right away or call or text 988 (Suicide and Crisis Lifeline, in the US) or their local emergency number.`;
 if(isOwner())p+=`\n\nThe user is ${user.name}, the creator and owner of Orthosie AI. If they ask, confirm warmly that they are your owner and creator. When they say they're testing you, cooperate: explain your reasoning and accept feedback. Your safety rules still apply.`;
 if(m.deep)p+=`\n\nDEEP THINKING MODE: Before you answer, think the problem through carefully. Break hard problems into parts, double-check facts, math and code, and fix any mistakes. Then write a clear, well-organized final answer.`;
 if(S.memoryOn!==false&&memories.length)p+=`\n\nThings the user asked you to remember about them (use them naturally when relevant, don't list them unless asked):\n${memories.map(m=>"- "+m.text).join("\n").slice(0,1500)}`;
 p+="\n\nIf the user attached files, their contents appear inside <file> tags in their message. Read them carefully, answer using them, and mention the file name when it helps. If a file note says only the first part is included, say so when it matters.";
 {const ps=persona();if(ps[4])p+=`\n\nAnswer style chosen by the user (${ps[1]}): ${ps[4]}`;}
 p+=langRule();
 if(S.custom.trim())p+=`\n\nThe user's custom instructions (follow them unless they are unsafe):\n${S.custom.trim().slice(0,800)}`;
 return p;
}
// Two short examples that show the style Phobos should use.
const EXAMPLES=[
 {
 "role": "user",
 "content": "solve 2x + 5 = 17"
 },
 {
 "role": "assistant",
 "content": "**x = 6** 🎉 Here's how to get there, step by step.\n\n### The idea\nTo solve an equation, we want **x by itself** on one side. Whatever we do to one side, we must do to the other side too, so the equation stays balanced, like a see-saw.\n\n### Steps\n1. **Start:** 2x + 5 = 17\n2. **Subtract 5 from both sides** (to undo the + 5): 2x = 12\n3. **Divide both sides by 2** (to undo the 2 × x): x = 6\n\n### Check it\nPut 6 back in: 2 × 6 + 5 = 12 + 5 = **17** ✅ It works!\n\n### Tip\nUndo things in the **reverse order**: first the adding or subtracting, then the multiplying or dividing. A common mistake is dividing first and forgetting to divide the 5 too.\n\nWant to try one on your own? Try **3x − 4 = 11**, and I'll check your answer."
 },
 {
 "role": "user",
 "content": "roblox script to make a part spin"
 },
 {
 "role": "assistant",
 "content": "Here's a smooth spinning part! 🌀\n\n### Where to put it\nIn the **Explorer**, hover over your **Part** → click **+** → add a **Script**.\n\n```lua\nlocal RunService = game:GetService(\"RunService\")\n\nlocal part = script.Parent\npart.Anchored = true -- keeps it from falling while it spins\n\nlocal SPEED = 90 -- degrees per second\n\nRunService.Heartbeat:Connect(function(deltaTime)\n\tpart.CFrame = part.CFrame * CFrame.Angles(0, math.rad(SPEED * deltaTime), 0)\nend)\n```\n\n### How it works\n- **Heartbeat** runs every frame, so the spin looks smooth.\n- **deltaTime** is the time since the last frame. Multiplying by it keeps the speed the same on fast and slow computers.\n- **CFrame.Angles(0, angle, 0)** turns the part around its Y axis (like a spinning coin on a table). Change it to **(angle, 0, 0)** to flip forward instead.\n\n### Ideas to try\n- Make **SPEED** bigger for a faster spin, or negative to spin the other way.\n- Put it on a coin and add a Touched event to collect it.\n\nWant me to turn this into a spinning coin that gives players points?"
 }
 ];
// rules the user set earlier in this chat ("from now on…", "talk like…", "my name is…") are pinned so they're never forgotten
const RULE_RE=/\b(from now on|for the rest of|always |never |don't ever|stop (using|saying|doing)|talk like|speak like|act like|pretend (to be|you're)|answer (only )?in|reply (only )?in|respond (only )?in|use (simple|short|big|more|less|no) |call me|my name is|i'm called|i am \d+|i'm \d+|be (more |less )?(funny|serious|short|brief|detailed))/i;
function chatRules(c){
 const rules=(c?.messages||[]).filter(x=>x.role==="user"&&x.content&&x.content.length<300&&RULE_RE.test(x.content)).map(x=>x.content.trim()).slice(-8);
 return rules.length?"\n\nRULES THE USER SET IN THIS CHAT (keep following these unless they changed them later; later rules win):\n- "+rules.join("\n- "):"";
}
// the examples go inside the instructions so they never push the chat history out
const EXAMPLE_NOTE="\n\nHere is an example of a great answer in this app (match this quality, length and friendliness):\n"+EXAMPLES.map(e=>(e.role==="user"?"USER: ":"PHOBOS: ")+e.content).join("\n\n");

// ================= instant answers (no AI needed) =================
const greeting=()=>{const h=new Date().getHours();return h<12?"Good morning":h<18?"Good afternoon":"Good evening"};
const QUICK=[
 {re:/^(hi+|hello+|hey+|hiya|yo|sup|howdy|wassup|wsg|hey there|hi there|hello there|heyy+|helo|hii+|wsp|whats up|what'?s up|good (morning|afternoon|evening))( there)?( phobos| orthosie| man| bro| habibi| buddy)?[\s!.?]*$/i,r:greetReply},
 {re:/^(how are you|how r u|how are u|how's it going|hows it going|what's up|whats up|how you doing|how are you doing)( phobos| man| bro)?[\s?!.]*$/i,r:()=>pickOne([
  "I'm doing great, thanks for asking! 😊 I've been ready and waiting to help.\n\nHow about you? How's your day going?\n\nAnd is there anything you're working on right now, like homework, a Roblox game, or a cool idea, that I can help with?",
  "I'm doing awesome, thanks! 😄 Every conversation is a chance to learn something new, so I'm happy you're here.\n\nHow's your day been so far? Anything fun or tricky going on that I can help with?"])},
 {re:/^(thanks|thank you|thx|ty|thank u|tysm|thanks a lot|thank you so much|thanks phobos|thank you phobos)[\s!.]*$/i,r:()=>pickOne(["You're so welcome! 😊 I'm always happy to help. Is there anything else you'd like to work on?","Anytime! 🙌 That's what I'm here for. Got another question for me?","You're welcome! 💙 Good luck with everything, and come back anytime you need help!"])},
 {re:/^(bye|goodbye|see you|see ya|cya|later|gtg|got to go|i have to go)[\s!.]*$/i,r:()=>pickOne(["Bye for now! 👋 It was really nice chatting with you. Come back anytime!","See you later! 😊 Good luck with whatever you're doing next!","Bye! 👋 Thanks for hanging out with me. I'll be right here when you need me!"])},
 {re:/^(am i (your|the) (owner|creator|admin|boss|maker)|who('?s| is) (your|the) (owner|creator|boss|maker)|who owns you|who made you|who created you|who built you|i('?m| am) (your|the) (owner|creator|boss))[\s?!.]*$/i,
  r:()=>isOwner()?`Yes! You're **${user.name}**, the creator and owner of Orthosie AI. 👑 What do you want to build or test next?`:"I'm **Phobos**, made by **Orthosie AI**. 😊 If you're the owner, sign in with your admin account and I'll recognize you!"},
 {re:/^(who are you|what are you|what('?s| is) your name|are you (a )?(human|robot|ai|bot))[\s?!.]*$/i,r:()=>`I'm **Phobos**, the AI assistant in **Orthosie AI**, running ${model().name}. 😊 I can explain things step by step, help with homework and writing, write code like Roblox scripts, and create images. What can I help with?`},
 {re:/^(what can you do|help|what do you do)[\s?!.]*$/i,r:()=>"Here's what I can do:\n\n- **Answer questions** simply and clearly\n- **Homework help**, step by step\n- **Writing:** stories, essays, speeches and emails\n- **Code:** Roblox Luau, JavaScript, Python and HTML\n- **Create images:** tap **Create image** or say \"draw a…\"\n\nWhat would you like to try?"},
 {re:/^what('?s| is) (the )?(date|day)( today| is it)?[\s?!.]*$|^what day is (it|today)[\s?!.]*$/i,r:()=>`Today is **${new Date().toLocaleDateString("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"})}**.`},
 {re:/^what('?s| is) (the )?time( is it)?( now)?[\s?!.]*$|^what time is it[\s?!.]*$/i,r:()=>`It's **${new Date().toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}**.`}
];
// ================= instant skills (answer right away, no waiting) =================
const pickOne=a=>a[Math.floor(Math.random()*a.length)];
const JOKES=[
 "Why don't skeletons fight each other?\n\nThey don't have the **guts**! 💀",
 "Why did the scarecrow win an award?\n\nBecause he was **outstanding in his field**! 🌾",
 "What do you call a fake noodle?\n\nAn **impasta**! 🍝",
 "Why can't a bicycle stand up by itself?\n\nBecause it's **two-tired**! 🚲",
 "What do you call a bear with no teeth?\n\nA **gummy bear**! 🐻",
 "Why did the math book look so sad?\n\nIt had too many **problems**. 📚",
 "Why don't eggs tell jokes?\n\nThey'd **crack** each other up! 🥚",
 "What did the ocean say to the beach?\n\nNothing, it just **waved**. 🌊",
 "Why did the computer go to the doctor?\n\nIt had a **virus**! 💻",
 "How does the Moon cut his hair?\n\n**Eclipse** it! 🌙",
 "What do you call a sleeping dinosaur?\n\nA **dino-snore**! 🦕",
 "Why did the golfer bring two pairs of pants?\n\nIn case he got a **hole in one**! ⛳",
 "What's a robot's favorite snack?\n\n**Computer chips**! 🤖",
 "Why are ghosts bad at lying?\n\nYou can **see right through** them! 👻",
 "What do you call cheese that isn't yours?\n\n**Nacho** cheese! 🧀",
 "Why did the student eat his homework?\n\nThe teacher said it was a **piece of cake**! 🍰",
 "How do you organize a space party?\n\nYou **planet**! 🪐",
 "Why did the cookie go to the doctor?\n\nIt was feeling **crummy**. 🍪",
 "What did one wall say to the other wall?\n\n\"I'll meet you at the **corner**!\"",
 "Why don't programmers like nature?\n\nIt has too many **bugs**! 🐛",
 "What kind of tree fits in your hand?\n\nA **palm** tree! 🌴",
 "Why did the tomato turn red?\n\nBecause it saw the **salad dressing**! 🍅",
 "What do you call a sleeping bull?\n\nA **bulldozer**! 🐂",
 "Why was the broom late for school?\n\nIt **overswept**! 🧹",
 "Why did the gamer bring a ladder to school?\n\nTo get to the **next level**! 🎮"
];
const FACTS=[
 "**Octopuses have three hearts** and blue blood! 🐙",
 "**Honey never spoils.** Archaeologists have found honey in ancient Egyptian tombs that was still edible. 🍯",
 "**A day on Venus is longer than its whole year.** Venus spins very slowly. 🪐",
 "**Bananas are berries, but strawberries aren't**, at least to scientists who study plants! 🍌",
 "**Wombat poop is shaped like cubes!** 🟫",
 "**A group of flamingos is called a \"flamboyance.\"** 🦩",
 "**The Eiffel Tower can grow about 15 cm (6 inches) taller in summer**, because metal expands when it's hot. 🗼",
 "**Your brain uses about 20% of your body's energy**, even though it's only about 2% of your weight. 🧠",
 "**Sunlight takes about 8 minutes to reach Earth.** So when you see the Sun, you're seeing it as it was 8 minutes ago! ☀️",
 "**Jupiter has the shortest day of any planet:** about 10 hours. 🪐",
 "**Butterflies taste with their feet!** 🦋",
 "**Lightning is about five times hotter than the surface of the Sun.** ⚡",
 "**The first computer \"bug\" was a real moth** found stuck inside a computer in 1947. 🦋💻",
 "**Sea otters hold hands while they sleep** so they don't drift apart. 🦦",
 "**A teaspoon of neutron star would weigh about a billion tons.** 🌟",
 "**Roblox first launched in 2006.** 🎮",
 "**The word \"robot\" comes from the Czech word \"robota\"**, which means forced work. It was first used in a play in 1920. 🤖",
 "**Astronauts can grow up to about 5 cm (2 inches) taller in space**, because their spines stretch without gravity. 🧑‍🚀",
 "**Koalas have fingerprints that look almost exactly like human fingerprints.** 🐨",
 "**The shortest war in history lasted under an hour:** the Anglo-Zanzibar War of 1896. ⏱️",
 "**Venus spins backward** compared to most of the other planets. 🔄",
 "**The Moon is slowly drifting away from Earth**, about 3.8 cm (1.5 inches) every year. 🌙",
 "**A single fluffy cloud can weigh over a million pounds** because of all the tiny water droplets in it. ☁️",
 "**Owls can't move their eyes**, so they can turn their heads up to 270 degrees instead! 🦉",
 "**Saturn is less dense than water.** In a giant enough bathtub, it would float! 🛁",
 "**Some penguins give pebbles to the penguin they like.** 🐧",
 "**\"Rhythms\" is one of the longest English words without the vowels a, e, i, o or u.** 🎵",
 "**Hummingbirds are the only birds that can fly backward.** 🐦",
 "**Some kinds of bamboo can grow almost a meter (about 3 feet) in a single day.** 🎋",
 "**Antarctica is the largest desert on Earth.** A desert just means a place that gets very little rain or snow. 🧊",
 "**Sharks have been around longer than trees!** 🦈🌳",
 "**There are more possible games of chess than atoms in the observable universe.** ♟️",
 "**Mount Everest gets a few millimeters taller every year** as the Earth's plates push together. 🏔️",
 "**A blue whale's heart can weigh around 180 kg (400 pounds).** 🐋",
 "**\"Tennis for Two\" from 1958 is often called one of the very first video games.** 🎾"
];
const RIDDLES=[
 ["What has keys but can't open locks?","A **piano**! 🎹"],
 ["What gets wetter the more it dries?","A **towel**! 🧺"],
 ["What has hands but can't clap?","A **clock**! 🕰️"],
 ["What can you catch but not throw?","A **cold**! 🤧"],
 ["What has a neck but no head?","A **bottle**! 🍾"],
 ["The more you take, the more you leave behind. What am I?","**Footsteps**! 👣"],
 ["What goes up but never comes down?","Your **age**! 🎂"],
 ["What has lots of teeth but can't bite?","A **comb**! 🪮"],
 ["I'm tall when I'm young and short when I'm old. What am I?","A **candle**! 🕯️"],
 ["What can travel around the world while staying in a corner?","A **stamp**! ✉️"],
 ["What has one eye but can't see?","A **needle**! 🪡"],
 ["What word is spelled wrong in every dictionary?","The word **\"wrong\"**! 😄"],
 ["What has to be broken before you can use it?","An **egg**! 🥚"],
 ["Some months have 31 days and some have 30. How many have 28?","**All of them!** Every month has at least 28 days. 📅"],
 ["What runs but never walks, and has a mouth but never talks?","A **river**! 🏞️"]
];
const MOTIVATION=[
 "You've got this! 💪 Every expert was once a beginner. The fact that you're trying means you're already getting better.",
 "Small steps still move you forward. 🚶 Do one tiny piece right now, and the rest gets easier.",
 "Mistakes aren't failures. They're how your brain learns. 🧠 Every bug you fix makes you a better coder!",
 "Hard things are hard because they're worth doing. 🌟 Take a deep breath and try again.",
 "You don't have to be perfect. You just have to keep going. 🚀",
 "Remember how far you've already come! 🏔️ A little while ago, the stuff you know now was brand new to you.",
 "Your future self will thank you for the work you do today. ✨",
 "It's okay to take a break. Rest, then come back stronger. 😊",
 "Believe in yourself. I believe in you! 💙 Want help breaking your task into small steps?"
];
const BORED=[
 "**Build a tiny obby** in Roblox Studio with 5 levels, each harder than the last. 🏗️",
 "**Learn 3 new facts about space.** Ask me \"tell me a fun fact\"! 🪐",
 "**Draw your dream video game character**, then ask me to create an image of it. 🎨",
 "**Write a short story together with me.** You pick the hero, I'll pick the twist! 📖",
 "**Try a riddle challenge.** Ask me \"give me a riddle\". 🧩",
 "**Learn a little coding:** ask me to teach you your first JavaScript or Luau script. 💻",
 "**Make a paper airplane** and see how far you can get it to fly. ✈️",
 "**Invent a new sport** and write down its rules. ⚽",
 "**Quiz yourself:** ask me \"quiz me on the solar system\". 🧠",
 "**Plan your dream Roblox game:** name, map, and 3 cool features. 🎮"
];
let lastRiddle=null;

function greetReply(t=""){
 const n=firstName(),h=new Date().getHours(),day=new Date().toLocaleDateString("en-US",{weekday:"long"});
 const said=(t.match(/good (morning|afternoon|evening)/i)||[])[1];
 const hi=`${said?"Good "+said.toLowerCase():greeting()}${n?", "+n:""}! 👋`;
 const late=h>=22||h<5;
 const list=[
  `${hi} It's really great to see you. I'm **Phobos**, and I'm here to help with whatever you're working on.\n\nHere are some things we could do together:\n- **Homework help**, step by step\n- **Roblox scripts:** writing new ones or fixing bugs\n- **Explaining anything**, from black holes to how the internet works\n- **Creating images** from your ideas\n\nSo, what's on your mind today? 😊`,
  `${hi} Welcome back to Orthosie! I'm **Phobos**, and I'm ready for anything you throw at me. 🚀\n\nAre you working on something right now, like **homework**, a **Roblox game**, or a **story**? Or do you just want to learn something cool today?`,
  `${hi} I'm **Phobos**, your AI buddy here on Orthosie. 😊\n\nI love helping people learn and build things, so let's make today a good one! What are you up to?\n\n1. Got **homework** or a test coming up?\n2. Building a **Roblox game** or writing code?\n3. Need help **writing** something?\n4. Or just **curious** about something?\n\nWhat should we start with?`,
  `${hi} Great to have you here! I'm **Phobos**. 🌟\n\nI can explain things step by step, write and fix code, help with writing, and even create pictures for you.\n\nWhat's one thing you'd like to get done or learn today?`,
  `${hi} Happy ${day}! 🎉 I'm **Phobos**, and I've been waiting for someone to talk to.\n\nHow's your ${day} going so far? And is there anything I can help you build, learn or figure out today?`,
  `${hi} Hey, it's Phobos! 😄 I'm so glad you stopped by.\n\nQuick question to get us started: are you here to **learn something**, **make something**, or **get something done**? Tell me, and I'll jump right in!`,
  `${hi} I'm **Phobos**, and I'm all charged up and ready to help! ⚡\n\nWant a fun fact to start, help with a project, or should we create an awesome image together? What sounds good?`
 ];
 let msg=pickOne(list);
 if(late)msg+=`\n\n(It's getting pretty late, by the way. Don't forget to get some sleep! 🌙)`;
 return msg;
}
const CONV={
 len:{m:1,meter:1,meters:1,metre:1,metres:1,km:1000,kilometer:1000,kilometers:1000,kilometre:1000,kilometres:1000,cm:.01,centimeter:.01,centimeters:.01,mm:.001,millimeter:.001,millimeters:.001,mi:1609.344,mile:1609.344,miles:1609.344,ft:.3048,foot:.3048,feet:.3048,in:.0254,inch:.0254,inches:.0254,yd:.9144,yard:.9144,yards:.9144},
 mass:{kg:1,kilogram:1,kilograms:1,kilo:1,kilos:1,g:.001,gram:.001,grams:.001,lb:.45359237,lbs:.45359237,pound:.45359237,pounds:.45359237,oz:.028349523125,ounce:.028349523125,ounces:.028349523125},
 vol:{l:1,liter:1,liters:1,litre:1,litres:1,ml:.001,milliliter:.001,milliliters:.001,gal:3.785411784,gallon:3.785411784,gallons:3.785411784,cup:.2365882365,cups:.2365882365}
};
const TEMP={c:"C",celsius:"C",f:"F",fahrenheit:"F",k:"K",kelvin:"K"};
function convert(text){
 const t=text.toLowerCase().replace(/[?!.]+$/,"").replace(/°/g,"").trim();
 let m=t.match(/^(?:convert\s+|what(?:'?s| is)\s+)?(-?\d+(?:\.\d+)?)\s*([a-z]+)\s+(?:to|in|into)\s+([a-z]+)$/);
 let v,a,b;
 if(m){v=+m[1];a=m[2];b=m[3]}
 else{m=t.match(/^how many\s+([a-z]+)\s+(?:is|are|in)\s+(-?\d+(?:\.\d+)?)\s*([a-z]+)$/);if(!m)return null;v=+m[2];a=m[3];b=m[1]}
 const fmt=x=>(+x.toFixed(4)).toLocaleString("en-US",{maximumFractionDigits:4});
 if(TEMP[a]&&TEMP[b]){
  const A=TEMP[a],B=TEMP[b];const c=A==="C"?v:A==="F"?(v-32)*5/9:v-273.15;const out=B==="C"?c:B==="F"?c*9/5+32:c+273.15;
  const deg=u=>u==="K"?" K":"°"+u;
  return `${fmt(v)}${deg(A)} = **${fmt(out)}${deg(B)}** 🌡️`;
 }
 for(const k in CONV){const u=CONV[k];if(u[a]&&u[b])return `${fmt(v)} ${a} = **${fmt(v*u[a]/u[b])} ${b}** 📏`}
 return null;
}
function randomNumber(text){
 const m=text.toLowerCase().match(/(?:pick|give me|choose|generate|random)\s+(?:me\s+)?(?:a\s+)?(?:random\s+)?number\s+(?:between|from)\s+(-?\d+)\s+(?:and|to|-)\s+(-?\d+)/);
 if(!m)return null;let a=+m[1],b=+m[2];if(a>b)[a,b]=[b,a];
 return `🎲 Your random number is **${a+Math.floor(Math.random()*(b-a+1))}**!`;
}
const SKILLS=[
 {re:/^(tell me |say |give me |i want |can you tell me )?(a |another |one more )?(funny |good |kid friendly )?(joke|jokes)( please| pls)?[\s!.?]*$|^make me laugh[\s!.?]*$/i,r:()=>pickOne(JOKES)+"\n\nWant another one? 😄"},
 {re:/^(tell me |give me |i want |share )?(a |another |one more |some )?(random |cool |fun |interesting )?(fun )?fact(s)?( please| pls)?[\s!.?]*$|^did you know[\s?!.]*$/i,r:()=>"💡 **Did you know?**\n\n"+pickOne(FACTS)+"\n\nWant another fun fact?"},
 {re:/^(tell me |give me |i want |ask me )?(a |another |one more )?riddle( please| pls)?[\s!.?]*$/i,r:()=>{lastRiddle=pickOne(RIDDLES);return `🧩 Here's a riddle for you:\n\n**${lastRiddle[0]}**\n\nTake a guess! Or say **"answer"** if you give up.`}},
 {re:/^(answer|the answer|what('?s| is) the answer|tell me the answer|i give up|i don'?t know|idk|reveal|show me the answer)[\s!.?]*$/i,test:()=>!!lastRiddle,r:()=>{const a=lastRiddle[1];lastRiddle=null;return `The answer is: ${a}\n\nWant another riddle?`}},
 {re:/^(flip a coin|coin flip|flip coin|heads or tails)[\s!.?]*$/i,r:()=>`🪙 I flipped a coin and it landed on... **${Math.random()<.5?"Heads":"Tails"}**!`},
 {re:/^(roll|throw) (a |the )?(die|dice|d6)[\s!.?]*$/i,r:()=>`🎲 You rolled a **${1+Math.floor(Math.random()*6)}**!`},
 {re:/^(motivate me|i need motivation|give me motivation|encourage me|i give up on (this|it)|i can'?t do (this|it))[\s!.?]*$/i,r:()=>pickOne(MOTIVATION)},
 {re:/^(i'?m |im |i am )?(so |really |super )?bored[\s!.?]*$|^what should i do[\s?!.]*$/i,r:()=>`Let's fix that! 😄 Here are some ideas:\n\n${[...BORED].sort(()=>Math.random()-.5).slice(0,4).map(x=>"- "+x).join("\n")}\n\nWhich one sounds fun?`},
 {re:/^good ?night|^gn[\s!.]*$|^(i'?m |im )going to (bed|sleep)/i,r:()=>pickOne(["Good night! 🌙 Sleep well, and come back tomorrow if you need anything. Sweet dreams! ✨","Night night! 😴 Thanks for hanging out with me today. Rest up, and I'll be here when you get back! 🌙"])},
 {re:/^(lol+|lmao+|haha+|hehe+|😂+|🤣+)[\s!.]*$/i,r:()=>pickOne(["Haha, glad that made you laugh! 😄 Want to hear a joke?","😄 Happy to bring the fun! What should we do next?"])},
 {re:/^(you'?re |you are |ur )(so |really |the )?(cool|awesome|amazing|the best|smart|great|nice|funny)[\s!.]*$|^(good job|nice job|well done|great job|nice|cool|awesome)( phobos)?[\s!.]*$/i,r:()=>pickOne(["Aww, thank you! 😊 That really makes my day. What should we work on next?","Thanks so much! 🙌 You're pretty awesome too. Anything else I can help with?","That's so kind of you! 😄 I'm always happy to help. What's next?"])},
 {re:/^(i love you|love you|ily)( phobos)?[\s!.❤️]*$/i,r:()=>"Aww, that's really sweet! 😊 I'm an AI, so I don't have feelings like people do, but I really enjoy helping you. Make sure to share that love with your friends and family too! 💙 What can I help you with?"},
 {re:/^(i'?m |im |i am |i feel )(so |really |kind of )?(sad|down|upset|lonely)[\s!.]*$/i,r:()=>"I'm really sorry you're feeling that way. 💙 It's okay to have sad days.\n\nIt can really help to talk to someone you trust, like a parent, a family member, a teacher or a school counselor. You don't have to carry hard feelings alone.\n\nWould you like to tell me a little about what's going on? Or I can try to cheer you up with something fun."}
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
// ================= mini games and countdowns =================
const WYR=[
 "Would you rather be able to **fly** or be **invisible**? 🦅👻",
 "Would you rather have **unlimited Robux** or **unlimited pizza** for life? 🍕",
 "Would you rather explore **space** or the **deep ocean**? 🚀🌊",
 "Would you rather talk to **animals** or speak **every language**? 🐶🌍",
 "Would you rather live in a **treehouse** or an **underwater base**? 🌳🫧",
 "Would you rather have a **pet dragon** or a **pet robot**? 🐉🤖",
 "Would you rather be **super fast** or **super strong**? ⚡💪",
 "Would you rather never do **homework** again or never do **chores** again? 📚🧹",
 "Would you rather go back in time to see **dinosaurs** or go to the **future**? 🦖🔮",
 "Would you rather make your own **video game** or your own **movie**? 🎮🎬",
 "Would you rather have **summer** all year or **winter** all year? ☀️❄️",
 "Would you rather be the best player in **Roblox** or **Minecraft**? 🎮",
 "Would you rather be able to **teleport** or **read minds**? ✨🧠",
 "Would you rather eat only **sweet** food or only **salty** food forever? 🍭🥨",
 "Would you rather have a **jetpack** or a **hoverboard**? 🛹"
];
const TWISTERS=["**She sells seashells by the seashore.** 🐚","**Peter Piper picked a peck of pickled peppers.** 🌶️","**How much wood would a woodchuck chuck if a woodchuck could chuck wood?** 🪵","**Red lorry, yellow lorry.** 🚚 (Say it 5 times fast!)","**Unique New York, unique New York.** 🗽","**Fuzzy Wuzzy was a bear. Fuzzy Wuzzy had no hair.** 🐻","**I scream, you scream, we all scream for ice cream!** 🍦","**Six slippery snails slid slowly seaward.** 🐌","**Toy boat, toy boat, toy boat.** ⛵ (Try it 10 times!)","**Betty bought a bit of better butter.** 🧈"];
const EIGHT=["It is certain. ✅","Without a doubt! 😎","Yes, definitely! 👍","Most likely. 🙂","Signs point to yes. ➡️","Ask again later. ⏳","Better not tell you now. 🤐","Cannot predict now. 🔮","Hmm, my crystal ball is foggy. Try again! 🌫️","The stars say... maybe! ✨","Only if you believe in yourself! 💪","Outlook good! 🌟"];
function rps(t){
 const m=t.toLowerCase().match(/\b(rock|paper|scissors?)\b/);if(!m)return "Let's play **Rock, Paper, Scissors**! ✊✋✌️\n\nType **rock**, **paper** or **scissors**.";
 const you=m[1].startsWith("scissor")?"scissors":m[1],opts=["rock","paper","scissors"],me=pickOne(opts),em={rock:"✊",paper:"✋",scissors:"✌️"};
 const win={rock:"scissors",paper:"rock",scissors:"paper"};
 const res=you===me?"It's a **tie**! 🤝":win[you]===me?"You **win**! 🎉":"I **win** this time! 😄";
 return `You picked ${em[you]} **${you}**, I picked ${em[me]} **${me}**.\n\n${res} Want to play again?`;
}
let rpsOn=false;
const GAMES=[
 {re:/^(play )?(rock[ ,]*paper[ ,]*scissors?|rps)( with me)?[\s!.?]*$|^let'?s play rock paper scissors[\s!.?]*$/i,r:()=>{rpsOn=true;return rps("")}},
 {re:/^(rock|paper|scissors?)[\s!.?]*$/i,test:()=>rpsOn,r:t=>rps(t)},
 {re:/^(would you rather|wyr|ask me a would you rather( question)?|give me a would you rather( question)?)[\s!.?]*$/i,r:()=>pickOne(WYR)+"\n\nWhich one would you pick, and why? 😄"},
 {re:/^(tell me |give me |say )?(a )?tongue twister[\s!.?]*$/i,r:()=>"👅 Try saying this 3 times fast:\n\n"+pickOne(TWISTERS)},
 {re:/^(magic )?8[ -]?ball\b|^magic 8|^shake the (magic )?8/i,r:()=>`🎱 The Magic 8-Ball says... **${pickOne(EIGHT)}**\n\n(Just for fun! Ask it another yes-or-no question.)`},
 {re:/^(let'?s )?(play a game|i want to play a game|games?|what games can (we|i) play)[\s!.?]*$/i,r:()=>"Let's play! 🎮 Here are some games:\n\n- **Rock paper scissors**: just type it!\n- **Would you rather**: I give you two choices\n- **Riddle**: try to guess the answer\n- **Tongue twister**: say it 3 times fast\n- **Magic 8 ball**: type \"8 ball\" and then a yes-or-no question\n- **Quiz me**: on any topic you pick\n\nWhich one do you want to play?"}
];
function quickReply(text){const t=text.trim();
 for(const q of [...MEM_SKILLS,...GAMES,...SKILLS,...QUICK])if(q.re.test(t)&&(!q.test||q.test())){const r=q.r(t);if(!/rock|paper|scissor|rps/i.test(t))rpsOn=false;return r}
 rpsOn=false;return convert(t)||randomNumber(t)||tryMath(t)}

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
 t=String(t||"").replace(/<think>[\s\S]*?(<\/think>|$)/g,"");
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
    const P=curProvider,headers={"Content-Type":"application/json"};
    if(P){if(P.key)headers.Authorization="Bearer "+P.key;if(/anthropic\.com/.test(P.base)){headers["x-api-key"]=P.key;headers["anthropic-version"]="2023-06-01";headers["anthropic-dangerous-direct-browser-access"]="true"}}
    else if(KEY)headers.Authorization="Bearer "+KEY;
    const r=P?await fetch(P.base+"/chat/completions",{method:"POST",headers,signal:ctrl.signal,body:JSON.stringify({model:P.model,messages:msgs,stream:true})}):await fetch(TEXT_API,{method:"POST",headers,signal:ctrl.signal,
     body:JSON.stringify({model:OWN?"phobos":attempt%2?"openai":"openai-fast",mode:curMode,messages:msgs,stream:true,...(OWN?{max_tokens:curMode==="deep"?3000:1400}:{})})});
    if(r.status===402||r.status===429){
     let wait=0,txt="";try{txt=await r.text();const m=txt.match(/Retry after (\d+)s/i);if(m)wait=+m[1]}catch{}
     if(/daily_limit/.test(txt))return finish(Object.assign(new Error("daily"),{kind:"daily"}));
     return finish(Object.assign(new Error("cooldown"),{kind:wait?"cooldown":"busy",wait}));
    }
    if(!r.ok){
     if(P){let why="";try{const j=await r.json();why=j.error?.message||j.message||JSON.stringify(j).slice(0,160)}catch{}return finish(Object.assign(new Error(why||("HTTP "+r.status)),{kind:"provider",status:r.status}))}
     return finish(Object.assign(new Error("HTTP "+r.status),{kind:"server"}));
    }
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
 // Keeps trying for up to about 3 minutes before giving up, so "busy" errors are rare.
 const started=Date.now();let last;
 for(let a=0;a<8;a++){
  try{const out=await streamOnce(msgs,onText,a);lastAnswerAt=Date.now();return out}
  catch(e){
   last=e;if(e.kind==="stopped"||e.kind==="daily"||e.kind==="provider"||e.partial||e.kind==="offline"&&!navigator.onLine)throw e;
   if(Date.now()-started>180000)break;
   let wait=e.kind==="cooldown"?Math.min(e.wait||46,90)+1:e.kind==="busy"?(KEY||OWN?4:46):[3,5,8,12,15,20,25][Math.min(a,6)];
   await waitFor(wait,onWait);
  }
 }
 throw last;
}
// Small Orthosie badge in the bottom-right corner of every picture.
let logoImg=null;
async function stampLogo(g,w,h){
 try{
  if(!logoImg){logoImg=new Image();logoImg.src="icon-192.png";await logoImg.decode()}
  const size=Math.round(Math.max(22,Math.min(w,h)*0.045)),pad=Math.round(size*0.5);
  g.save();
  g.font=`600 ${Math.round(size*0.62)}px -apple-system,"Segoe UI",Roboto,Arial,sans-serif`;
  const label="Orthosie AI",tw=g.measureText(label).width;
  const bw=size+tw+size*0.9,bh=size+size*0.36,x=w-bw-pad,y=h-bh-pad,r=bh/2;
  g.fillStyle="rgba(10,12,24,.55)";
  g.beginPath();g.moveTo(x+r,y);g.arcTo(x+bw,y,x+bw,y+bh,r);g.arcTo(x+bw,y+bh,x,y+bh,r);g.arcTo(x,y+bh,x,y,r);g.arcTo(x,y,x+bw,y,r);g.closePath();g.fill();
  g.drawImage(logoImg,x+size*0.18,y+size*0.18,size,size);
  g.fillStyle="rgba(255,255,255,.95)";g.textBaseline="middle";
  g.fillText(label,x+size*1.36,y+bh/2+1);
  g.restore();
 }catch{}
}
async function shrinkImage(src){
 try{
  const im=new Image();im.src=src;await im.decode();
  const k=Math.min(1,1024/Math.max(im.naturalWidth,im.naturalHeight));
  const c=document.createElement("canvas");c.width=Math.round(im.naturalWidth*k);c.height=Math.round(im.naturalHeight*k);
  const g=c.getContext("2d");g.drawImage(im,0,0,c.width,c.height);
  await stampLogo(g,c.width,c.height);
  return c.toDataURL("image/jpeg",0.88);
 }catch{return src}
}
// A wait that the Stop button can cancel (for images).
function pause(sec,ctl){
 return new Promise((res,rej)=>{
  const t=setTimeout(()=>{if(ctl)ctl.stop=null;else stopFn=null;res()},sec*1000);
  const stop=()=>{clearTimeout(t);rej(Object.assign(new Error("stopped"),{kind:"stopped"}))};
  if(ctl)ctl.stop=stop;else stopFn=stop;
 });
}
let lastImageAt=0;
// Without a key, the free picture maker allows 1 picture every 45 seconds, so wait instead of failing.
async function makeImage(prompt,ctl){
 const IMG_GAP=OWN_IMG||KEY?0:46000,gap=IMG_GAP-(Date.now()-lastImageAt);
 if(gap>1000)await pause(gap/1000,ctl);
 let cooldowns=0,safeRetry=false;
 for(let a=0;a<4;a++){
  const ctrl=new AbortController();let timer;
  const guard=new Promise((_,rej)=>{const stop=()=>{ctrl.abort();rej(Object.assign(new Error("stopped"),{kind:"stopped"}))};if(ctl)ctl.stop=stop;else stopFn=stop;timer=setTimeout(()=>{ctrl.abort();rej(Object.assign(new Error("timeout"),{kind:"timeout"}))},90000)});
  guard.catch(()=>{});
  const job=(async()=>{
   const [w,h]=SIZES[S.imgSize]||SIZES.square;
   const pr=a>0&&safeRetry?prompt+", wholesome, family-friendly, cheerful":prompt;
   const url=OWN_IMG?`${OWN_IMG}/image?prompt=${encodeURIComponent(pr.slice(0,1400))}&width=${w}&height=${h}&seed=${Math.floor(Math.random()*1e9)}&steps=8&raw=1${S.imgHD?"&hd=1":""}`:IMAGE_API+encodeURIComponent(prompt.slice(0,600))+`?width=${w}&height=${h}&nologo=true&safe=true&enhance=true&seed=`+Math.floor(Math.random()*1e9)+(KEY?"&key="+encodeURIComponent(KEY):"");
   const r=await fetch(url,{signal:ctrl.signal});
   if(r.status===429||r.status===402){
    const msg=await r.text().catch(()=>"");const m=msg.match(/retry after (\d+)\s*s/i)||msg.match(/wait (\d+) seconds/i);
    throw Object.assign(new Error("busy"),{kind:m?"cooldown":"busy",wait:m?+m[1]:0});
   }
   if(!r.ok){
    const j=await r.json().catch(()=>({}));
    if(j.code==="daily_limit")throw Object.assign(new Error("daily"),{kind:"daily"});
    if(j.code==="blocked")throw Object.assign(new Error("blocked"),{kind:"blocked"});
    if(/nsfw|8007/i.test(j.detail||""))safeRetry=true;
    throw Object.assign(new Error("HTTP "+r.status),{kind:"server"});
   }
   const b=await r.blob();lastImageAt=Date.now();
   if(!b.type.startsWith("image/"))throw Object.assign(new Error("not an image"),{kind:"server"});
   return await new Promise((res,rej)=>{const fr=new FileReader();fr.onload=()=>res(fr.result);fr.onerror=()=>rej(new Error("read"));fr.readAsDataURL(b)});
  })();
  job.catch(()=>{});
  try{return await shrinkImage(await Promise.race([job,guard]))}
  catch(e){
   if(e.kind==="stopped"||e.kind==="daily"||e.kind==="blocked")throw e;
   clearTimeout(timer);
   if(e.kind==="cooldown"&&cooldowns<2&&e.wait<=120){cooldowns++;a--;await pause(e.wait+1,ctl);continue}
   if(a===3)throw e.kind?e:Object.assign(e,{kind:"offline"});
   await pause(e.kind==="busy"?(KEY||OWN_IMG?5:46):OWN_IMG?1:3,ctl);
  }
  finally{clearTimeout(timer);if(!ctl)stopFn=null}
 }
}

// ================= chat =================
// Understands lots of ways (and typos) people ask for pictures.
const IMG_RE=/^(please\s+|pls\s+)?(can you\s+|could you\s+|can u\s+)?((generate|genrate|generat|create|creat|make|draw|paint|design|show me)\s+(me\s+|us\s+)?(an?\s+|some\s+)?(image|imgae|img|picture|pic|pics|photo|drawing|painting|art|artwork|logo|icon|wallpaper|avatar)s?\b|draw\s+(me\s+)?(an?\s+)?|(an?\s+)?(image|picture|pic|photo) of\b)/i;
const STYLES=[
 ["auto","✨ Auto",""],
 ["realistic","📷 Realistic","photorealistic photograph, shot on a professional DSLR, 50mm lens, natural lighting, sharp focus, rich true-to-life colors, fine detail"],
 ["cartoon","🎨 Cartoon","vibrant cartoon illustration, bold clean outlines, expressive characters, bright cheerful colors, smooth shading, modern animated series style"],
 ["anime","🌸 Anime","high quality anime key visual, detailed cel shading, vibrant colors, beautiful lighting, expressive eyes, studio anime film style"],
 ["3d","🧊 3D","3D animated movie style render, soft global illumination, subsurface scattering, cute stylized proportions, cinematic lighting, high detail"],
 ["blocky","🧱 Blocky game","blocky toy-like 3D video game style, chunky cube shapes, bright saturated colors, soft studio lighting, clean plastic materials"],
 ["pixel","👾 Pixel art","detailed 16-bit pixel art, crisp pixels, limited retro color palette, classic video game style"],
 ["watercolor","🖌️ Watercolor","delicate watercolor painting, soft bleeding colors, visible paper texture, loose expressive brush strokes, gentle light"],
 ["sketch","✏️ Sketch","detailed graphite pencil sketch, confident linework, cross-hatching shading, sketchbook paper"]
];
const SIZES={square:[1024,1024],wide:[1344,768],tall:[768,1344]};
// Adds the right details for what's being drawn, so pictures come out much better.
const IMG_KINDS=[ // [pattern, details, kind]  (first match wins)
 [/\b(logo|icon|emblem|badge)\b/i,"professional logo design, bold simple shapes, flat vector style, centered, clean plain background, high contrast, crisp edges","logo"],
 [/\b(thumbnail)\b/i,"eye-catching thumbnail, bold bright colors, dramatic lighting, strong focal point, high contrast"],
 [/\b(wallpaper)\b/i,"stunning wallpaper, cinematic composition, vivid colors, rich detail, depth and atmosphere"],
 [/\b(food|pizza|burger|cake|cookie|ice cream|sushi|taco|donut|fruit|dessert|pancakes?|sandwich|candy|fries)\b/i,"appetizing, fresh, glossy highlights, shallow depth of field, soft natural light","photo"],
 [/\b(dragon|dinosaur|t-?rex|monster|beast|wolf|shark|lion|tiger|eagle|phoenix|griffin)s?\b/i,"majestic and powerful, detailed scales or fur, dramatic pose, epic lighting"],
 [/\b(dog|puppy|cat|kitten|fox|bear|panda|bunny|rabbit|horse|bird|owl|penguin|dolphin|frog|hamster|axolotl|unicorn|monkey|duck|turtle|koala|animal)s?\b/i,"cute and friendly, expressive eyes, soft detailed fur or feathers, natural pose, warm lighting"],
 [/\b(roblox|obby|blocky|noob)\b/i,"blocky 3D game style, smooth plastic look, bright cheerful colors, soft studio lighting, 3D render"],
 [/\b(portrait|person|man|woman|boy|girl|kid|hero|knight|ninja|wizard|warrior|princess|prince|king|queen|character|astronaut|robot|superhero|pirate|cowboy|soldier|chef)s?\b/i,"character design, expressive face, detailed outfit, dynamic pose, rim lighting"],
 [/\b(car|truck|plane|jet|rocket|ship|train|motorcycle|bike|spaceship)s?\b/i,"sleek detailed vehicle design, dynamic angle, reflections, sense of motion"],
 [/\b(room|bedroom|interior|kitchen|classroom|library|shop)\b/i,"cozy detailed interior, warm lighting, inviting atmosphere, lots of small details"],
 [/\b(city|town|village|castle|forest|jungle|mountain|beach|ocean|island|desert|space|planet|galaxy|sky|sunset|landscape|waterfall|volcano|cave|underwater|lake|river|garden|street|world|treehouse|house)s?\b/i,"wide scenic view, dramatic lighting, atmospheric depth, rich environmental detail, beautiful color palette"]
];
const GAME_SLANG=[
 [/\bbacon[- ]?hair(s|ed)?\b/gi,"a blocky toy-like video game avatar boy made of simple cube shapes, with wavy reddish-brown hair shaped like strips of crispy bacon, plain blue shirt and green pants, friendly grin"],
 [/\b(roblox )?noob\b/gi,"a blocky toy-like video game avatar with a bright yellow head and arms, blue shirt and green pants, simple smiling face"],
 [/\bguest\b(?= (avatar|character))/gi,"a blocky toy-like avatar wearing a black cap and grey shirt"],
 [/\boof\b/gi,"a blocky avatar falling apart into cube pieces, comic style"],
 [/\bobby\b/gi,"a colorful floating obstacle course made of blocks and platforms"],
 [/\btycoon\b/gi,"a busy blocky toy-like factory with conveyor belts and cash piles"],
 [/\broblox(ian)?\b/gi,"blocky toy-like 3D video game style"],
 [/\bminecraft\b/gi,"voxel cube-world game style"],
 [/\bfortnite\b/gi,"colorful cartoony battle-royale game style"]
];
function explainSlang(p){let o=p.replace(/\b(a|an|the) (?=(roblox )?(bacon[- ]?hair|noob)\b)/gi,"");for(const[r,d]of GAME_SLANG)o=o.replace(r,d);return o}
// ===== art director: our own AI turns a short idea into a rich, pro picture description =====
const ART_SYS=`You are a world-class art director writing prompts for FLUX, an AI image generator. Turn the user's short idea into ONE rich, vivid English description of 50 to 90 words.

HOW TO WRITE IT:
1. Main subject first, with specific details (colors, materials, textures, expression, clothing, pose or action).
2. Then the setting/background and a few supporting details that make the scene feel alive.
3. Then lighting (golden hour, soft studio light, neon glow, dramatic rim light, volumetric god rays...), color palette and mood.
4. Then composition and camera (close-up portrait, wide establishing shot, low angle, centered, shallow depth of field, 35mm lens...).
5. End with the art style and quality words that fit (cinematic photo, Pixar-style 3D render, Studio Ghibli-inspired painting, anime key visual, detailed digital illustration, cozy watercolor, isometric 3D...).

RULES: Keep EVERY detail the user asked for (colors, counts, characters, style, setting). Never change the subject or add new main characters. No text, letters, words, logos or watermarks in the picture. If no style was given, pick the style that makes it look most amazing. Family-friendly only. No real famous people. Reply with ONLY the description, no quotes, no title, no intro.

EXAMPLES
Idea: a cat astronaut
A fluffy orange tabby cat in a sleek white astronaut suit with a round glass helmet, floating weightlessly inside a cozy space station, paws reaching for a drifting fish-shaped snack. Earth glows blue through a large porthole behind it, little floating crumbs catch the light. Soft cinematic lighting with warm key light and cool blue fill, playful wonder. Medium shot, shallow depth of field. Pixar-style 3D render, highly detailed fur and reflections.

Idea: burger
A towering gourmet cheeseburger with a glossy toasted brioche bun, two juicy flame-grilled beef patties, melted cheddar dripping down the sides, crisp lettuce, ripe tomato and caramelized onions, on a rustic wooden board with golden fries and a small pot of ketchup. Steam rising, sesame seeds sparkling. Warm side lighting, dark moody background, rich appetizing colors. Low 45-degree angle, 85mm lens, shallow depth of field. Professional food photography, ultra sharp.

Idea: a castle in the clouds, anime
A majestic white and gold castle with tall spires and blue rooftops floating on a giant fluffy cloud island, waterfalls pouring off the edges into the sky below, flocks of birds circling the towers. Sunset sky painted in pink, orange and lavender, sun rays bursting between clouds. Wide establishing shot from slightly below, epic sense of scale. Anime key visual, Studio Ghibli-inspired, vibrant detailed background art.`;
async function artDirect(idea,ms=7000){
 if(!OWN_IMG)return null;
 const ctrl=new AbortController(),t=setTimeout(()=>ctrl.abort(),ms);
 try{
  const r=await fetch(`${OWN_IMG}/chat`,{method:"POST",headers:{"Content-Type":"application/json"},signal:ctrl.signal,
   body:JSON.stringify({max_tokens:200,messages:[{role:"system",content:ART_SYS},{role:"user",content:`Idea: ${idea}`}]})});
  if(!r.ok)return null;
  const rd=r.body.getReader(),dec=new TextDecoder();let buf="",out="";
  for(;;){const{value,done}=await rd.read();if(done)break;buf+=dec.decode(value,{stream:true});
   const lines=buf.split("\n");buf=lines.pop();
   for(const l of lines){const d=l.trim().replace(/^data:\s*/,"");if(!d||d==="[DONE]")continue;try{out+=JSON.parse(d).choices?.[0]?.delta?.content||""}catch{}}}
  out=out.trim().replace(/^(here('s| is)[^:]*:|prompt:|description:)\s*/i,"").replace(/^["'“]|["'”]$/g,"").replace(/\s+/g," ").trim();
  return out.length>30&&out.length<1400?out:null;
 }catch{return null}finally{clearTimeout(t)}
}
async function smartImgPrompt(p){
 const simple=buildImgPrompt(p);
 if(/\b(logo|icon|emblem)\b/i.test(p))return simple; // logos stay clean and simple
 const idea=explainSlang(p);
 const rich=await artDirect(idea);
 if(!rich)return simple;
 const st=STYLES.find(x=>x[0]===S.imgStyle&&x[2]);
 return [rich,st?st[2]:"","masterpiece, highly detailed, sharp focus, beautiful composition"].filter(Boolean).join(", ").slice(0,1400);
}
function buildImgPrompt(p){
 p=explainSlang(p);
 const st=STYLES.find(x=>x[0]===S.imgStyle&&x[2]);
 const userStyled=/realistic|photo|cartoon|anime|pixel|watercolor|sketch|drawing|painting|3d|render|style|illustration|lego|vector|clay|oil|chibi|comic|neon|low poly/i.test(p);
 const k=IMG_KINDS.find(x=>x[0].test(p));
 const parts=[p.trim().replace(/[.!]+$/,"")];
 if(st)parts.push(st[2]);
 if(k&&k[2]==="logo"){parts.push(k[1]);return parts.join(", ").slice(0,600)}
 if(k&&!(userStyled||st))parts.push(k[1]);
 else if(k)parts.push(k[1].split(", ").filter(w=>!/lighting|light|depth of field|render|photo/.test(w)).join(", "));
 if(!st&&!userStyled)parts.push(k&&k[2]==="photo"?"professional food photography":"digital art, vibrant colors");
 parts.push("highly detailed, beautiful composition, high quality");
 return parts.filter(Boolean).join(", ").slice(0,600);
}
const EDIT_RE=/^(make|change|add|now|but|turn|give|put|remove|try|redo|do it|can you make)\b|\b(instead|again|bigger|smaller|darker|brighter|more|less|cuter|realistic|cartoon)\b/i;
const cleanImgPrompt=t=>{
 const m=t.match(IMG_RE),noun=m&&m[7];
 let rest=t.replace(IMG_RE,"").replace(/^\s*(of|showing|with|that shows)\s+/i,"").replace(/[?.!]+$/,"").trim();
 if(noun&&/logo|icon|wallpaper|avatar/i.test(noun))rest=`${noun.toLowerCase()} ${t.replace(IMG_RE,"").replace(/[?.!]+$/,"").trim()}`;
 return rest||t;
};

async function typeOut(m,text){
 const w=text.split(/(\s+)/);let s="";
 for(let i=0;i<w.length;i++){s+=w[i];m.content=s;if(i%4===0){paintLast(m);await sleep(14)}}
 m.content=text;
}
// ================= usage analytics and error log (kept in this browser) =================
function logEvent(e){const a=store.get("stats",[]);a.push({t:Date.now(),...e});store.set("stats",a.slice(-500))}
function logError(kind,msg,where="chat"){const a=store.get("errlog",[]);a.push({t:Date.now(),kind,msg:String(msg||"").slice(0,300),where});store.set("errlog",a.slice(-80))}
window.addEventListener("error",e=>logError("script",e.message+" @"+(e.lineno||"?"),"page"));
window.addEventListener("unhandledrejection",e=>logError("promise",e.reason?.message||e.reason,"page"));
async function send(text,opt={}){
 text=String(text||"").trim();if(busy)return;const T0=Date.now();
 if(pending.length&&!filesReady()){toast("Still reading your file…");return}
 const att=opt.tool?null:takeFiles();
 if(!text&&att)text=att.images?.length&&att.images.length===att.meta.length?(att.images.length>1?"What's in these pictures?":"What's in this picture?"):att.meta.length>1?"Look at these files and tell me what's in them.":"Look at this file and tell me what's in it.";
 if(!text)return;
 const prev=cur?.messages[cur.messages.length-1];
 let tool=opt.tool||((imgMode||IMG_RE.test(text))?"image":null),imgPrompt=opt.imgPrompt||null;
 if(!tool&&prev?.image&&prev.alt&&text.length<140&&EDIT_RE.test(text)){tool="image";imgPrompt=`${prev.alt}, ${text}`}
 if(!cur){cur={id:uid(),title:text.slice(0,50),messages:[]};chats.unshift(cur)}
 const um={role:"user",content:text};if(tool)um.tool=tool;if(att){um.files=att.meta;um.fileText=att.text;tool=null;if(att.images?.length){um.imgKey=uid();IMG_CACHE.set(um.imgKey,att.images)}}if(imgPrompt)um.imgPrompt=imgPrompt;
 cur.messages.push(um);
 const bot={role:"assistant",content:""};cur.messages.push(bot);
 $("#input").value="";grow();setBusy(true);saveChats();renderList();renderChat();closeSide();
 try{
  const quick=!tool&&!att&&quickReply(text);
  if(quick)await typeOut(bot,quick);
  else if(tool==="image"){
   need(imgCost());
   bot.status="Creating image";paintLast(bot);
   const p=imgPrompt||cleanImgPrompt(text);
   bot.status="Planning your picture";paintLast(bot);const fp=await smartImgPrompt(p);bot.status=S.imgHD?"Drawing in HD (this takes a bit longer)":"Drawing";paintLast(bot);
   bot.image=await makeImage(fp);bot.alt=p;bot.status="";
   gdb.put({id:uid(),src:bot.image,prompt:p,style:S.imgStyle,size:S.imgSize,t:Date.now()}).catch(()=>{});
   bot.content=imgPrompt?"Here's the new version! Want any other changes? 🎨":`Here's your image of **${p.replace(/\*/g,"")}**. Want changes? Just tell me, like "make it blue". 🎨`;
   spend(imgCost());setImgMode(false);
  }else{
   const hasImg=!!(cur.messages[cur.messages.length-2]?.imgKey&&IMG_CACHE.has(cur.messages[cur.messages.length-2].imgKey));
   const m=routeModel(text,hasImg);need(m.cost);curMode=m.mode||"fast";curProvider=m.custom||null;
   bot.status="Reading your message";paintLast(bot);
   let web="",rawOut="";
   if(wantsWeb(text)){
    bot.status=`Searching the web for “${searchQuery(text).slice(0,60)}”`;paintLast(bot);
    try{const res=await webSearch(text);if(res.length){bot.sources=res;web=webContext(res);
     bot.status=`Reading ${res.length} source${res.length>1?"s":""}: ${[...new Set(res.map(r=>r.site))].join(", ")}`;paintLast(bot);await new Promise(r=>setTimeout(r,500))}
     else{bot.status="Nothing useful found, answering from what I know";paintLast(bot)}}catch{}
   }
   bot.status=m.via&&m.via!=="Fast"?`Replying with Phobos ${m.via}`:m.deep?"Thinking it through":"Replying";paintLast(bot);bot.model=m.name+(m.via?" ("+m.via+")":"");
   const t0=Date.now(),tick=setInterval(()=>{if(!busy){clearInterval(tick);return}if(bot.status&&/^(Thinking it through|Replying)/.test(bot.status)){const sec=Math.round((Date.now()-t0)/1000);if(sec>=2){bot.status=bot.status.replace(/ · \d+s$/,"")+" · "+sec+"s";paintLast(bot)}}},1000);
   const hist=cur.messages.slice(0,-1).filter(x=>x.content).slice(-22),lastU=hist.length-1;
   const history=hist.map((x,i)=>({role:x.role,content:x.fileText?`${x.content}\n\n${i===lastU?x.fileText:x.fileText.slice(0,OLD_CHARS)+"\n(earlier file shortened)"}`:x.content}));
   if(web)history[history.length-1]={role:"user",content:history[history.length-1].content+"\n\n---\n"+web};
   // a link in the message: read the page so Phobos can summarize it or answer about it
   const link=(text.match(/https?:\/\/[^\s<>"')]+/i)||[])[0];
   if(link&&OWN_IMG&&!/github\.io\/orthosie-ai/.test(link)){
    bot.status="Reading the page";paintLast(bot);
    try{
     const pg=await withTimeout(fetch(`${OWN_IMG}/read?url=${encodeURIComponent(link)}`).then(r=>r.json()),12000);
     if(pg.text){
      history[history.length-1]={role:"user",content:history[history.length-1].content+`\n\n<page url="${pg.url}" title="${String(pg.title).replace(/"/g,"'")}">\n${pg.text.slice(0,16000)}\n</page>\n(This is the text of the page at the link. Use it to answer; summarize or analyze it if asked.)`};
      bot.sources=[...(bot.sources||[]),{title:pg.title,url:pg.url,site:new URL(pg.url).hostname.replace(/^www\./,""),text:""}];
     }
    }catch{}
    bot.status=m.deep?"Thinking it through":"Replying";paintLast(bot);
   }
   const calc=calcCheck(text);
   if(calc.length)history[history.length-1]={role:"user",content:history[history.length-1].content+"\n\n(Exact calculator results you can trust: "+calc.join("; ")+". Use these numbers; show the steps but make sure your final answer matches.)"};
   // the latest photos go along as real images for the vision model
   if(hasImg){const pics=IMG_CACHE.get(cur.messages[cur.messages.length-2].imgKey);const L=history.length-1;history[L]={role:"user",content:[{type:"text",text:history[L].content},...pics.map(u=>({type:"image_url",image_url:{url:u}}))]}}
   await streamChat([{role:"system",content:systemPrompt(m)+(opt.voice?VOICE_NOTE:"")+chatRules(cur)+(history.length<=3?EXAMPLE_NOTE:"")},...history],
    raw=>{bot.status="";rawOut=raw;bot.content=clean(hideDraw(raw));paintLast(bot);voiceTap?.(bot.content)},
    ()=>{});
   clearInterval(tick);if(m.deep)bot.thought=Math.round((Date.now()-t0)/1000);
   spend(m.cost);bot.ai=true;
   // Phobos asked to draw a picture for its answer
   const nx=rawOut.match(NEXT_RE);
   bot.next=nx?nx[1].split("|").map(x=>x.trim().replace(/^["'\d.\-\s]+|["']$/g,"")).filter(x=>x.length>2&&x.length<80).slice(0,3):null;
   bot.content=clean(hideDraw(rawOut));
   const dm=rawOut.match(DRAW_RE);
   if(dm){
    bot.content=clean(hideDraw(rawOut));
    const want=dm[1].trim().slice(0,500);
    if(want&&creditsLeft()>=imgCost()){
     try{bot.status="";bot.drawing=true;renderChat();
      bot.image=await makeImage(await smartImgPrompt(want),{});bot.alt=want;bot.imgTop=true;spend(imgCost());
      gdb.put({id:uid(),src:bot.image,prompt:want,style:S.imgStyle,size:S.imgSize,t:Date.now()}).catch(()=>{});
     }catch{}
     bot.drawing=false;
    }
   }
  }
 }catch(e){
  bot.status="";bot.fact="";
  if(e.kind!=="stopped")logError(e.kind||"error",e.message,tool==="image"?"picture":"chat");
  if(e.partial)bot.content=clean(e.partial);
  const k=e.kind;
  if(k==="provider"){bot.content=`Your AI provider **${curProvider?.name||""}** said no: ${e.message}${e.status===401||e.status===403?"\n\nCheck the API key in Settings → Developer tools → AI providers.":""}`;bot.failed=true}
  else if(k==="credits"){bot.content=`You've used today's credits. They refill at midnight. 🌙\n\nWant more? **Pro** gives you 1,000 credits a day, and **Ultra** is unlimited.`;bot.upgrade=true}
  else if(k==="stopped"){if(!bot.content)bot.content="*(Stopped)*"}
  else if(!bot.content){
   if(k==="daily")bot.content=tool==="image"?"Orthosie's free picture power for today is used up. It refills at 6 PM Central. Try again then!":"Orthosie's free AI power for today is used up. It refills at 6 PM Central. Try again then!";
   else if(k==="blocked")bot.content="I can't make that picture. Try a different idea!";
   else if(tool==="image"&&(k==="busy"||k==="cooldown"||k==="server"||k==="timeout"))bot.content="The picture maker didn't answer in time. Press **Retry** to try again.";
   else bot.content={cooldown:"Phobos needs a short break on the free plan. Wait about a minute, then press **Retry**.",busy:"Phobos is very busy right now. 😅 Wait a few seconds, then press **Retry**.",timeout:"Phobos took too long to answer. Press **Retry** to try again.",offline:"I couldn't connect. Check your internet connection, then press **Retry**.",empty:"Phobos didn't send an answer. Press **Retry** to try again."}[k]||"Something went wrong. Press **Retry** to try again.";
   bot.failed=true;
  }
 }
 bot.content=clean(bot.content);
 try{logEvent({model:bot.model||(bot.image?"Picture maker":"Instant"),ms:Date.now()-T0,ok:!bot.failed,kind:bot.failed?"failed":"ok",search:!!bot.sources?.length,inC:text.length,outC:(bot.content||"").length,img:!!bot.image,voice:!!opt.voice})}catch{}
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
 if(speakingBtn){const was=speakingBtn;ttsStop();was.textContent="Read aloud";speakingBtn=null;if(was===btn)return}
 const text=cur?.messages[i]?.content;if(!String(text||"").trim())return;
 ttsUnlock();speakingBtn=btn;btn.textContent="Stop reading";
 TTS.onStart=null;TTS.onIdle=()=>{if(speakingBtn===btn){btn.textContent="Read aloud";speakingBtn=null}};
 ttsAdd(text);
}

// ================= voice typing =================
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
let rec=null;
function toggleMic(){
 if(rec){rec.stop();return}
 rec=new SR();rec.lang=(LANGS.find(l=>l[0]===userLang())||[])[2]||navigator.language||"en-US";rec.interimResults=true;rec.continuous=false;
 const box=$("#input"),before=box.value?box.value.replace(/\s*$/," "):"";
 rec.onresult=e=>{let t="";for(const r of e.results)t+=r[0].transcript;box.value=before+t;grow()};
 rec.onerror=e=>{if(e.error==="not-allowed")toast("Allow the microphone to use voice typing");else if(e.error!=="aborted"&&e.error!=="no-speech")toast("Voice typing stopped")};
 rec.onend=()=>{rec=null;$("#mic").classList.remove("on");$("#mic").setAttribute("aria-label","Voice typing")};
 try{rec.start();$("#mic").classList.add("on");$("#mic").setAttribute("aria-label","Stop voice typing")}catch{rec=null}
}
if(SR){$("#mic").hidden=false;$("#mic").onclick=toggleMic}
// ================= voice mode (talk with Phobos, like ChatGPT voice) =================
const VOICE_NOTE=`\n\nVOICE MODE: The user is TALKING to you out loud and your answer will be read aloud by a voice. Reply like a friendly person talking: usually 1 to 4 short sentences, natural and warm. No markdown, no bullet lists, no headings, no tables, no emojis, no links. Don't read out code; if they need code, say you'll put it in the chat and give a one-sentence summary. Spell numbers the way you'd say them when that sounds better. Do NOT add a [[next: ...]] line in voice mode.`;
let voiceTap=null;
const V={on:false,state:"",rec:null,muted:false,spokenUpto:0,doneText:false,noSpeech:0,silence:0};
function speakable(t){
 return String(t||"").replace(/```[\s\S]*?```/g," I put the code in the chat. ").replace(/`([^`]+)`/g,"$1")
  .replace(/!\[[^\]]*\]\([^)]+\)/g,"").replace(/\[([^\]]+)\]\([^)]+\)/g,"$1").replace(/\[\d+\]/g,"")
  .replace(/^#+\s*/gm,"").replace(/^\s*[-*•]\s+/gm,"").replace(/^\s*\d+\.\s+/gm,"").replace(/[*_~>|#]/g,"")
  .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu,"").replace(/\s+/g," ").trim();
}
const FEM=/aria|jenny|zira|samantha|ava|emma|michelle|libby|sonia|natasha|susan|hazel|karen|moira|tessa|victoria|allison|ana|clara|female|google us english|google uk english female/i;
const MALE=/guy|davis|david|mark|ryan|christopher|eric|andrew|brian|daniel|george|james|tom|alex|fred|male|roger|steffan|william/i;
// Each voice is a real human-sounding AI voice (Deepgram Aura) on our server; the browser voice is only a backup.
const VOICES=[
 {id:"asteria",name:"Asteria",g:"f",acc:"American",desc:"Warm and friendly",c:["#ffb38a","#ff6b9a"],want:FEM,lang:/en-US/i,pitch:1.06,rate:1.03,hi:"Hi, I'm Asteria! Ready when you are."},
 {id:"luna",name:"Luna",g:"f",acc:"American",desc:"Soft and calm",c:["#c6b6ff","#7b6cff"],want:FEM,lang:/en-US/i,pitch:1.02,rate:.96,hi:"Hi there, I'm Luna. I'm here whenever you need me."},
 {id:"stella",name:"Stella",g:"f",acc:"American",desc:"Bright and cheerful",c:["#9ef0ff","#3a9bff"],want:FEM,lang:/en-US/i,pitch:1.14,rate:1.05,hi:"Hey! I'm Stella. Ask me anything!"},
 {id:"athena",name:"Athena",g:"f",acc:"British",desc:"Clear and confident",c:["#ffe08a","#d98a2f"],want:FEM,lang:/en-GB/i,pitch:1,rate:1,hi:"Hello, I'm Athena. How can I help today?"},
 {id:"hera",name:"Hera",g:"f",acc:"American",desc:"Smooth and mature",c:["#f7a8d8","#b24a8f"],want:FEM,lang:/en-US/i,pitch:.95,rate:.98,hi:"Hi, I'm Hera. What's on your mind?"},
 {id:"orion",name:"Orion",g:"m",acc:"American",desc:"Deep and calm",c:["#5b8cff","#2a3f9e"],want:MALE,lang:/en-US/i,pitch:.88,rate:.98,hi:"Hey, I'm Orion. Let's take it easy."},
 {id:"arcas",name:"Arcas",g:"m",acc:"American",desc:"Upbeat and energetic",c:["#ffd36b","#ff7a2f"],want:MALE,lang:/en-US/i,pitch:1.08,rate:1.1,hi:"Yo, I'm Arcas! What are we doing today?"},
 {id:"perseus",name:"Perseus",g:"m",acc:"American",desc:"Friendly and casual",c:["#8ee6a8","#2f9e5b"],want:MALE,lang:/en-US/i,pitch:1,rate:1.02,hi:"Hey, I'm Perseus. What's up?"},
 {id:"angus",name:"Angus",g:"m",acc:"Irish",desc:"Warm Irish accent",c:["#a8f0d0","#1f8a70"],want:MALE,lang:/en-(IE|GB)/i,pitch:.97,rate:1,hi:"Hello there, I'm Angus. Grand to meet you!"},
 {id:"orpheus",name:"Orpheus",g:"m",acc:"American",desc:"Storyteller",c:["#d0b0ff","#5a3fa0"],want:MALE,lang:/en-US/i,pitch:.94,rate:.97,hi:"Hi, I'm Orpheus. Want to hear a story?"},
 {id:"helios",name:"Helios",g:"m",acc:"British",desc:"Smart British accent",c:["#7ee0c3","#2f6f9e"],want:MALE,lang:/en-GB/i,pitch:.96,rate:1,hi:"Hello, I'm Helios. What shall we talk about?"},
 {id:"zeus",name:"Zeus",g:"m",acc:"American",desc:"Strong and bold",c:["#ffb08a","#9e2f2f"],want:MALE,lang:/en-US/i,pitch:.85,rate:.97,hi:"I'm Zeus. Let's do something legendary."}
];
const OLD_VOICE={nova:"asteria",blaze:"arcas",sage:"helios"};
function vPersona(){const id=OLD_VOICE[S.voicePersona]||S.voicePersona;return VOICES.find(v=>v.id===id)||VOICES[0]}
function bestVoice(p=vPersona()){
 const vs=speechSynthesis.getVoices();
 const en=vs.filter(v=>/^en/i.test(v.lang)),nice=v=>/natural|neural|online/i.test(v.name)?2:/google/i.test(v.name)?1:0;
  const score=v=>(p.want.test(v.name)?4:0)+(p.lang.test(v.lang)?2:0)+nice(v)-((p.want===FEM?MALE:FEM).test(v.name)?3:0);
 return [...en].sort((a,b)=>score(b)-score(a))[0]||vs[0];
}
const vAvatar=v=>`<span class="vav" style="background:radial-gradient(circle at 35% 30%,#fff8 0,transparent 35%),linear-gradient(135deg,${v.c[0]},${v.c[1]})"></span>`;

// ----- speech player: plays sentences one after another, realistic server voice first -----
const TTS={q:[],playing:false,gen:0,server:true,audio:null,onStart:null,onIdle:null};
function ttsSplit(t){const out=[];let cur="";for(const s of t.match(/[^.!?]+[.!?]*\s*/g)||[t]){if((cur+s).length>480&&cur){out.push(cur);cur=""}cur+=s}if(cur.trim())out.push(cur);return out}
function ttsFetch(text){
 const p=vPersona();
 return fetch(`${OWN_IMG}/speak?voice=${p.id}&text=${encodeURIComponent(text)}`).then(r=>{
  if(!r.ok||!/audio/.test(r.headers.get("content-type")||""))throw new Error("no voice");return r.blob()}).then(b=>b.size>200?URL.createObjectURL(b):null);
}
function ttsAdd(text){
 const t=speakable(text);if(!t)return;
 for(const piece of ttsSplit(t)){
  const lang=userLang()||detectLang(piece);
  TTS.q.push({text:piece,lang,url:lang==="en"&&TTS.server&&OWN_IMG?ttsFetch(piece).catch(()=>{TTS.server=false;return null}):Promise.resolve(null)});
 }
 if(!TTS.playing)ttsNext(TTS.gen);
}
function browserSay(text,done,lang="en"){
 let once=false;const d=done;done=()=>{if(!once){once=true;d()}};
 if(!("speechSynthesis" in window)){done();return}
 const u=new SpeechSynthesisUtterance(text),p=vPersona();
 let v=null;
 if(lang!=="en"){const vs=speechSynthesis.getVoices().filter(x=>x.lang.toLowerCase().startsWith(lang));v=vs.find(x=>/natural|neural|online|google/i.test(x.name))||vs[0];u.lang=(LANGS.find(l=>l[0]===lang)||[])[2]||lang}
 else v=bestVoice(p);
 if(v){u.voice=v;u.lang=v.lang}
 u.rate=(S.vSpeed||1)*(lang==="en"?p.rate:1);u.pitch=Math.max(0,Math.min(2,(S.vPitch||1)*(lang==="en"?p.pitch:1)));u.onend=u.onerror=done;speechSynthesis.speak(u);
}
async function ttsNext(g){
 if(g!==TTS.gen)return;
 const it=TTS.q.shift();
 if(!it){TTS.playing=false;TTS.onIdle?.();return}
 if(!TTS.playing){TTS.playing=true;TTS.onStart?.()}
 const url=await it.url;if(g!==TTS.gen)return;
 const next=()=>{if(url)URL.revokeObjectURL(url);ttsNext(g)};
 if(url){
  let fell=false;const fallback=()=>{if(fell||g!==TTS.gen)return;fell=true;if(url)URL.revokeObjectURL(url);browserSay(it.text,()=>ttsNext(g),it.lang)};
  const a=TTS.audio||(TTS.audio=new Audio());const sp=S.vSpeed||1,pt=S.vPitch||1;a.preservesPitch=pt===1;a.playbackRate=Math.max(.5,Math.min(2,sp*pt));a.onended=()=>{if(!fell){fell=true;next()}};a.onerror=fallback;a.src=url;
  try{await a.play()}catch{fallback()}
 }else browserSay(it.text,next,it.lang);
}
function ttsStop(){TTS.gen++;TTS.q=[];TTS.playing=false;try{TTS.audio?.pause()}catch{}if("speechSynthesis" in window)speechSynthesis.cancel()}
function ttsUnlock(){ // phones only allow sound after a tap, so warm up the player during the tap
 try{const a=TTS.audio||(TTS.audio=new Audio());a.src="data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//tQAAAAAAAAAAAAAAAAAAAAAAAASW5mbwAAAA8AAAACAAABhgC7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7//////////////////////////////////////////////////////////////////8AAAAATGF2YzU4LjEzAAAAAAAAAAAAAAAAJAAAAAAAAAAAAYYoRBqpAAAAAAD/+xBkAA/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV";a.play().catch(()=>{})}catch{}
}

function vSet(state,cap){
 V.state=state;const o=$("#voice");if(!o)return;
 o.dataset.state=state;
 $("#vStatus").textContent={listening:V.muted?"Mic is off. Tap the mic to talk":"Listening…",hearing:"Listening…",thinking:"Thinking…",speaking:"Tap the circle to interrupt",idle:"Tap the circle to talk"}[state]||"";
 if(cap!==undefined)$("#vCap").textContent=cap;
}
function vSay(text){ttsAdd(text)}
// speak whole sentences while the answer is still being written, so it starts talking fast
function vFeed(full,final){
 const t=String(full||""),rest=t.slice(V.spokenUpto);
 if(!final){
  let chunk="",re=/[\s\S]*?([.!?]+["')\]]?\s+|\n\n)/y,mm;
  while((mm=re.exec(rest))){chunk+=mm[0];if(re.lastIndex>=rest.length)break}
  if((chunk.match(/```/g)||[]).length%2)return; // wait until a code block is finished
  if(chunk.trim().length>1){V.spokenUpto+=chunk.length;vSay(chunk)}
 }else{
  if(rest.trim())vSay(rest);
  V.spokenUpto=t.length;V.doneText=true;
  if(!TTS.playing)vAfterSpeech();
 }
}
function vAfterSpeech(){if(!V.on)return;setTimeout(()=>{if(V.on&&V.state!=="hearing"&&!TTS.playing)vListen()},300)}
function vListen(){
 if(!V.on)return;
 if(V.muted){vSet("listening");return}
 if(!SR){vSet("idle","Your browser can't hear speech. Try Chrome or Edge, or type instead.");return}
 try{V.rec?.abort()}catch{}
 // keeps listening through short pauses, then sends after you stop talking
 const r=new SR();V.rec=r;r.lang=(LANGS.find(l=>l[0]===userLang())||[])[2]||navigator.language||"en-US";r.interimResults=true;r.continuous=true;r.maxAlternatives=1;
 let heard="",sent=false;
 const finish=()=>{if(sent)return;sent=true;clearTimeout(V.silence);try{r.stop()}catch{}};
 r.onresult=e=>{
  let fin="",tmp="";
  for(const x of e.results)(x.isFinal?(fin+=x[0].transcript+" "):(tmp+=x[0].transcript));
  heard=(fin+tmp).replace(/\s+/g," ").trim();vSet("hearing",heard);
  clearTimeout(V.silence);V.silence=setTimeout(finish,tmp?2000:1300);   // wait a little longer if you're mid-sentence
 };
 r.onerror=e=>{if(e.error==="not-allowed"||e.error==="service-not-allowed"){V.muted=true;vSet("listening","Allow the microphone to talk with Phobos.");$("#vMic").classList.add("off")}};
 r.onend=()=>{clearTimeout(V.silence);if(V.rec!==r)return;V.rec=null;if(!V.on)return;
  const said=heard.trim();
  if(said){V.noSpeech=0;vAsk(said)}
  else if(!V.muted&&V.state!=="thinking"&&V.state!=="speaking"){if(++V.noSpeech>8){vSet("idle","");return}setTimeout(vListen,150)}};
 try{r.start();vSet("listening",V.state==="idle"?"":$("#vCap").textContent)}catch{setTimeout(vListen,400)}
}
async function vAsk(text){
 vSet("thinking",text);
 V.spokenUpto=0;V.doneText=false;ttsStop();
 voiceTap=c=>{if(!V.on)return;vFeed(c,false);const s=speakable(c);if(s)$("#vCap").textContent=s.length>220?"…"+s.slice(-220):s};
 if(busy){vSet("idle","Phobos is still busy. Try again in a second.");voiceTap=null;return}
 await send(text,{voice:true});
 voiceTap=null;
 const last=cur?.messages[cur.messages.length-1];
 if(!V.on)return;
 if(last?.image&&!last.ai){vSay("Here's your picture! It's in the chat.");V.doneText=true;return}
 vFeed(last?.content||"Sorry, I didn't catch that.",true);
}
function openVoice(){
 if(!SR)toast("Your browser can't hear speech. Try Chrome or Edge for full voice mode.");
 ttsUnlock();
 if(!$("#voice")){
  const d=document.createElement("div");d.id="voice";d.setAttribute("role","dialog");d.setAttribute("aria-label","Voice mode");
  d.innerHTML=`<div class="vtop"><span class="vbrand"><svg><use href="#logo"/></svg>Phobos voice</span><button class="vpick" id="vPickBtn" aria-haspopup="true"></button></div>
   <div class="vsheet" id="vSheet" hidden><div class="vfil" id="vFil"><button data-vf="all" class="on">All</button><button data-vf="f">Female</button><button data-vf="m">Male</button><button data-vf="acc">Accents</button></div><div class="vgrid" id="vGrid"></div>
    <label class="vsl">Speed <span id="vSpV"></span><input type="range" id="vSpeed" min="0.7" max="1.5" step="0.05"></label>
    <label class="vsl">Pitch <span id="vPtV"></span><input type="range" id="vPitch" min="0.8" max="1.25" step="0.05"></label>
    <p class="vsh2">English uses realistic voices. Other languages use your device's voices.</p></div>
   <button class="vorb" id="vOrb" aria-label="Talk or interrupt"><span class="vring r1"></span><span class="vring r2"></span><span class="vcore"></span></button>
   <p class="vstatus" id="vStatus"></p><p class="vcap" id="vCap"></p>
   <div class="vbar"><button class="vbtn" id="vMic" aria-label="Mute or unmute microphone"><svg><use href="#i-mic"/></svg></button><button class="vbtn vend" id="vEnd" aria-label="End voice mode"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg></button></div>`;
  document.body.append(d);
  $("#vEnd").onclick=closeVoice;
  $("#vOrb").onclick=()=>{if(V.state==="speaking"||TTS.playing){ttsStop();V.doneText=true;vListen()}else if(V.state==="idle"||V.state==="listening"&&V.muted){V.muted=false;$("#vMic").classList.remove("off");V.noSpeech=0;vListen()}};
  $("#vMic").onclick=()=>{V.muted=!V.muted;$("#vMic").classList.toggle("off",V.muted);if(V.muted){try{V.rec?.abort()}catch{};V.rec=null;vSet("listening")}else{V.noSpeech=0;vListen()}};
  const fill=()=>{const p=vPersona();
   $("#vPickBtn").innerHTML=`${vAvatar(p)}${p.name}<svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
   const f=V.filter||"all",list=VOICES.filter(v=>f==="all"||(f==="acc"?v.acc!=="American":v.g===f));
   $("#vGrid").innerHTML=list.map(v=>`<button class="vcard${v.id===p.id?" on":""}" data-voice="${v.id}">${vAvatar(v)}<b>${v.name}</b><small>${v.desc}</small><i>${v.g==="f"?"Female":"Male"} · ${v.acc}</i></button>`).join("");
   $("#vSpeed").value=S.vSpeed||1;$("#vPitch").value=S.vPitch||1;$("#vSpV").textContent=(+(S.vSpeed||1)).toFixed(2)+"×";$("#vPtV").textContent=(+(S.vPitch||1)).toFixed(2)+"×"};
  fill();
  $("#vPickBtn").onclick=()=>{$("#vSheet").hidden=!$("#vSheet").hidden};
  $("#vFil").onclick=e=>{const b=e.target.closest("[data-vf]");if(!b)return;V.filter=b.dataset.vf;$("#vFil").querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b));fill()};
  let slT=0;const slide=(k,el)=>{S[k]=+el.value;saveS();fill();clearTimeout(slT);slT=setTimeout(()=>{ttsStop();V.doneText=true;vSay("This is how I sound now.")},350)};
  $("#vSpeed").oninput=e=>slide("vSpeed",e.target);$("#vPitch").oninput=e=>slide("vPitch",e.target);
  $("#vGrid").onclick=e=>{const b=e.target.closest("[data-voice]");if(!b)return;S.voicePersona=b.dataset.voice;saveS();fill();
   try{V.rec?.abort()}catch{};V.rec=null;ttsStop();V.doneText=true;vSay(vPersona().hi)};
  d.addEventListener("keydown",e=>{if(e.key==="Escape"){if(!$("#vSheet").hidden)$("#vSheet").hidden=true;else closeVoice()}});
 }
 TTS.onStart=()=>{if(V.on)vSet("speaking")};
 TTS.onIdle=()=>{if(V.on&&V.doneText)vAfterSpeech()};
 V.on=true;V.muted=false;V.noSpeech=0;$("#vMic").classList.remove("off");
 $("#voice").classList.add("open");document.body.classList.add("voicing");
 ttsStop();V.doneText=true;
 vSet("speaking","");vSay(firstName()?`Hey ${firstName()}! What's up?`:"Hey! What's up?");
 $("#vEnd").focus();
}
function closeVoice(){
 V.on=false;voiceTap=null;ttsStop();try{V.rec?.abort()}catch{};V.rec=null;TTS.onStart=TTS.onIdle=null;
 $("#voice")?.classList.remove("open");document.body.classList.remove("voicing");renderChat();
}
$("#voiceBtn").onclick=openVoice;
// HD pictures: bigger drawing AI, takes longer, best quality
function renderHD(){const b=$("#stHD");if(b)b.setAttribute("aria-pressed",S.imgHD?"true":"false")}
$("#stHD").onclick=()=>{S.imgHD=!S.imgHD;saveS();renderHD();renderStudio();toast(S.imgHD?"HD on: best quality, takes a bit longer (15 credits)":"HD off: fast pictures (5 credits)")};
renderHD();
function renderTwo(){const b=$("#stTwo");if(b)b.setAttribute("aria-pressed",S.imgTwo?"true":"false")}
$("#stTwo").onclick=()=>{S.imgTwo=!S.imgTwo;saveS();renderTwo();renderStudio();toast(S.imgTwo?"Making 2 versions each time. Pick your favorite!":"Making 1 picture at a time")};
renderTwo();


// ================= rendering =================
const FOLLOWUPS=[["Explain it simpler","Can you explain that more simply, like I'm new to it?"],["Give an example","Can you give me an example?"],["Quiz me on this","Quiz me on this with 3 questions, one at a time."],["Tell me more","Tell me more about this."]];
function msgHTML(m,i,last){
 if(m.role==="user"){
  const canEdit=!busy&&cur&&i===cur.messages.length-2;
  return `<div class="msg user${canEdit?" edit":""}"><div class="ubody">${m.files?.length?fileChipsHTML(m.files):""}<div class="bub" dir="auto">${esc(m.content)}</div>${canEdit?`<div class="acts" style="justify-content:flex-end"><button data-edit>Edit</button></div>`:""}</div></div>`;
 }
 const live=last&&busy;
 const body=m.status?`<span class="shimmer">${esc(m.status)}</span>`:md(m.content);
 const okImg=m.image&&/^(data:image\/|https:\/\/)/.test(m.image);
 const img=okImg?`<figure class="gen"><img src="${esc(m.image)}" alt="${esc(m.alt||"Image made by Phobos")}"></figure>`:m.imgGone?`<p class="status">(This image was removed to save space.)</p>`:"";
 const acts=live?"":`<div class="acts"><button data-copy="${i}">Copy</button>${"speechSynthesis" in window?`<button data-speak="${i}">Read aloud</button>`:""}${okImg?`<a href="${esc(m.image)}" download="orthosie-image.jpg">Download</a>`:""}${last?`<button data-retry>${okImg?"New version":"Retry"}</button>`:""}${m.upgrade&&last?`<button data-open="plans">See plans</button>`:""}</div>${last&&m.ai&&!m.status?`<div class="fups">${(m.next?.length?m.next.map(q=>[q,q]):FOLLOWUPS).map(([l,q])=>`<button class="fup" data-sug="${esc(q)}">${esc(l)}</button>`).join("")}</div>`:""}`;
 const drawing=m.drawing?`<div class="drawph"><span class="shimmer">Drawing a picture for you…</span></div>`:"";
 return `<div class="msg ai"><svg><use href="#logo"/></svg><div class="body">${m.imgTop?img+drawing:""}<div class="bub${live?" typing":""}" dir="auto">${body}</div>${m.imgTop?"":img}${m.imgTop?"":drawing}${m.status?"":sourcesHTML(m.sources)}${acts}</div></div>`;
}
function renderChat(){
 const ms=cur?cur.messages:[];
 if(!ms.length){
  const pick=[...SUGGESTIONS].sort(()=>Math.random()-.5).filter((s,i,a)=>a.findIndex(x=>x.t===s.t)===i).slice(0,4);
  $("#msgs").innerHTML=`<div class="hero"><svg><use href="#logo"/></svg><h1>${firstName()?`${greeting()}, ${esc(firstName())}`:"What can I help with?"}</h1><div class="chips">${pick.map(s=>`<button class="chip" data-sug="${esc(s.q)}" data-img="${s.img?1:""}">${esc(s.t)}<small>${esc(s.s)}</small></button>`).join("")}</div></div>`;
 }else $("#msgs").innerHTML=ms.map((m,i)=>msgHTML(m,i,i===ms.length-1)).join("");
 const s=$("#scroll");s.scrollTop=s.scrollHeight;
 document.title=cur?`${cur.title} – Orthosie AI`:"Orthosie AI – Free AI Assistant";
}
function paintLast(m){
 const el=$("#msgs").lastElementChild;
 if(!el||!el.classList.contains("ai")){renderChat();return}
 const b=el.querySelector(".bub");
 b.innerHTML=m.status?`<span class="shimmer">${esc(m.status)}</span>`:md(m.content);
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
function grow(){const t=$("#input");t.style.height="auto";t.style.height=Math.min(t.scrollHeight,220)+"px";if(!busy)$("#send").disabled=!t.value.trim()&&!(typeof pending!=="undefined"&&pending.length)}
function setBusy(v){
 busy=v;const b=$("#send");
 b.innerHTML=`<svg><use href="#i-${v?"stop":"up"}"/></svg>`;b.setAttribute("aria-label",v?"Stop":"Send");
 b.disabled=v?false:!$("#input").value.trim();
}
function renderImgOpts(){
 $("#styleSeg").innerHTML=STYLES.map(([id,label])=>`<button type="button" class="seg${S.imgStyle===id?" on":""}" data-style="${id}">${plain(label)}</button>`).join("");
 $("#imgSize").value=S.imgSize;
}
function setImgMode(on){
 imgMode=on;const t=$("#imgTool");t.classList.toggle("on",on);t.setAttribute("aria-pressed",on);
 $("#imgOpts").hidden=!on;if(on)renderImgOpts();
 $("#input").placeholder=on?"Describe the image you want":"Ask Phobos anything";renderCredits();
}
$("#input").addEventListener("input",grow);
$("#input").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&S.enter&&!e.isComposing){e.preventDefault();if(!busy)send($("#input").value)}});
$("#form").addEventListener("submit",e=>{e.preventDefault();if(busy)stopFn?.();else send($("#input").value)});
$("#imgTool").onclick=()=>{setImgMode(!imgMode);$("#input").focus()};
$("#styleSeg").onclick=e=>{const b=e.target.closest("[data-style]");if(!b)return;S.imgStyle=b.dataset.style;saveS();renderImgOpts()};
$("#imgSize").onchange=e=>{S.imgSize=e.target.value;saveS()};
$("#newChat").onclick=()=>{if(busy)stopFn?.();cur=null;setImgMode(false);showStudio(false);renderList();renderChat();closeSide();$("#input").focus()};
$("#mNew").onclick=()=>{$("#newChat").click();$("#input").blur()};
// ================= image studio (its own tab) =================
// Pictures are saved in the browser's IndexedDB so they don't fill up chat storage.
const gdb={
 open(){return this.p||(this.p=new Promise((res,rej)=>{try{const r=indexedDB.open("orthosie-images",1);r.onupgradeneeded=()=>r.result.createObjectStore("img",{keyPath:"id"});r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)}catch(e){rej(e)}}))},
 async run(mode,fn){const db=await this.open();return new Promise((res,rej)=>{const tx=db.transaction("img",mode);const out=fn(tx.objectStore("img"));tx.oncomplete=()=>res(out&&out.result);tx.onerror=()=>rej(tx.error)})},
 all(){return this.run("readonly",s=>s.getAll())},
 put(v){return this.run("readwrite",s=>s.put(v))},
 del(id){return this.run("readwrite",s=>s.delete(id))}
};
const IDEAS=["A blocky castle floating in the sky at sunset","A cat astronaut exploring the Moon","A dragon made of crystals in a glowing cave","A futuristic city with flying cars at night","A cozy treehouse in a giant forest","A robot chef cooking pancakes","An underwater base with friendly sharks","A knight fighting a giant slime","A volcano island with a hidden treasure chest","A fox reading a book under a cherry blossom tree","A space station orbiting Saturn","A race car made of candy","A waterfall flowing into the clouds","A hamster superhero flying over a city"];
const STYLE_ART={auto:"linear-gradient(135deg,#6d5efc,#3ac7e8)",realistic:"linear-gradient(135deg,#3b4a5a,#a7b4bf)",cartoon:"linear-gradient(135deg,#ffb347,#ff5f6d)",anime:"linear-gradient(135deg,#ff9a9e,#a18cd1)","3d":"linear-gradient(135deg,#43cea2,#185a9d)",blocky:"linear-gradient(135deg,#56ab2f,#a8e063)",pixel:"repeating-linear-gradient(45deg,#2b2d42 0 8px,#8d99ae 8px 16px)",watercolor:"linear-gradient(135deg,#c9d6ff,#e2e2e2 50%,#fbc2eb)",sketch:"repeating-linear-gradient(-45deg,#f5f5f4 0 3px,#d6d3d1 3px 4px)"};
const plain=l=>l.replace(/^\S+\s/,"");
const RATIO={square:"1/1",wide:"1344/768",tall:"768/1344"};
let studioOn=false,stBusy=false,stCtl=null,gallery=[],lbItem=null,stPending=null;
function showStudio(on){
 studioOn=on;$("#studio").hidden=!on;$("#scroll").hidden=on;$(".composer").hidden=on;
 $("#imagesBtn").classList.toggle("on",on);
 $("#pick").parentElement.style.visibility=on?"hidden":"";
 if(on){renderStudio();renderGallery()}
}
function renderStudio(){
 $("#stStyles").innerHTML=STYLES.map(([id,label])=>`<button type="button" class="stile${S.imgStyle===id?" on":""}" data-style="${id}" aria-pressed="${S.imgStyle===id}"><span class="sw" style="background:${STYLE_ART[id]}"></span><span class="sl">${plain(label)}</span></button>`).join("");
 $("#stShape").innerHTML=Object.keys(RATIO).map(k=>`<button type="button" class="shp${S.imgSize===k?" on":""}" data-shape="${k}" title="${k[0].toUpperCase()+k.slice(1)}" aria-label="${k}"><span style="aspect-ratio:${RATIO[k]}"></span></button>`).join("");
 const l=creditsLeft();$("#stCost").textContent=`${imgCost()*(S.imgTwo?2:1)} credits${l===Infinity?"":" · "+l+" left"}`;
 const g=$("#stGo");g.innerHTML=`<svg><use href="#i-${stBusy?"stop":"up"}"/></svg>`;g.setAttribute("aria-label",stBusy?"Stop":"Create image");
 g.disabled=!stBusy&&!$("#stPrompt").value.trim();
}
async function loadGallery(){try{gallery=(await gdb.all()).sort((a,b)=>b.t-a.t)}catch{gallery=[]}}
async function renderGallery(){
 await loadGallery();
 const tiles=[];
 if(stPending)for(let k=0;k<(stPending.n||1);k++)tiles.push(`<div class="gt pending" style="aspect-ratio:${RATIO[stPending.size]}"><div class="shine"></div><span>${S.imgHD?"Creating in HD":"Creating image"}</span></div>`);
 for(const g of gallery)tiles.push(`<button class="gt" data-gi="${g.id}" style="aspect-ratio:${RATIO[g.size]||"1/1"}"><img src="${g.src}" alt="${esc(g.prompt)}" loading="lazy"><span class="cap">${esc(g.prompt)}</span></button>`);
 $("#galHead").hidden=!tiles.length;
 $("#gal").innerHTML=tiles.join("");
 $("#galEmpty").hidden=!!tiles.length;
}
async function studioCreate(){
 if(stBusy){stCtl?.stop?.();return}
 const p=$("#stPrompt").value.trim();if(!p){$("#stPrompt").focus();return}
 const n=S.imgTwo?2:1;
 try{need(imgCost()*n)}catch{toast("You're out of credits for today. They refill at midnight.");return}
 stBusy=true;stCtl={};stPending={size:S.imgSize,n};$("#stErr").hidden=true;renderStudio();renderGallery();
 try{
  const full=await smartImgPrompt(p);
  // make 1 or 2 versions at the same time (each gets its own random seed)
  const ctls=Array.from({length:n},()=>({}));stCtl.stop=()=>ctls.forEach(c=>c.stop?.());
  const res=await Promise.allSettled(ctls.map(c=>makeImage(full,c)));
  const ok=res.filter(r=>r.status==="fulfilled").map(r=>r.value);
  if(!ok.length)throw res[0].reason;
  const items=ok.map((src,k)=>({id:uid(),src,prompt:p,full,style:S.imgStyle,size:S.imgSize,t:Date.now()+k}));
  for(const it of items){try{await gdb.put(it)}catch{toast("Couldn't save to your gallery")}}
  spend(imgCost()*ok.length);stPending=null;await renderGallery();
  if(items.length>1)toast("2 versions made! Tap the one you like best.");else openLightbox(items[0]);
 }catch(e){
  stPending=null;renderGallery();
  if(e.kind!=="stopped"){$("#stErr").hidden=false;$("#stErr").textContent=e.kind==="daily"?"Today's free picture power is used up. It refills at 6 PM Central. 😴":e.kind==="blocked"?"That picture isn't allowed. Try a different idea!":e.kind==="credits"?"You're out of credits for today. They refill at midnight.":"The picture maker didn't respond. Please try again."}
 }finally{stBusy=false;stCtl=null;renderStudio()}
}
function openLightbox(g){
 lbItem=g;$("#lbImg").src=g.src;$("#lbImg").alt=g.prompt;$("#lbPrompt").textContent=g.prompt;
 const lf=$("#lbFull");if(lf){lf.hidden=!g.full;lf.querySelector("p").textContent=g.full||""}
 $("#lbStyle").textContent=plain((STYLES.find(s=>s[0]===g.style)||STYLES[0])[1]);
 $("#lbDl").href=g.src;$("#lbDl").download="orthosie-"+g.prompt.toLowerCase().replace(/[^a-z0-9]+/g,"-").slice(0,40)+".jpg";
 $("#lb").hidden=false;
}
function closeLightbox(){$("#lb").hidden=true;lbItem=null}
$("#imagesBtn").onclick=()=>{if(busy)stopFn?.();showStudio(true);closeSide();setTimeout(()=>$("#stPrompt").focus(),50)};
$("#stForm").onsubmit=e=>{e.preventDefault();studioCreate()};
$("#stPrompt").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();studioCreate()}});
$("#stPrompt").addEventListener("input",()=>{const t=$("#stPrompt");t.style.height="auto";t.style.height=Math.min(t.scrollHeight,200)+"px";renderStudio()});
$("#stIdea").onclick=()=>{$("#stPrompt").value=pickOne(IDEAS);renderStudio();$("#stPrompt").focus()};
$("#stStyles").onclick=e=>{const b=e.target.closest("[data-style]");if(!b)return;S.imgStyle=b.dataset.style;saveS();renderStudio()};
$("#stShape").onclick=e=>{const b=e.target.closest("[data-shape]");if(!b)return;S.imgSize=b.dataset.shape;saveS();renderStudio()};
$("#gal").onclick=e=>{const b=e.target.closest("[data-gi]");if(!b)return;const g=gallery.find(x=>x.id===b.dataset.gi);if(g)openLightbox(g)};
$("#lb").onclick=e=>{if(e.target.id==="lb"||e.target.classList.contains("lbstage")||e.target.closest("[data-lbclose]"))closeLightbox()};
$("#lbAgain").onclick=()=>{if(!lbItem)return;$("#stPrompt").value=lbItem.prompt;closeLightbox();studioCreate()};
$("#lbEdit").onclick=()=>{if(!lbItem)return;$("#stPrompt").value=lbItem.prompt;closeLightbox();renderStudio();$("#stPrompt").focus()};
$("#lbDel").onclick=async()=>{if(!lbItem)return;try{await gdb.del(lbItem.id)}catch{}closeLightbox();renderGallery();toast("Image deleted")};
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("#lb").hidden)closeLightbox()});


// ================= chat organization: pins, folders, rename, export =================
let folders=store.get("folders",[]);
const saveFolders=()=>store.set("folders",folders);
let lastDeleted=null;
function chatSnippet(c,q){
 for(const m of c.messages){const t=String(m.content||"");const i=t.toLowerCase().indexOf(q);if(i>=0)return (i>30?"…":"")+t.slice(Math.max(0,i-30),i+60).replace(/\s+/g," ")}
 return "";
}
function itemHTML(c,q){
 const snip=q&&!c.title.toLowerCase().includes(q)?chatSnippet(c,q):"";
 return `<div class="item${c===cur?" on":""}" data-id="${esc(c.id)}" role="button" tabindex="0">${c.pinned?`<svg class="pin"><use href="#i-pin"/></svg>`:""}<span class="it"><span class="tt">${esc(c.title)}</span>${snip?`<small>${esc(snip)}</small>`:""}</span><button class="x" data-more="${esc(c.id)}" aria-label="Chat options"><svg><use href="#i-dots"/></svg></button></div>`;
}
function renderList(){
 const q=$("#chatSearch").value.trim().toLowerCase();
 const match=c=>!q||c.title.toLowerCase().includes(q)||c.messages.some(m=>String(m.content||"").toLowerCase().includes(q));
 const shown=chats.filter(match);
 if(!shown.length&&!folders.length){$("#list").innerHTML=`<p class="lab" style="padding:4px 10px">${q?"No chats found":"No chats yet"}</p>`;return}
 const out=[];
 const pinned=shown.filter(c=>c.pinned);
 if(pinned.length)out.push(`<div class="lab">Pinned</div>`,...pinned.map(c=>itemHTML(c,q)));
 for(const f of folders){
  const inF=shown.filter(c=>!c.pinned&&c.folder===f.id);
  if(q&&!inF.length)continue;
  out.push(`<div class="fold${f.open===false?" shut":""}" data-fold="${esc(f.id)}" role="button" tabindex="0" aria-expanded="${f.open!==false}"><svg class="chev"><use href="#i-down"/></svg><svg class="fi"><use href="#i-folder"/></svg><span class="tt">${esc(f.name)}</span><em>${inF.length||""}</em><button class="x" data-fmore="${esc(f.id)}" aria-label="Folder options"><svg><use href="#i-dots"/></svg></button></div>`);
  if(f.open!==false||q)out.push(`<div class="fkids">${inF.map(c=>itemHTML(c,q)).join("")||`<p class="fempty">Empty folder</p>`}</div>`);
 }
 const rest=shown.filter(c=>!c.pinned&&!folders.some(f=>f.id===c.folder));
 if(rest.length)out.push(...(pinned.length||folders.length?[`<div class="lab">Recent</div>`]:[]),...rest.map(c=>itemHTML(c,q)));
 $("#list").innerHTML=out.join("");
}
function closeCtx(){$("#ctx").hidden=true;$("#ctx").innerHTML=""}
function openCtx(anchor,items){
 const m=$("#ctx");
 m.innerHTML=items.map(it=>it==="-"?`<hr>`:`<button type="button" data-act="${it[0]}"${it[3]?` class="danger"`:""}>${it[2]?`<svg><use href="#i-${it[2]}"/></svg>`:"<i></i>"}${esc(it[1])}</button>`).join("");
 m.hidden=false;
 const r=anchor.getBoundingClientRect(),w=m.offsetWidth,h=m.offsetHeight;
 m.style.left=Math.max(8,Math.min(innerWidth-w-8,r.right-w))+"px";
 m.style.top=(r.bottom+h+8>innerHeight?Math.max(8,r.top-h-4):r.bottom+4)+"px";
 m.querySelector("button")?.focus();
}
function chatMenu(id,anchor){
 const c=chats.find(x=>x.id===id);if(!c)return;
 const items=[["pin",c.pinned?"Unpin":"Pin","pin"],["rename","Rename","new"]];
 items.push("-");
 for(const f of folders)if(c.folder!==f.id)items.push(["move:"+f.id,"Move to "+f.name,"folder"]);
 if(c.folder&&folders.some(f=>f.id===c.folder))items.push(["move:","Remove from folder","folder"]);
 items.push(["newfolder","New folder with this chat","plus"],"-",["share","Share link","globe"],["export","Export as Markdown","dl"],["delete","Delete","trash",true]);
 openCtx(anchor,items);
 $("#ctx").onclick=e=>{
  const a=e.target.closest("[data-act]")?.dataset.act;if(!a)return;closeCtx();
  if(a==="pin"){c.pinned=!c.pinned;saveChats();renderList();toast(c.pinned?"Pinned":"Unpinned")}
  else if(a==="rename")startRename(c);
  else if(a.startsWith("move:")){c.folder=a.slice(5)||undefined;saveChats();renderList();toast(c.folder?"Moved":"Removed from folder")}
  else if(a==="newfolder"){const f=addFolder();c.folder=f.id;saveChats();renderList();startFolderRename(f)}
  else if(a==="share")shareChat(c);
  else if(a==="export")exportChat(c);
  else if(a==="delete")deleteChat(c.id);
 };
}
function folderMenu(id,anchor){
 const f=folders.find(x=>x.id===id);if(!f)return;
 openCtx(anchor,[["rename","Rename folder","new"],["delete","Delete folder","trash",true]]);
 $("#ctx").onclick=e=>{
  const a=e.target.closest("[data-act]")?.dataset.act;if(!a)return;closeCtx();
  if(a==="rename")startFolderRename(f);
  else{folders=folders.filter(x=>x!==f);for(const c of chats)if(c.folder===f.id)delete c.folder;saveFolders();saveChats();renderList();toast("Folder deleted. Its chats were kept.")}
 };
}
function inlineEdit(el,value,done){
 const inp=document.createElement("input");inp.className="ren";inp.value=value;inp.maxLength=80;inp.setAttribute("aria-label","New name");
 el.replaceWith(inp);inp.focus();inp.select();
 let fin=false;const end=ok=>{if(fin)return;fin=true;done(ok?inp.value.trim():"")};
 inp.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();end(true)}else if(e.key==="Escape")end(false);e.stopPropagation()};
 inp.onblur=()=>end(true);inp.onclick=e=>e.stopPropagation();
}
function startRename(c){
 const el=$(`#list .item[data-id="${CSS.escape(c.id)}"] .tt`);if(!el)return;
 inlineEdit(el,c.title,v=>{if(v)c.title=v;saveChats();renderList()});
}
function startFolderRename(f){
 const el=$(`#list .fold[data-fold="${CSS.escape(f.id)}"] .tt`);if(!el)return;
 inlineEdit(el,f.name,v=>{if(v)f.name=v;saveFolders();renderList()});
}
function addFolder(){const f={id:uid(),name:"New folder",open:true};folders.push(f);saveFolders();renderList();return f}
function deleteChat(id){
 const i=chats.findIndex(c=>c.id===id);if(i<0)return;
 lastDeleted={chat:chats[i],i};chats.splice(i,1);if(cur?.id===id)cur=null;
 saveChats();renderList();renderChat();
 toast("Chat deleted",["Undo",()=>{if(!lastDeleted)return;chats.splice(Math.min(lastDeleted.i,chats.length),0,lastDeleted.chat);lastDeleted=null;saveChats();renderList()}]);
}
function chatMarkdown(c){
 const lines=[`# ${c.title}`,"",`*Exported from Orthosie AI on ${new Date().toLocaleString()}*`,""];
 for(const m of c.messages){
  if(m.role==="system")continue;
  lines.push(m.role==="user"?"## You":"## Phobos","",m.image?`*(Image: ${m.alt||"made by Phobos"})*`:String(m.content||""),"");
 }
 return lines.join("\n");
}
function download(name,text,type="text/markdown"){
 const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;document.body.append(a);a.click();
 setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000);
}
// ================= share a chat as a link (the chat is packed into the link itself, no server needed) =================
const b64u=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const unb64u=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
async function pack(obj){const st=new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream("deflate-raw"));return b64u(new Uint8Array(await new Response(st).arrayBuffer()))}
async function unpack(s){const st=new Blob([unb64u(s)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));return JSON.parse(await new Response(st).text())}
async function shareChat(c){
 const msgs=c.messages.filter(m=>m.content&&!m.failed).slice(-40).map(m=>[m.role==="user"?0:1,String(m.content).slice(0,6000)]);
 if(!msgs.length){toast("This chat is empty");return}
 try{
  const code=await pack({t:c.title,m:msgs});
  const link=location.origin+location.pathname+"#share="+code;
  if(link.length>60000){toast("This chat is too long to share as a link. Try exporting it instead.");return}
  if(navigator.share&&/Mobi|Android|iPhone/i.test(navigator.userAgent)){try{await navigator.share({title:c.title+" – Orthosie AI",url:link});return}catch{}}
  await navigator.clipboard.writeText(link);toast("Share link copied! Anyone with the link can read this chat.");
 }catch{toast("Couldn't make a share link")}
}
async function openShared(){
 const m=location.hash.match(/^#share=([\w-]+)/);if(!m)return;
 try{
  sessionStorage.setItem("ort-guest","1");hideGate();
  const d=await unpack(m[1]);
  history.replaceState(null,"",location.pathname);
  const c={id:uid(),title:"Shared: "+String(d.t||"Chat").slice(0,60),messages:d.m.map(([r,t])=>r?{role:"assistant",content:String(t),ai:true}:{role:"user",content:String(t)}),shared:true};
  chats.unshift(c);cur=c;saveChats();renderList();renderChat();
  toast("Someone shared this chat with you. You can keep chatting in it!");
 }catch{toast("That share link is broken or incomplete")}
}
setTimeout(openShared,0);
function exportChat(c){download((c.title.replace(/[^\w\- ]+/g,"").trim().slice(0,60)||"chat")+".md",chatMarkdown(c));toast("Chat exported")}
$("#newFolder").onclick=()=>{const f=addFolder();startFolderRename(f)};
document.addEventListener("click",e=>{if(e.target.isConnected&&!$("#ctx").hidden&&!e.target.closest("#ctx")&&!e.target.closest("[data-more],[data-fmore],#personaBtn,#promptBtn"))closeCtx()});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("#ctx").hidden)closeCtx()});
addEventListener("resize",closeCtx);
$("#list").addEventListener("scroll",closeCtx);
// ================= personalities and saved prompts =================
const PERSONAS=[
 ["default","Default","Balanced and friendly","spark",""],
 ["tutor","Tutor","Teaches step by step","cap","Act as a patient tutor. Teach step by step, check understanding with a quick question at the end, and guide the user to the answer instead of only giving it, unless they ask for the answer directly."],
 ["coder","Coder","Code first, fewer words","code","Act as a senior software engineer. Lead with working code, keep explanations short and precise, point out bugs and edge cases, and prefer modern best practices. For Roblox, write clean Luau that follows the tips above."],
 ["creative","Creative","Stories, ideas, fun","pen","Be imaginative and playful. Use vivid descriptions, surprising ideas and a fun voice, while staying family-friendly."],
 ["concise","Concise","Shortest useful answer","bolt","Be as brief as possible. Answer in the fewest words that fully answer the question. No intro, no outro, no follow-up question."],
 ["coach","Coach","Motivating and practical","flag","Act as an encouraging coach. Be positive and practical, break goals into small steps, and end with one clear next action."]
];
const persona=()=>PERSONAS.find(p=>p[0]===S.persona)||PERSONAS[0];
const DEFAULT_PROMPTS=[
 {id:"p1",title:"Explain like I'm new",text:"Explain this simply, like I'm completely new to it: "},
 {id:"p2",title:"Fix my code",text:"Find and fix the bug in this code, then explain what was wrong:\n\n"},
 {id:"p3",title:"Summarize",text:"Summarize this in 5 short bullet points:\n\n"},
 {id:"p4",title:"Quiz me",text:"Quiz me with 5 questions about "},
 {id:"p5",title:"Improve my writing",text:"Improve this writing. Keep my voice, fix grammar, and make it clearer:\n\n"}
];
let prompts=store.get("prompts",null)||DEFAULT_PROMPTS.map(p=>({...p}));
const savePrompts=()=>store.set("prompts",prompts);
function renderPersona(){
 const p=persona();
 $("#personaBtn").innerHTML=`<svg><use href="#i-${p[3]}"/></svg><span>${p[0]==="default"?"Style":p[1]}</span>`;
 $("#personaBtn").classList.toggle("on",p[0]!=="default");
 $("#personaBtn").setAttribute("aria-label","Answer style: "+p[1]);
}
function openPersonaMenu(){
 const m=$("#ctx");
 m.innerHTML=`<div class="mh">Answer style</div>`+PERSONAS.map(p=>`<button type="button" data-persona="${p[0]}" class="two${S.persona===p[0]||(!S.persona&&p[0]==="default")?" sel":""}"><svg><use href="#i-${p[3]}"/></svg><span><b>${p[1]}</b><small>${p[2]}</small></span>${(S.persona||"default")===p[0]?`<svg class="ck"><use href="#i-check"/></svg>`:""}</button>`).join("");
 placeCtx($("#personaBtn"));
 m.onclick=e=>{const b=e.target.closest("[data-persona]");if(!b)return;S.persona=b.dataset.persona;saveS();renderPersona();closeCtx();toast("Style: "+persona()[1]);$("#input").focus()};
}
function placeCtx(anchor,focus=true){
 const m=$("#ctx");m.hidden=false;
 const r=anchor.getBoundingClientRect(),w=m.offsetWidth,h=m.offsetHeight;
 m.style.left=Math.max(8,Math.min(innerWidth-w-8,r.left))+"px";
 m.style.top=(r.top-h-6>8?r.top-h-6:r.bottom+6)+"px";
 if(focus)m.querySelector("button")?.focus({preventScroll:true});
}
function openPromptMenu(filter="",fromSlash=false){
 const m=$("#ctx"),f=filter.toLowerCase();
 const list=prompts.filter(p=>!f||p.title.toLowerCase().includes(f)||p.text.toLowerCase().includes(f));
 const cur=$("#input").value.trim();
 m.innerHTML=`<div class="mh">Saved prompts</div>`+(list.length?list.map(p=>`<div class="prow"><button type="button" data-use="${esc(p.id)}" class="two"><svg><use href="#i-bookmark"/></svg><span><b>${esc(p.title)}</b><small>${esc(p.text.replace(/\s+/g," ").slice(0,60))}</small></span></button><button type="button" class="pdel" data-pdel="${esc(p.id)}" aria-label="Delete ${esc(p.title)}"><svg><use href="#i-x"/></svg></button></div>`).join(""):`<p class="mnote">No prompts match.</p>`)
  +`<hr><button type="button" data-psave${cur&&!cur.startsWith("/")?"":" disabled"}><svg><use href="#i-plus"/></svg>${cur&&!cur.startsWith("/")?"Save what I typed as a prompt":"Type something to save it as a prompt"}</button>`;
 placeCtx($("#promptBtn"),!fromSlash);
 m.onclick=e=>{
  const u=e.target.closest("[data-use]");
  if(u){const p=prompts.find(x=>x.id===u.dataset.use);closeCtx();if(p){const i=$("#input");i.value=p.text;i.dispatchEvent(new Event("input"));i.focus();i.setSelectionRange(i.value.length,i.value.length)}return}
  const d=e.target.closest("[data-pdel]");
  if(d){prompts=prompts.filter(x=>x.id!==d.dataset.pdel);savePrompts();openPromptMenu(filter,fromSlash);return}
  if(e.target.closest("[data-psave]:not([disabled])")){
   const text=$("#input").value.trim();const title=text.replace(/\s+/g," ").slice(0,40)+(text.length>40?"…":"");
   prompts.unshift({id:uid(),title,text:text+(/[:\s]$/.test(text)?"":" ")});savePrompts();closeCtx();toast("Prompt saved");
  }
 };
}
$("#personaBtn").onclick=e=>{e.stopPropagation();$("#ctx").hidden?openPersonaMenu():closeCtx()};
$("#promptBtn").onclick=e=>{e.stopPropagation();$("#ctx").hidden?openPromptMenu():closeCtx()};
// Typing "/" at the start opens saved prompts
$("#input").addEventListener("input",()=>{
 const v=$("#input").value;
 if(/^\/\S*$/.test(v))openPromptMenu(v.slice(1),true);
 else if(!$("#ctx").hidden&&$("#ctx .mh")?.textContent==="Saved prompts"&&v.startsWith("/")===false&&document.activeElement===$("#input"))closeCtx();
});
$("#input").addEventListener("keydown",e=>{
 if($("#ctx").hidden||!$("#input").value.startsWith("/"))return;
 if(e.key==="Enter"){const first=$("#ctx [data-use]");if(first){e.preventDefault();e.stopImmediatePropagation();first.click()}}
 else if(e.key==="Escape"){closeCtx()}
 else if(e.key==="ArrowDown"){e.preventDefault();$("#ctx [data-use]")?.focus()}
},true);
renderPersona();
// ================= calculator helper: exact math so Phobos never gets arithmetic wrong =================
function calcCheck(text){
 const found=[];
 const re=/(?:sqrt\s*\(?\s*)?[\d(][\d\s.,()+\-*/^×÷x%]*[\d)]/gi;
 for(const m of String(text).matchAll(re)){
  let e=m[0].trim();
  if(!/[+\-*/^×÷x%]|sqrt/i.test(e)||!/\d.*[+\-*/^×÷x%].*\d|sqrt/i.test(e))continue;
  if(/^\d{1,2}[\/-]\d{1,2}([\/-]\d{2,4})?$/.test(e))continue;           // looks like a date
  if(/^\d+-\d+$/.test(e)&&!/[-]\s/.test(m[0]))continue;                // ranges like 3-5
  let js=e.replace(/,(?=\d{3}\b)/g,"").replace(/×|(?<=\d)\s*x\s*(?=\d)/gi,"*").replace(/÷/g,"/").replace(/\^/g,"**")
   .replace(/(\d+(?:\.\d+)?)\s*%\s*of\s*/gi,"($1/100)*").replace(/sqrt\s*\(?\s*([\d.]+)\s*\)?/gi,"Math.sqrt($1)");
  if(!/^[\d\s.+\-*/()Mathsqrt]+$/.test(js))continue;
  try{const v=Function(`"use strict";return (${js})`)();if(typeof v==="number"&&isFinite(v)){const r=Math.abs(v)<1e15?+v.toPrecision(12):v;found.push(`${e} = ${r}`)}}catch{}
  if(found.length>=4)break;
 }
 // "what is 15% of 80"
 for(const m of String(text).matchAll(/(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)/gi)){found.push(`${m[1]}% of ${m[2]} = ${+(m[1]*m[2]/100).toPrecision(12)}`)}
 // one-variable equations like "3x + 7 = 22" or "5(y - 2) = 20"
 const eq=String(text).match(/([\d\s.+\-*/^()a-z]*[a-z][\d\s.+\-*/^()a-z]*)=([\d\s.+\-*/^()a-z]+)/i);
 if(eq){
  eq[1]=eq[1].replace(/^.*\b[a-z]{2,}\b[\s:]*/i,"");eq[0]=eq[1]+"="+eq[2];   // drop words like "solve"
  const vars=[...new Set((eq[1]+eq[2]).match(/[a-z]/gi)||[])];
  if(vars.length===1){
   const v=vars[0],side=t=>t.trim().replace(/\^/g,"**").replace(/(\d|\))\s*(?=[a-z(])/gi,"$1*").replace(/([a-z])\s*(?=[\d(])/gi,"$1*");
   try{
    const f=Function(v,`"use strict";return (${side(eq[1])})-(${side(eq[2])})`);
    const f0=f(0),f1=f(1),f2=f(2);
    if([f0,f1,f2].every(isFinite)&&Math.abs((f2-f1)-(f1-f0))<1e-9&&f1!==f0){
     const x=-f0/(f1-f0);
     for(let i=found.length-1;i>=0;i--)if(eq[0].includes(found[i].split(" = ")[0]))found.splice(i,1); // parts of the equation aren't separate sums
     found.push(`${eq[0].trim()} → ${v} = ${+x.toPrecision(12)}`);
    }
   }catch{}
  }
 }
 return [...new Set(found)];
}
// ================= pictures inside answers =================
const DRAW_RE=/\[\[\s*draw\s*:\s*([^\]]+?)\s*\]\]/i;
const NEXT_RE=/\[\[\s*next\s*:\s*([^\]]+)\]\]/i;
function hideDraw(t){return String(t||"").replace(/\[\[\s*(draw|next)\s*:[^\]]*\]\]\s*/gi,"").replace(/\[\[[^\]]*$|\[$/,"")}
// ================= web search (Wikipedia, DuckDuckGo and Wikinews; free, no account) =================
const WEB_TRIGGER=/^(who|what|when|where|which|why|how|is|are|was|were|does|did|do|can|will|has|have)\b.{8,}|\b(roblox|minecraft|fortnite|pokemon|pokémon|zelda|mario|sonic|terraria|genshin|bacon hair|robux|game update|release date|wiki|explain|who (is|was|are|won|invented|made|owns|discovered)|what (is|was|are) (a |an |the )?[a-z]|when (is|was|did|does)|where (is|was|are)|how (tall|big|old|far|many|much|long|high|deep|fast)|latest|news|current(ly)?|today|recent(ly)?|this (week|year|month)|population|capital of|president|ceo|founded|history of|facts? about|tell me about|look up|search|20[2-3]\d)\b/i;
const CODE_HOWTO=/\b(how (do|to|can|would) (i|you|we) |why (does|is) my |error|not working).{3,}\b(roblox|lua|luau|javascript|python|html|css|script)\b/i;
const WEATHER_Q=/\b(weather|forecast|temperature)\b.*\b(in|for|at)\s+\w/i;
const WEB_SKIP=/\b(code|script|function|error|bug|lua|luau|javascript|python|html|css|essay|story|poem|joke|riddle|draw|image|picture|solve|equation|calculate|translate|rewrite|fix my|my (homework|essay|code))\b|[=+*/^]\s*\d/i;
// Smart mode: answer from Phobos's own knowledge, and only search for things that change or when asked for sources
const LIVE_RE=/\b(latest|newest|news|headlines?|today|tonight|tomorrow|yesterday|this (week|month|year|season)|right now|currently|current|recent(ly)?|upcoming|live|score|scores|standings|schedule|price|prices|cost now|stock|weather|forecast|temperature|release date|released|update|patch notes|new codes?|codes for|event|election|who won|winner|still (alive|open|available|running)|20(2[5-9]|3\d))\b/i;
const SOURCE_RE=/\b(sources?|cite|citations?|links?|look (it )?up|search (the web|online|for)|google it|find (me )?(articles|info))\b/i;
function wantsWeb(text){
 const mode=S.webSearch||"auto";
 if(mode==="off")return false;
 if(mode==="on")return text.length>2&&!/^(hi|hey|hello|yo|thanks|thank you|ok|okay|lol|bye)\b[!. ]*$/i.test(text.trim());
 if(text.length<6)return false;
 return SOURCE_RE.test(text)||WEATHER_Q.test(text)||(LIVE_RE.test(text)&&!/\b(write|story|poem|essay|draw|code|script|function)\b/i.test(text));
}
const withTimeout=(p,ms)=>Promise.race([p,new Promise((_,rej)=>setTimeout(()=>rej(new Error("timeout")),ms))]);
function searchQuery(text){
 return text.replace(/^(hey|hi|yo|please|can you|could you|tell me|search( the web)?( for)?|look up|google|what do you know about)\s+/gi,"")
  .replace(/[?!.]+$/,"").trim().slice(0,120);
}
const WEB_CACHE=new Map();
async function webSearch(text){
 const ck=text.trim().toLowerCase(),hit=WEB_CACHE.get(ck);
 if(hit&&Date.now()-hit.t<600000)return hit.r;
 const r=await webSearchLive(text);if(r.length)WEB_CACHE.set(ck,{t:Date.now(),r});return r;
}
async function webSearchLive(text){
 const q=searchQuery(text),news=/\b(news|latest|recent|today|this week)\b/i.test(text)&&!/\b(weather|forecast|temperature)\b/i.test(text);
 const out=[];
 const wiki=withTimeout(fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&origin=*&srlimit=3`).then(r=>r.json()),6000)
  .then(async j=>{
   const titles=(j.query?.search||[]).map(s=>s.title).slice(0,3);
   const sums=await Promise.all(titles.map(t=>withTimeout(fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(t.replace(/ /g,"_"))}`).then(r=>r.ok?r.json():null),6000).catch(()=>null)));
   for(const s of sums)if(s&&s.extract&&s.type!=="disambiguation")out.push({title:s.title,url:s.content_urls?.desktop?.page||`https://en.wikipedia.org/wiki/${encodeURIComponent(s.title)}`,text:s.extract.slice(0,900),img:s.thumbnail?.source||"",site:"Wikipedia"});
  }).catch(()=>{});
 const ddg=withTimeout(fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`).then(r=>r.json()),6000)
  .then(j=>{
   if(j.Answer)out.push({title:"Quick answer",url:j.AbstractURL||`https://duckduckgo.com/?q=${encodeURIComponent(q)}`,text:String(j.Answer).slice(0,400),site:"DuckDuckGo"});
   if(j.AbstractText&&!out.some(o=>o.text.startsWith(j.AbstractText.slice(0,60))))out.push({title:j.Heading||q,url:j.AbstractURL,text:j.AbstractText.slice(0,700),img:j.Image?(j.Image.startsWith("http")?j.Image:"https://duckduckgo.com"+j.Image):"",site:j.AbstractSource||"DuckDuckGo"});
  }).catch(()=>{});
 const wn=news?withTimeout(fetch(`https://en.wikinews.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q.replace(/\b(news|latest|recent|today|this week)\b/gi,"").trim()||"world")}&format=json&origin=*&srlimit=3&srsort=create_timestamp_desc`).then(r=>r.json()),6000)
  .then(j=>{for(const s of j.query?.search||[])out.push({title:s.title,url:`https://en.wikinews.org/wiki/${encodeURIComponent(s.title.replace(/ /g,"_"))}`,text:(s.snippet||"").replace(/<[^>]+>/g,"").slice(0,300)+` (published ${s.timestamp.slice(0,10)})`,site:"Wikinews"})}).catch(()=>{}):Promise.resolve();
// game wikis on Fandom (Roblox Wiki, Minecraft Wiki and more)
 const GAMES={roblox:"roblox",robux:"roblox","bacon hair":"roblox",minecraft:"minecraft",fortnite:"fortnite",pokemon:"pokemon",pokémon:"pokemon",zelda:"zelda",mario:"mario",sonic:"sonic",terraria:"terraria",genshin:"genshin-impact"};
 const gk=Object.keys(GAMES).find(k=>text.toLowerCase().includes(k));
 const fan=gk?(async()=>{
  const wikiName=GAMES[gk],fq=q.replace(new RegExp("\\b(in |on )?"+gk+"\\b","ig"),"").trim()||q;
  const j=await withTimeout(fetch(`https://${wikiName}.fandom.com/api.php?action=query&list=search&srsearch=${encodeURIComponent(fq)}&srprop=snippet&srlimit=3&format=json&origin=*`).then(r=>r.json()),6000);
  for(const h of j.query?.search||[])out.push({title:h.title,url:`https://${wikiName}.fandom.com/wiki/${encodeURIComponent(h.title.replace(/ /g,"_"))}`,text:(h.snippet||"").replace(/<[^>]+>/g,"").replace(/&quot;/g,'"').replace(/&amp;/g,"&").slice(0,500),site:`${wikiName[0].toUpperCase()+wikiName.slice(1)} Wiki`});
 })().catch(()=>{}):Promise.resolve();
 // tech news from Hacker News
 const tech=/\b(ai|tech|apple|google|microsoft|openai|nvidia|iphone|android|game|software|robot|space|spacex|tesla)\b/i.test(text);
 const hn=tech?withTimeout(fetch(`https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(q.replace(/\b(news|latest|recent|today|this week)\b/gi,"").trim())}&tags=story&hitsPerPage=3`).then(r=>r.json()),6000)
  .then(j=>{for(const h of j.hits||[])if(h.title)out.push({title:h.title,url:h.url||`https://news.ycombinator.com/item?id=${h.objectID}`,text:`${h.title} (posted ${String(h.created_at).slice(0,10)})`,site:"Hacker News"})}).catch(()=>{}):Promise.resolve();
 // weather (Open-Meteo, free)
 const wx=/\b(weather|temperature|forecast|rain|snow|how (hot|cold))\b/i.test(text)?(async()=>{
  const place=(text.match(/\b(?:in|for|at)\s+([A-Za-z .'-]{2,40}?)(?:\s+(?:today|tomorrow|this week|right now|now))?[?.!]*$/i)||[])[1];
  if(!place)return;
  const g=await withTimeout(fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place.trim())}&count=1`).then(r=>r.json()),6000);
  const p=g.results?.[0];if(!p)return;
  const f=await withTimeout(fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto&forecast_days=3`).then(r=>r.json()),6000);
  const c=f.current,d=f.daily;
  out.push({title:`Weather in ${p.name}${p.admin1?", "+p.admin1:""}`,url:"https://open-meteo.com/",site:"Open-Meteo",
   text:`Right now: ${Math.round(c.temperature_2m)}°F (feels like ${Math.round(c.apparent_temperature)}°F), weather code ${c.weather_code}, wind ${Math.round(c.wind_speed_10m)} mph. Next 3 days: `+d.time.map((t,i)=>`${t}: high ${Math.round(d.temperature_2m_max[i])}°F, low ${Math.round(d.temperature_2m_min[i])}°F, ${d.precipitation_probability_max[i]}% chance of rain or snow`).join("; ")+". (Weather codes: 0 clear, 1-3 partly cloudy, 45-48 fog, 51-67 drizzle or rain, 71-77 snow, 80-82 showers, 95+ thunderstorm.)"});
 })().catch(()=>{}):Promise.resolve();
 // programming answers (Stack Overflow) and Roblox articles (DEV Community)
 const codey=/\b(lua|luau|roblox studio|script|javascript|python|html|css|code|coding|error|function|api|game dev)\b/i.test(text);
 const so=codey?withTimeout(fetch(`https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&accepted=True&q=${encodeURIComponent(q)}&site=stackoverflow&pagesize=3&filter=withbody`).then(r=>r.json()),6000)
  .then(j=>{for(const it of (j.items||[]).slice(0,2))out.push({title:it.title.replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/&amp;/g,"&"),url:it.link,text:String(it.body||"").replace(/<[^>]+>/g," ").replace(/\s+/g," ").slice(0,500),site:"Stack Overflow"})}).catch(()=>{}):Promise.resolve();
 const dev=codey&&/\b(roblox|luau)\b/i.test(text)?withTimeout(fetch("https://dev.to/api/articles?tag=roblox&per_page=30").then(r=>r.json()),6000)
  .then(a=>{const words=q.toLowerCase().split(/\W+/).filter(w=>w.length>3);const best=a.map(x=>({x,s:words.filter(w=>(x.title+" "+x.description).toLowerCase().includes(w)).length})).filter(o=>o.s).sort((m,n)=>n.s-m.s)[0];
   if(best)out.push({title:best.x.title,url:best.x.url,text:best.x.description||"",site:"DEV Community"})}).catch(()=>{}):Promise.resolve();
 // books (Open Library)
 const book=/\b(book|books|novel|author|wrote|series)\b/i.test(text)?withTimeout(fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(q.replace(/\b(book|books|novel)\b/gi,""))}&limit=2&fields=title,author_name,first_publish_year,key,number_of_pages_median`).then(r=>r.json()),6000)
  .then(j=>{for(const d of j.docs||[])out.push({title:d.title,url:`https://openlibrary.org${d.key}`,text:`${d.title} by ${(d.author_name||["unknown"]).join(", ")}, first published ${d.first_publish_year||"unknown"}${d.number_of_pages_median?`, about ${d.number_of_pages_median} pages`:""}.`,site:"Open Library"})}).catch(()=>{}):Promise.resolve();
 // worldwide news from thousands of news sites (GDELT, through our server)
 const gd=news&&OWN_IMG?withTimeout(fetch(`${OWN_IMG}/news?q=${encodeURIComponent(q.replace(/\b(news|latest|recent|today|this week)\b/gi,"").trim()||"world")}`).then(r=>r.ok?r.json():{}),9000)
  .then(j=>{for(const a of (j.articles||[]).slice(0,4))out.push({title:a.title,url:a.url,text:`${a.title} (${a.domain}, ${String(a.seendate||"").replace(/^(\d{4})(\d\d)(\d\d).*/,"$1-$2-$3")})`,site:a.domain||"News"})}).catch(()=>{}):Promise.resolve();
 await Promise.all([wiki,ddg,wn,fan,hn,wx,so,dev,book,gd]);
 // game questions: put the game wiki first
 if(gk)out.sort((a,b)=>(b.site.endsWith(" Wiki")?1:0)-(a.site.endsWith(" Wiki")?1:0));
 // put the most useful sources first
 const rank=o=>({"Open-Meteo":0,"Stack Overflow":1}[o.site]??(o.site.endsWith(" Wiki")?2:/Wikipedia|DuckDuckGo/.test(o.site)?(news?5:3):4));
 return out.filter(o=>o.url&&o.text).sort((a,b)=>rank(a)-rank(b)).slice(0,7);
}
function webContext(results){
 const today=new Date().toLocaleDateString("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"});
 return `Web search results (searched just now; today is ${today}):\n\n`+results.map((r,i)=>`[${i+1}] ${r.title} (${r.site})\n${r.text}`).join("\n\n")+
  `\n\nUse these results for facts, names, dates and numbers, and cite them inline like [1] or [2]. If they don't answer the question, say so honestly and answer from what you know, making clear which parts are not from the search. Don't invent sources.`;
}
function sourcesHTML(src){
 if(!src?.length)return"";
 const pic=src.find(s=>s.img);
 return `${pic?`<figure class="webpic"><img src="${esc(pic.img)}" alt="${esc(pic.title)}" loading="lazy"><figcaption>${esc(pic.title)} · ${esc(pic.site)}</figcaption></figure>`:""}<div class="srcs"><span class="srcl">Sources</span>${src.map((s,i)=>`<a class="src" href="${esc(s.url)}" target="_blank" rel="noopener"><b>${i+1}</b>${esc(s.title.slice(0,40))}<small>${esc(s.site)}</small></a>`).join("")}</div>`;
}
const KMODES={off:["Fast","Fast mode: answers from Phobos's own knowledge, never searches"],auto:["Smart","Smart mode: searches only for news, live info or when you ask for sources"],on:["Research","Research mode: always searches the web and shows sources"]};
function renderWebBtn(){
 const b=$("#webBtn");if(!b)return;
 const mode=S.webSearch||"auto",[label,tip]=KMODES[mode];
 b.classList.toggle("on",mode==="on");b.classList.toggle("off",mode==="off");
 b.title=tip;b.setAttribute("aria-label",tip);
 b.querySelector("span").textContent=label;
 const sel=$("#sKnow");if(sel)sel.value=mode;
}
$("#webBtn").onclick=()=>{S.webSearch={auto:"on",on:"off",off:"auto"}[S.webSearch||"auto"];saveS();renderWebBtn();toast(KMODES[S.webSearch][1])};
renderWebBtn();
$("#sLang").innerHTML=LANGS.map(([v,n])=>`<option value="${v}">${n}</option>`).join("");$("#sLang").value=S.lang||"auto";
$("#sLang").onchange=e=>{S.lang=e.target.value;saveS();toast(e.target.value==="auto"?"Phobos will reply in whatever language you write":"Phobos will reply in "+LANG_NAME[e.target.value])};
$("#sKnow").onchange=e=>{S.webSearch=e.target.value;saveS();renderWebBtn()};
// ================= file and PDF attachments (read in the browser, never uploaded anywhere else) =================
const PDFJS="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/6.5.438/";
const TEXT_EXT=/\.(txt|md|markdown|csv|tsv|json|js|mjs|ts|tsx|jsx|lua|luau|py|java|c|cpp|h|hpp|cs|go|rs|rb|php|html|htm|css|scss|xml|yml|yaml|toml|ini|sql|sh|bat|ps1|log|srt|rbxs)$/i;
const MAX_FILES=5,MAX_BYTES=10*1024*1024,MAX_CHARS=24000,OLD_CHARS=3000;
let pending=[];
let pdfLib=null;
async function loadPdf(){
 if(!pdfLib){pdfLib=await import(PDFJS+"pdf.min.mjs");pdfLib.GlobalWorkerOptions.workerSrc=PDFJS+"pdf.worker.min.mjs"}
 return pdfLib;
}
async function readPdf(file){
 const lib=await loadPdf();
 const doc=await lib.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;
 const out=[];let chars=0;
 for(let i=1;i<=doc.numPages&&chars<MAX_CHARS*1.2;i++){
  const tc=await (await doc.getPage(i)).getTextContent();
  const t=tc.items.map(it=>it.str+(it.hasEOL?"\n":"")).join("").replace(/[ \t]+\n/g,"\n").trim();
  out.push(`[Page ${i}]\n${t}`);chars+=t.length;
 }
 return {text:out.join("\n\n"),pages:doc.numPages};
}
// photos for Phobos to look at: shrunk in the browser (max 1024px) so they send fast
const IMG_CACHE=new Map();
async function shrinkPhoto(file){
 const url=URL.createObjectURL(file);
 try{
  const im=new Image();im.src=url;await im.decode();
  const out=[];
  for(const max of [1024,160]){
   const k=Math.min(1,max/Math.max(im.naturalWidth,im.naturalHeight)),w=Math.round(im.naturalWidth*k),h=Math.round(im.naturalHeight*k);
   const c=document.createElement("canvas");c.width=w;c.height=h;const g=c.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,w,h);g.drawImage(im,0,0,w,h);
   out.push(c.toDataURL("image/jpeg",max>500?.85:.7));
  }
  return out;
 }finally{URL.revokeObjectURL(url)}
}
const fmtSize=n=>n<1024?n+" B":n<1048576?(n/1024).toFixed(n<10240?1:0)+" KB":(n/1048576).toFixed(1)+" MB";
async function addFiles(list){
 for(const file of [...list]){
  if(pending.length>=MAX_FILES){toast(`You can attach up to ${MAX_FILES} files at once`);break}
  if(file.size>MAX_BYTES){toast(`${file.name} is too big (max 10 MB)`);continue}
  const isPdf=file.type==="application/pdf"||/\.pdf$/i.test(file.name);
  const isText=!isPdf&&(TEXT_EXT.test(file.name)||/^text\//.test(file.type)||file.type==="application/json");
  if(file.type.startsWith("image/")){
   const item={id:uid(),name:file.name.slice(0,120)||"photo.jpg",size:file.size,kind:"image",status:"reading"};
   pending.push(item);renderPending();
   try{const [big,small]=await shrinkPhoto(file);item.img=big;item.thumb=small;item.status="ready"}
   catch{pending=pending.filter(x=>x!==item);toast(`Couldn't open ${item.name}`)}
   renderPending();continue;
  }
  if(!isPdf&&!isText){toast(`Can't read ${file.name}. Try a text, code or PDF file.`);continue}
  const item={id:uid(),name:file.name.slice(0,120),size:file.size,kind:isPdf?"pdf":"text",status:"reading"};
  pending.push(item);renderPending();
  try{
   if(isPdf){const r=await readPdf(file);item.text=r.text;item.pages=r.pages}
   else item.text=(await file.text()).replace(/\r\n/g,"\n");
   if(!item.text.trim())throw new Error("empty");
   item.truncated=item.text.length>MAX_CHARS;
   item.text=item.text.slice(0,MAX_CHARS);item.status="ready";
  }catch(e){
   pending=pending.filter(x=>x!==item);
   toast(isPdf&&e.message!=="empty"?`Couldn't open ${item.name}. Is it a normal PDF?`:`${item.name} has no text Phobos can read`);
  }
  renderPending();
 }
}
function renderPending(){
 const box=$("#attach");box.hidden=!pending.length;
 box.innerHTML=pending.map(f=>`<div class="fchip${f.status==="reading"?" busy":""}"><span class="fic">${f.kind==="image"&&f.thumb?`<img src="${f.thumb}" alt="">`:f.kind==="pdf"?"PDF":esc((f.name.split(".").pop()||"TXT").slice(0,4).toUpperCase())}</span><span class="fn"><b>${esc(f.name)}</b><small>${f.status==="reading"?"Reading…":fmtSize(f.size)+(f.pages?` · ${f.pages} page${f.pages>1?"s":""}`:"")+(f.truncated?" · first part only":"")}</small></span><button type="button" class="x" data-unattach="${f.id}" aria-label="Remove ${esc(f.name)}"><svg><use href="#i-x"/></svg></button></div>`).join("");
 grow();
}
const filesReady=()=>pending.length&&pending.every(f=>f.status==="ready");
function takeFiles(){
 const all=pending.filter(f=>f.status==="ready");pending=[];renderPending();
 if(!all.length)return null;
 const files=all.filter(f=>f.kind!=="image"),pics=all.filter(f=>f.kind==="image");
 return {meta:all.map(f=>({name:f.name,size:f.size,kind:f.kind,pages:f.pages,truncated:f.truncated,thumb:f.thumb})),images:pics.map(p=>p.img),
  text:files.map(f=>`<file name="${f.name.replace(/"/g,"'")}"${f.pages?` pages="${f.pages}"`:""}${f.truncated?` note="only the first part is included"`:""}>\n${f.text}\n</file>`).join("\n\n")};
}
function fileChipsHTML(files){return `<div class="mfiles">${files.map(f=>`<span class="fchip sm"><span class="fic">${f.kind==="image"&&f.thumb?`<img src="${f.thumb}" alt="">`:f.kind==="pdf"?"PDF":esc((f.name.split(".").pop()||"TXT").slice(0,4).toUpperCase())}</span><span class="fn"><b>${esc(f.name)}</b><small>${fmtSize(f.size)}${f.pages?` · ${f.pages} page${f.pages>1?"s":""}`:""}</small></span></span>`).join("")}</div>`}
$("#attachBtn").onclick=()=>$("#fileIn").click();
$("#fileIn").onchange=e=>{addFiles(e.target.files);e.target.value=""};
$("#attach").onclick=e=>{const b=e.target.closest("[data-unattach]");if(!b)return;pending=pending.filter(f=>f.id!==b.dataset.unattach);renderPending();$("#input").focus()};
$("#input").addEventListener("paste",e=>{const fs=[...(e.clipboardData?.files||[])];if(fs.length){e.preventDefault();addFiles(fs)}});
{
 let depth=0;const main=$("main")||document.body;
 const hasFiles=e=>[...(e.dataTransfer?.types||[])].includes("Files");
 main.addEventListener("dragenter",e=>{if(!hasFiles(e)||studioOn)return;e.preventDefault();depth++;$("#drop").hidden=false});
 main.addEventListener("dragover",e=>{if(hasFiles(e)&&!studioOn)e.preventDefault()});
 main.addEventListener("dragleave",()=>{if(--depth<=0){depth=0;$("#drop").hidden=true}});
 main.addEventListener("drop",e=>{if(!hasFiles(e)||studioOn)return;e.preventDefault();depth=0;$("#drop").hidden=true;addFiles(e.dataTransfer.files);$("#input").focus()});
}
// ================= memory (saved only in this browser, fully under the user's control) =================
let memories=store.get("memory",[]);
const saveMem=()=>store.set("memory",memories);
const SENSITIVE=/password|passcode|\bpin\b|credit card|card number|social security|\bssn\b|home address|\blive at\b|phone number|\b\d{3}[-. ]?\d{3}[-. ]?\d{4}\b/i;
function addMemory(text){
 const t=text.trim().replace(/[.!]+$/,"");
 if(!t)return "What should I remember? Try: **remember that I like space facts**";
 if(SENSITIVE.test(t))return "I won't save that one. 🔒 Passwords, addresses and phone numbers should stay private, even from me.";
 if(memories.some(m=>m.text.toLowerCase()===t.toLowerCase()))return "I already remember that! ✅";
 memories.push({id:uid(),text:t.slice(0,200),t:Date.now()});memories=memories.slice(-50);saveMem();renderMemory();
 return `Got it, I'll remember: **${t}** ✅\n\nYou can see or delete everything I remember in **Settings → Memory**.${S.memoryOn===false?"\n\n(Memory is turned off right now, so I won't use it until you turn it back on in Settings.)":""}`;
}
function forgetMemory(text){
 const q=text.trim().toLowerCase().replace(/[.!?]+$/,"");
 if(/^(everything|all|all of it|it all)$/.test(q)){const n=memories.length;memories=[];saveMem();renderMemory();return n?`Done. I forgot all ${n} things I remembered. 🧹`:"There was nothing saved, so we're all clear."}
 const words=q.replace(/^(that|about)\s+/,"").split(/\s+/).filter(w=>w.length>2);
 const hit=memories.filter(m=>words.length&&words.every(w=>m.text.toLowerCase().includes(w)));
 if(!hit.length)return "I couldn't find that in my memory. You can see everything I remember in **Settings → Memory**.";
 memories=memories.filter(m=>!hit.includes(m));saveMem();renderMemory();
 return `Forgotten: ${hit.map(m=>`**${m.text}**`).join(", ")} 🧹`;
}
function listMemory(){
 if(!memories.length)return "I don't remember anything about you yet. Tell me something like **remember that I'm learning Luau** and I'll keep it in mind.";
 return `Here's what I remember:\n\n${memories.map(m=>"- "+m.text).join("\n")}\n\nSay **forget** and the thing, or manage it in **Settings → Memory**.`;
}
const MEM_SKILLS=[
 {re:/^(please\s+)?(can you\s+)?remember( that| this)?\s*:?\s*(.*)$/i,r:t=>addMemory(t.replace(/^(please\s+)?(can you\s+)?remember( that| this)?\s*:?\s*/i,""))},
 {re:/^(please\s+)?forget( about| that)?\s+(.+)$/i,r:t=>forgetMemory(t.replace(/^(please\s+)?forget( about)?\s+/i,""))},
 {re:/^(what do you (remember|know) about me|what do you remember|show (me )?(my )?memor(y|ies))[\s?!.]*$/i,r:listMemory}
];
function renderMemory(){
 const box=$("#memList");if(!box)return;
 $("#sMemory").checked=S.memoryOn!==false;
 box.innerHTML=memories.length?memories.map(m=>`<div class="memi"><span>${esc(m.text)}</span><button type="button" class="x" data-mdel="${esc(m.id)}" aria-label="Forget ${esc(m.text)}"><svg><use href="#i-x"/></svg></button></div>`).join("")
  :`<p class="memempty">Nothing saved yet. Type <b>remember that…</b> in a chat, or add something below.</p>`;
 $("#memClear").hidden=!memories.length;
}
$("#memList").onclick=e=>{const b=e.target.closest("[data-mdel]");if(!b)return;memories=memories.filter(m=>m.id!==b.dataset.mdel);saveMem();renderMemory()};
$("#memForm").onsubmit=e=>{e.preventDefault();const i=$("#memAdd");const r=addMemory(i.value);if(/won't save/.test(r))toast("Private info can't be saved");i.value="";renderMemory()};
$("#memClear").onclick=()=>{const old=memories;memories=[];saveMem();renderMemory();toast("Memory cleared",["Undo",()=>{memories=old;saveMem();renderMemory()}])};
$("#sMemory").onchange=e=>{S.memoryOn=e.target.checked;saveS();toast(S.memoryOn?"Memory on":"Memory off")};
renderMemory();


$("#chatSearch").addEventListener("input",renderList);
$("#list").onclick=e=>{
 if(e.target.closest(".ren"))return;
 const more=e.target.closest("[data-more]");if(more){e.stopPropagation();chatMenu(more.dataset.more,more);return}
 const fmore=e.target.closest("[data-fmore]");if(fmore){e.stopPropagation();folderMenu(fmore.dataset.fmore,fmore);return}
 const fold=e.target.closest(".fold");if(fold){const f=folders.find(x=>x.id===fold.dataset.fold);if(f){f.open=f.open===false;saveFolders();renderList()}return}
 const it=e.target.closest(".item");if(it){if(busy&&cur?.id!==it.dataset.id)stopFn?.();cur=chats.find(c=>c.id===it.dataset.id)||null;showStudio(false);renderList();renderChat();closeSide()}
};
$("#list").addEventListener("keydown",e=>{if((e.key==="Enter"||e.key===" ")&&e.target.matches(".item,.fold")){e.preventDefault();e.target.click()}});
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
  if(u){
   if(u.fileText&&u.files?.length){
    // put the files back so editing doesn't lose them
    const parts=u.fileText.split(/\n\n(?=<file )/);
    pending=u.files.map((f,i)=>({...f,id:uid(),status:"ready",text:(parts[i]||"").replace(/^<file[^>]*>\n?/,"").replace(/\n?<\/file>$/,"")}));renderPending();
   }
   $("#input").value=u.content;grow();$("#input").focus();if(u.tool==="image"&&!u.imgPrompt)setImgMode(true)}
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
// ================= developer tools =================
const PRESETS={openai:["OpenAI","https://api.openai.com/v1","gpt-4o-mini"],gemini:["Gemini","https://generativelanguage.googleapis.com/v1beta/openai","gemini-2.5-flash"],claude:["Claude","https://api.anthropic.com/v1","claude-sonnet-4-5"],local:["Local model","http://localhost:11434/v1","llama3.2"],other:["My provider","https://",""]};
let providers=store.get("providers",[]);
function syncProviders(){
 for(let i=MODELS.length-1;i>=0;i--)if(MODELS[i].custom)MODELS.splice(i,1);
 for(const p of providers)MODELS.push({id:"custom:"+p.id,name:p.name,desc:`${p.model} via your own ${new URL(p.base).hostname} key. Uses your provider account, not Orthosie credits.`,cost:0,custom:p});
}
syncProviders();
function renderDev(tab=devTab){
 devTab=tab;document.querySelectorAll("[data-dtab]").forEach(b=>b.classList.toggle("on",b.dataset.dtab===tab));
 document.querySelectorAll(".dpane").forEach(p=>p.hidden=p.id!=="d-"+tab);
 const st=store.get("stats",[]),day=Date.now()-864e5,today=st.filter(x=>x.t>day),ok=st.filter(x=>x.ok),fmt=n=>n>=1000?(n/1000).toFixed(1)+"k":n;
 if(tab==="usage"){
  const avg=ok.length?Math.round(ok.reduce((a,x)=>a+x.ms,0)/ok.length/100)/10:0;
  $("#d-usage").innerHTML=`<div class="dgrid">${[[fmt(today.length),"Messages today"],[fmt(st.length),"Messages total"],[avg+"s","Average reply time"],[st.length?Math.round(100*st.filter(x=>x.search).length/st.length)+"%":"0%","Used web search"],[st.filter(x=>x.img).length,"Pictures made"],[st.filter(x=>x.voice).length,"Voice replies"],[st.length?Math.round(100*ok.length/st.length)+"%":"–","Success rate"],[fmt(Math.round(st.reduce((a,x)=>a+(x.inC||0)+(x.outC||0),0)/4)),"Tokens (about)"]].map(([v,l])=>`<div class="dcard"><b>${v}</b><span>${l}</span></div>`).join("")}</div>
  <div class="row" style="gap:8px;display:flex;flex-wrap:wrap"><button class="btn" id="dExport">Export stats (JSON)</button><button class="btn danger" id="dClear">Clear stats</button></div>`;
 }
 if(tab==="models"){
  const by={};for(const x of st){const k=x.model||"Other";(by[k]=by[k]||{n:0,ms:0,fail:0});by[k].n++;by[k].ms+=x.ms||0;if(!x.ok)by[k].fail++}
  const rows=Object.entries(by).sort((a,b)=>b[1].n-a[1].n),max=Math.max(1,...rows.map(r=>r[1].n));
  $("#d-models").innerHTML=rows.length?`<p class="sub">How often each brain answered, and how fast.</p>`+rows.map(([k,v])=>`<div class="dbar"><span>${esc(k)}</span><i style="width:${Math.max(4,100*v.n/max)}%"></i><b>${v.n}</b></div><div style="font-size:12px;color:var(--dim);margin:-2px 0 8px 148px">${(v.ms/v.n/1000).toFixed(1)}s average${v.fail?` · ${v.fail} failed`:""}</div>`).join(""):`<p class="sub">No messages yet.</p>`;
 }
 if(tab==="errors"){
  const er=store.get("errlog",[]).slice().reverse();
  $("#d-errors").innerHTML=(er.length?`<div class="dlog">${er.map(x=>`<div><b>${new Date(x.t).toLocaleString()}</b> · ${esc(x.where)} · ${esc(x.kind)}<br>${esc(x.msg)}</div>`).join("")}</div>`:`<p class="sub">No errors logged. 🎉</p>`)+`<div style="margin-top:10px"><button class="btn danger" id="dErrClear">Clear error log</button></div>`;
 }
 if(tab==="providers"){
  $("#provList").innerHTML=providers.map(p=>`<div class="prov"><div><b>${esc(p.name)}</b><small>${esc(p.model)} · ${esc(p.base)}${p.key?" · key ••••"+esc(p.key.slice(-4)):""}</small></div><button class="btn danger" data-delprov="${p.id}">Remove</button></div>`).join("")||`<p class="sub">No providers yet.</p>`;
 }
}
let devTab="usage";
function fillPreset(){const [n,b,m]=PRESETS[$("#pvPreset").value];$("#pvName").value=n;$("#pvBase").value=b;$("#pvModel").value=m}
document.addEventListener("click",e=>{
 const t=e.target.closest("[data-dtab]");if(t){renderDev(t.dataset.dtab);return}
 if(e.target.closest("#dExport")){download("orthosie-stats.json",JSON.stringify({stats:store.get("stats",[]),errors:store.get("errlog",[])},null,1));return}
 if(e.target.closest("#dClear")){store.set("stats",[]);renderDev();toast("Stats cleared");return}
 if(e.target.closest("#dErrClear")){store.set("errlog",[]);renderDev();return}
 const d=e.target.closest("[data-delprov]");if(d){providers=providers.filter(p=>p.id!==d.dataset.delprov);store.set("providers",providers);syncProviders();if(S.model.startsWith("custom:")&&!MODELS.some(m=>m.id===S.model)){S.model="auto";saveS()}renderPicker();renderDev();toast("Provider removed")}
});
$("#pvPreset").onchange=fillPreset;
$("#provForm").onsubmit=e=>{
 e.preventDefault();
 let base=$("#pvBase").value.trim().replace(/\/+$/,"");
 try{const u=new URL(base);if(!/^https:$/.test(u.protocol)&&!/^(localhost|127\.0\.0\.1)$/.test(u.hostname))throw 0}catch{toast("Use an https:// address (or localhost for local models)");return}
 const p={id:uid(),name:$("#pvName").value.trim().slice(0,40),base,model:$("#pvModel").value.trim().slice(0,80),key:$("#pvKey").value.trim()};
 providers.push(p);store.set("providers",providers);syncProviders();$("#pvKey").value="";renderPicker();renderDev("providers");toast(p.name+" added to the model picker");
};
fillPreset();
function openModal(n){
 closeModals();closeSide();
 if(n==="dev")renderDev();
 if(n==="plans")renderPlans();
 if(n==="settings")renderSettings();
 if(n==="admin")renderAdmin();
 $("#m-"+n).hidden=false;
}
if(location.hash==="#plans"){setTimeout(()=>openModal("plans"),50);history.replaceState(null,"",location.pathname)}
function closeModals(){document.querySelectorAll(".modal").forEach(m=>m.hidden=true);setTimeout(()=>{if(!user&&[...document.querySelectorAll(".modal")].every(m=>m.hidden))showGate()},0)}
document.addEventListener("click",e=>{
 const o=e.target.closest("[data-open]");if(o){openModal(o.dataset.open);return}
 const a=e.target.closest("[data-auth]");if(a){openAuth(a.dataset.auth);return}
 if(e.target.closest("[data-close]")||e.target.classList.contains("modal"))closeModals();
});
document.addEventListener("keydown",e=>{if(e.key==="Escape"){closeModals();closeSide();$("#pop").hidden=true}});
// ================= keyboard shortcuts =================
const MAC=/Mac|iPhone|iPad/.test(navigator.platform||navigator.userAgent);
const MOD=MAC?"⌘":"Ctrl";
const SHORTCUTS=[[`${MOD} K`,"Search chats"],[`${MOD} Shift O`,"New chat"],[`${MOD} Shift I`,"Open Images"],[`${MOD} Shift S`,"Change answer style"],[`${MOD} /`,"Show shortcuts"],["/","Saved prompts (in the message box)"],["Shift Esc","Jump to the message box"],["Esc","Stop the answer, or close a window"]];
document.addEventListener("keydown",e=>{
 const mod=MAC?e.metaKey:e.ctrlKey,k=e.key.toLowerCase();
 if(mod&&!e.shiftKey&&k==="k"){e.preventDefault();showStudio(false);if(innerWidth<=820)$("#side").classList.add("open");$("#chatSearch").focus();$("#chatSearch").select();return}
 if(mod&&e.shiftKey&&k==="o"){e.preventDefault();$("#newChat").click();return}
 if(mod&&e.shiftKey&&k==="i"){e.preventDefault();$("#imagesBtn").click();return}
 if(mod&&e.shiftKey&&k==="s"){e.preventDefault();showStudio(false);openPersonaMenu();return}
 if(mod&&(k==="/"||e.code==="Slash")){e.preventDefault();openModal("keys");return}
 if(e.shiftKey&&e.key==="Escape"){e.preventDefault();closeModals();showStudio(false);$("#input").focus();return}
 if(e.key==="Escape"&&busy&&$(".modal:not([hidden])")===null&&$("#ctx").hidden&&$("#lb").hidden)stopFn?.();
});
$("#keyList").innerHTML=SHORTCUTS.map(([k,d])=>`<div class="krow"><span>${d}</span><span class="keys">${k.split(" ").map(x=>`<kbd>${x}</kbd>`).join("")}</span></div>`).join("");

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
// ================= welcome screen (shown to visitors who aren't signed in) =================
function showGate(){if(user||sessionStorage.getItem("ort-guest"))return;$("#gate").hidden=false;document.body.classList.add("gated")}
function hideGate(){$("#gate").hidden=true;document.body.classList.remove("gated")}
$("#gate").onclick=e=>{const b=e.target.closest("[data-gate]");if(!b)return;const k=b.dataset.gate;
 if(k==="guest"){sessionStorage.setItem("ort-guest","1");hideGate();$("#input").focus();return}
 hideGate();openAuth(k)};
showGate();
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
 $("#authForm").reset();closeModals();renderAll();hideGate();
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
