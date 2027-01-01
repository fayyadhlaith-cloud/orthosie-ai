// Orthosie AI server (Cloudflare Worker)
// GET  /image?prompt=...&width=1024&height=1024&seed=123 -> picture made by FLUX.2 Klein
// POST /chat  {messages:[...], mode:"fast"|"deep"}  -> OpenAI-style streaming answer (Qwen3)
// GET  /speak?text=...&voice=thalia  -> MP3 of a realistic Deepgram Aura-2 voice
// POST /listen (audio body)          -> {text} what was said (Whisper), so voice mode works in every browser
// GET  /news?q=...  -> latest news articles from around the world (GDELT)
// GET  /read?url=... -> the title and text of a web page
// Needs a Workers AI binding named "AI" (Settings -> Bindings -> Workers AI).

const IMAGE_MODEL = "@cf/black-forest-labs/flux-2-klein-4b"; // newer, much better pictures
const HD_IMAGE_MODEL = "@cf/black-forest-labs/flux-2-klein-9b"; // sharper, still fast
const MAX_IMAGE_MODEL = "@cf/black-forest-labs/flux-2-dev";       // slow and super realistic (most of the free daily amount)
const BACKUP_IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
// Phobos's brains, best first. Cloudflare retires models sometimes (Qwen3 stopped working on 20 Nov 2026),
// so every job has a list: if the first one is gone the next one answers, and the admin panel shows a warning.
const GEMMA = "@cf/google/gemma-4-26b-a4b-it", BIG = "@cf/openai/gpt-oss-120b";
const FAST_MODELS = [GEMMA, "@cf/zai-org/glm-4.7-flash"];   // everyday chat (thinking switched off for speed)
const DEEP_MODELS = [BIG, GEMMA];                           // hard questions: think first
const BACKUP_CHAT_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";
// Phobos 1.4's brain: the smartest models Cloudflare hosts, tried in order
const PRO_MODELS = ["@cf/deepseek-ai/deepseek-v4.1-flash-1214", BIG]; // DeepSeek only answers on the paid plan
// Phobos Code: gpt-oss-120b is a smarter coder than qwen2.5-coder AND uses less power per word. The old one is the backup.
const CODE_MODELS = ["@cf/openai/gpt-oss-120b", "@cf/qwen/qwen2.5-coder-32b-instruct"];
const VISION_MODELS = [GEMMA, "@cf/meta/llama-4-scout-17b-16e-instruct"]; // can look at pictures
const ART_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast"; // quick picture-prompt writer
const VOICE_MODEL = "@cf/deepgram/aura-2-en";  // newer, much more natural voices
const OLD_VOICE_MODEL = "@cf/deepgram/aura-1";
const ES_VOICE_MODEL = "@cf/deepgram/aura-2-es";
const ES_VOICES = ["celeste","estrella","carina","diana","selena","javier","alvaro","nestor","sirio","aquila"];
const VOICES = ["thalia","andromeda","helena","luna","cora","pandora","apollo","arcas","aries","orion","hermes","draco","asteria","athena","hera","zeus","amalthea","aurora","callista","cordelia","delia","electra","harmonia","iris","juno","minerva","ophelia","phoebe","theia","vesta","atlas","hyperion","janus","jupiter","mars","neptune","odysseus","orpheus","pluto","saturn"];
const OLD_VOICES = { female: "asteria", male: "orion", thalia: "asteria", andromeda: "stella", helena: "hera", luna: "luna", cora: "athena", pandora: "athena", apollo: "perseus", arcas: "arcas", aries: "arcas", orion: "orion", hermes: "orpheus", draco: "helios", zeus: "zeus" };
const LISTEN_MODEL = "@cf/openai/whisper-large-v3-turbo";
const BACKUP_LISTEN_MODEL = "@cf/openai/whisper";
const ALLOWED_ORIGINS = ["https://orthosie.pages.dev", "https://fayyadhlaith-cloud.github.io"]; // the new address and the old one
const BLOCKED = /\b(nude|naked|nsfw|porn|sexy|sex|gore|gory|blood|bloody|kill|murder|corpse|weapon|gun|drugs?)\b/i;

const siteOk = o => ALLOWED_ORIGINS.includes(o) || /^https:\/\/[a-z0-9-]+\.orthosie\.pages\.dev$/.test(o);
function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "";
  const ok = siteOk(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Access-Control-Expose-Headers": "X-Phobos-Brain",
    "Vary": "Origin",
  };
}

const json = (data, status, cors) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });

function friendlyError(e) {
  const msg = String(e && e.message || e);
  if (/4006|daily free allocation|neurons/i.test(msg)) return { code: "daily_limit", status: 429, error: "Orthosie's free daily limit is used up. It resets at 6 PM Central (midnight UTC).", detail: msg.slice(0, 300) };
  return { code: "server", status: 502, error: "The AI service had a problem. Please try again.", detail: msg.slice(0, 300) };
}

// ---- picture budget: keeps chat working when lots of pictures are made ----
// Counts in memory (resets each day at midnight UTC). Pictures cost far more than chat, so they get a share of the day.
const PIC_UNITS = { fast: 1, hd: 13, max: 28, edit: 28, edit_hd: 16 }; // matches the real daily power: HD ~13x a fast picture, best ~30x
const PIC_DAY_TOTAL = 60;      // all users together (~4,000 of the 10,000 daily power, so chat keeps working)
const PIC_DAY_PER_USER = 15;   // one person (by network address)
const PIC_DOWNGRADE_AT = 25;   // after this, best-quality pictures use the cheaper model
const usage = { day: "", all: 0, users: new Map() };
// The last 30% of every day is kept for the owner, so the person who made Orthosie can always use it.
// "Owner" comes from the server's own check of the Google sign-in, never from what the browser says.
const OWNER_SAVED_AFTER = 7000; // for pictures. Chat has its own, softer steps (powerRule)
const powerUsed = async (db, day) => (await db.prepare("SELECT n FROM stats WHERE day = ? AND k = 'power'").bind(day).first().catch(() => null))?.n || 0;
async function isTheOwner(req, env, db) { const me = await sessionUser(req, db).catch(() => null); return !!me && (await roleFor(me, env, db).catch(() => "user")) === "owner"; }
async function picGate(req, kind, env) {
  const day = new Date().toISOString().slice(0, 10);
  if (usage.day !== day) { usage.day = day; usage.all = 0; usage.users.clear(); }
  const who = req.headers.get("CF-Connecting-IP") || "anon";
  let mine = usage.users.get(who) || 0;
  // with the database the counts survive restarts (a counter that never forgets)
  const db = await dbReady(env);
  if (db) try {
    const rows = (await db.prepare("SELECT who, units FROM usage WHERE day = ? AND who IN ('*', ?)").bind(day, who).all()).results || [];
    for (const r of rows) { if (r.who === "*") usage.all = Math.max(usage.all, r.units); else mine = Math.max(mine, r.units); }
  } catch {}
  if (db) { const p = await powerUsed(db, day);
    if (p >= OWNER_SAVED_AFTER || mine + 30 > PIC_DAY_PER_USER || usage.all + 30 > PIC_DAY_TOTAL) {
      if (await isTheOwner(req, env, db)) { const k = kind === "max" || kind === "edit" ? "hd" : kind; await bump(db, day, { pictures: 1, power: PIC_POWER[kind === "edit" ? "edit_hd" : k] || 105, "p:pic": PIC_POWER[kind === "edit" ? "edit_hd" : k] || 105 }).catch(() => {}); return { kind: kind === "edit" ? "edit_hd" : k }; }
      if (p >= OWNER_SAVED_AFTER) return { block: { code: "pic_paused", status: 429, error: "Today's shared picture credits are used up. They come back at 6 PM Central." } };
    } }
  let k = kind;
  if ((k === "max" || k === "edit") && (usage.all >= PIC_DOWNGRADE_AT || mine >= PIC_DAY_PER_USER - 5)) k = k === "edit" ? "edit_hd" : "hd";
  if (mine + (PIC_UNITS[k] || 2) > PIC_DAY_PER_USER || usage.all + (PIC_UNITS[k] || 2) > PIC_DAY_TOTAL) k = "fast"; // use the quick model instead of saying no
  const cost = PIC_UNITS[k] || 2;
  if (mine + cost > PIC_DAY_PER_USER) return { block: { code: "pic_user_limit", status: 429, error: "You've made a lot of pictures today! Picture making refills at 6 PM Central. Chat still works." } };
  if (usage.all + cost > PIC_DAY_TOTAL) return { block: { code: "pic_paused", status: 429, error: "Pictures are resting for today so chat keeps working for everyone. They come back at 6 PM Central." } };
  usage.all += cost; usage.users.set(who, mine + cost);
  if (db) try {
    await db.batch(["*", who].map(x => db.prepare("INSERT INTO usage (day, who, units) VALUES (?, ?, ?) ON CONFLICT(day, who) DO UPDATE SET units = units + excluded.units").bind(day, x, cost)));
    await bump(db, day, { pictures: 1, power: PIC_POWER[k] || 105, "p:pic": PIC_POWER[k] || 105 });
    if (Math.random() < 0.05) await db.prepare("DELETE FROM usage WHERE day < ?").bind(day).run();
  } catch {}
  return { kind: k };
}

// ---- fair use: everybody gets answers all day ----
// Counted in real power. Nobody is stopped early: when power gets low, answers move to the cheap quick brain first.
// Every device counts by itself, so a friend or brother on the same Wi-Fi has his own share.
const DEVICE_BIG = 1500, DEVICE_MAX = 2600, HOME_MAX = 5200; // after BIG: quick brain only. After MAX: back tomorrow
const SAVE_MODE_AT = 7000, NEW_ONLY_AT = 9000, FULL_AT = 9750, CHAT_PER_MINUTE = 30; // 7000: quick brain for all. 9000: kept for people who barely used it today
const minute = new Map();
const chatCost = (mode, letters, low) => { const pw = CHAT_POWER[mode] || CHAT_POWER.fast; return Math.max(1, Math.round(letters * pw[0] / 1e6 + pw[1] * (low ? (mode === "pro" || mode === "code" ? 0.75 : 0.35) : 1))); };
// the rule by itself: power used by all, this device, this home -> "ok", "save" (quick brain) or the reason it stops
function powerRule(used, mine, home, owner) {
  if (owner) return "ok";
  if (used >= FULL_AT || (used >= NEW_ONLY_AT && mine > 150)) return "daily_limit";
  if ((mine >= DEVICE_MAX || home >= HOME_MAX) && used > 3000) return "chat_user_limit";
  return used >= SAVE_MODE_AT || (mine >= DEVICE_BIG && used > 3000) ? "save" : "ok";
}
const LIMIT_TEXT = { daily_limit: "Orthosie's shared credits for today are used up. They refill at 6 PM Central.", chat_user_limit: "You've used your share of today's free credits." };
// returns { error } when it has to stop, or { mode, max } for how to answer
async function chatGate(req, body, env, ctx, letters = 0, low = false) {
  const ip = req.headers.get("CF-Connecting-IP") || "anon", did = /^[a-z0-9]{10,24}$/.test(body.did || "") ? body.did : "", home = "h:" + ip, who = did ? "d:" + ip + ":" + did : home, now = Date.now(), day = today();
  let mode = CHAT_POWER[body.mode] ? body.mode : "fast", max = 0;
  if (minute.size > 5000) minute.clear();
  const hits = (minute.get(who) || []).filter(t => now - t < 60000);
  if (hits.length >= CHAT_PER_MINUTE) return { error: { code: "slow_down", error: "That's a lot of messages at once. Retry after 20s" } };
  hits.push(now); minute.set(who, hits);
  const db = await dbReady(env).catch(() => null);
  if (!db) return { mode, max };
  try {
    const rows = (await db.prepare("SELECT who, units FROM usage WHERE day = ? AND who IN (?, ?)").bind(day, who, home).all()).results || [];
    const of = k => rows.find(x => x.who === k)?.units || 0, used = await powerUsed(db, day);
    let rule = powerRule(used, of(who), of(home), false);
    if (rule !== "ok" && await isTheOwner(req, env, db)) rule = "ok";
    if (rule === "save") { if (mode !== "lite" && mode !== "vision") mode = "fast"; max = 1600; }
    else if (rule !== "ok") return hasBattery(env) ? { mode, max: 1600, battery: true } : { error: { code: rule, error: LIMIT_TEXT[rule] } };
    const cost = chatCost(mode, letters, low), names = who === home ? [home] : [who, home];
    const note = Promise.all([
      db.batch(names.map(n => db.prepare("INSERT INTO usage (day, who, units) VALUES (?, ?, ?) ON CONFLICT(day, who) DO UPDATE SET units = units + excluded.units").bind(day, n, cost))),
      bump(db, day, { answers: 1, power: cost, ["p:" + mode]: cost }),
      Math.random() < 0.02 ? db.prepare("DELETE FROM usage WHERE day < ?").bind(day).run() : null,
    ]).catch(() => {});
    if (ctx && ctx.waitUntil) ctx.waitUntil(note); else await note;
  } catch {}
  return { mode, max };
}
// ---- numbers for the admin panel: only daily totals, never who did what ----
async function bump(db, day, adds) {
  await db.prepare("CREATE TABLE IF NOT EXISTS stats (day TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, k))").run();
  await db.batch(Object.entries(adds).filter(x => x[1] > 0).map(([k, n]) => db.prepare("INSERT INTO stats (day, k, n) VALUES (?, ?, ?) ON CONFLICT(day, k) DO UPDATE SET n = n + excluded.n").bind(day, k, Math.round(n))));
}
// about how much power a chat answer uses: [per million letters in, usual cost of the answer], from Cloudflare's price list
const CHAT_POWER = { lite: [1150, 8], fast: [2270, 10], deep: [7950, 45], vision: [2270, 16], code: [7950, 180], pro: [7950, 180] };
const PIC_POWER = { fast: 105, hd: 1360, max: 3000, edit: 3000, edit_hd: 1700 };
const today = () => new Date().toISOString().slice(0, 10);
async function handleStat(req, env, cors) {
  let b; try { b = JSON.parse((await req.text()).slice(0, 60000)); } catch { return json({ error: "Bad data" }, 400, cors); }
  const db = await dbReady(env); if (!db) return json({ ok: false }, 200, cors);
  // people online: a random number that changes every visit, nothing about who it is
  if (b.e === "here") {
    if (!/^[a-z0-9]{12,20}$/.test(b.id || "")) return json({ ok: false }, 400, cors);
    await db.prepare("CREATE TABLE IF NOT EXISTS online (id TEXT PRIMARY KEY, t INTEGER NOT NULL)").run();
    const c = (await db.prepare("SELECT COUNT(*) AS n FROM online").first())?.n || 0; if (c > 3000) return json({ ok: false }, 200, cors);
    await db.batch([db.prepare("INSERT INTO online (id, t) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET t = excluded.t").bind(b.id, Date.now()), db.prepare("DELETE FROM online WHERE t < ?").bind(Date.now() - 200000)]);
    return json({ ok: true }, 200, cors);
  }
  const who = "s:" + (req.headers.get("CF-Connecting-IP") || "anon"), day = today();
  const n = (await db.prepare("INSERT INTO usage (day, who, units) VALUES (?, ?, 1) ON CONFLICT(day, who) DO UPDATE SET units = units + 1 RETURNING units").bind(day, who).first())?.units || 1;
  if (n > 60) return json({ ok: false }, 429, cors); // a whole family or class fits, a robot doesn't
  if (b.e === "visit") { await bump(db, day, { visitors: 1, newbies: b.isNew ? 1 : 0 }); return json({ ok: true }, 200, cors); }
  if (b.e === "down") {
    await db.prepare("CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, q TEXT, a TEXT, why TEXT, model TEXT)").run();
    const cut = (x, m) => String(x || "").slice(0, m);
    // only the reason is kept: what people ask stays between them and Phobos
    await db.prepare("INSERT INTO feedback (t, q, a, why, model) VALUES (?, '', '', ?, ?)").bind(Date.now(), cut(b.why, 40), cut(b.model, 40)).run();
    await db.prepare("DELETE FROM feedback WHERE t < ? OR id NOT IN (SELECT id FROM feedback ORDER BY id DESC LIMIT 200)").bind(Date.now() - 30 * 864e5).run();
    await bump(db, day, { downs: 1 }); return json({ ok: true }, 200, cors);
  }
  return json({ error: "Unknown" }, 400, cors);
}
// MDN, the official web coding docs
async function handleDocs(url, env, cors) {
  const q = (url.searchParams.get("q") || "").trim().slice(0, 100); if (!q) return json({ results: [] }, 200, cors);
  try {
    const j = await fetch(`https://developer.mozilla.org/api/v1/search?locale=en-US&q=${encodeURIComponent(q)}`, { headers: { "User-Agent": UA }, cf: { cacheTtl: 86400 }, signal: AbortSignal.timeout(5000) }).then(r => r.json());
    return new Response(JSON.stringify({ results: (j.documents || []).slice(0, 3).map(d => ({ title: d.title, url: "https://developer.mozilla.org" + d.mdn_url, snippet: String(d.summary || "").replace(/\s+/g, " ").slice(0, 400), site: "MDN" })) }), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=86400" } });
  } catch { return json({ results: [] }, 200, cors); }
}
// the AI parts only answer the Orthosie website, so other sites can't use your power
const fromUs = req => { const o = req.headers.get("Origin") || ""; return siteOk(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o); };

// ---- accounts and sync (Cloudflare D1 database, binding "DB") ----
let dbOk = null;
async function dbReady(env) {
  if (!env || !env.DB) return null;
  if (dbOk) return env.DB;
  try {
    await env.DB.batch([
      env.DB.prepare("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, name TEXT, salt TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires INTEGER NOT NULL)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS userdata (user_id INTEGER PRIMARY KEY, body TEXT, updated INTEGER)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, who TEXT NOT NULL, units INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, who))"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS tries (k TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS lessons (id INTEGER PRIMARY KEY AUTOINCREMENT, q TEXT NOT NULL, fix TEXT NOT NULL, t INTEGER)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS admins (email TEXT PRIMARY KEY, added_by TEXT, added INTEGER)"),
    ]);
    dbOk = true; return env.DB;
  } catch { return null; }
}
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const randTok = n => b64u(crypto.getRandomValues(new Uint8Array(n)));
const sha = async s => b64u(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
async function passHash(pass, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveBits"]);
  return b64u(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 20000 }, key, 256));
}
function sameStr(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
async function sessionUser(req, db) {
  const t = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!t || t.length < 20) return null;
  const row = await db.prepare("SELECT u.id, u.email, u.name, u.hash FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires > ?").bind(await sha(t), Date.now()).first();
  return row || null;
}
// ---- Google sign-in + owner/admin roles ----
// The owner's Google email is stored only as a SHA-256 fingerprint (set OWNER_EMAIL_SHA256 in wrangler.toml), so it isn't readable in this public file.
let gKeys = null, gKeysAt = 0;
async function googleKeys() {
  if (gKeys && Date.now() - gKeysAt < 3600e3) return gKeys;
  const j = await fetch("https://www.googleapis.com/oauth2/v3/certs").then(r => r.json());
  gKeys = j.keys || []; gKeysAt = Date.now(); return gKeys;
}
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
async function verifyGoogle(cred, clientId) {
  const [h, p, sig] = String(cred || "").split(".");
  if (!h || !p || !sig) throw new Error("bad token");
  const head = JSON.parse(new TextDecoder().decode(unb64u(h))), body = JSON.parse(new TextDecoder().decode(unb64u(p)));
  const jwk = (await googleKeys()).find(k => k.kid === head.kid);
  if (!jwk || head.alg !== "RS256") throw new Error("unknown key");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64u(sig), new TextEncoder().encode(h + "." + p));
  if (!ok) throw new Error("bad signature");
  if (body.aud !== clientId) throw new Error("wrong app");
  if (!["accounts.google.com", "https://accounts.google.com"].includes(body.iss)) throw new Error("wrong issuer");
  if (body.exp * 1000 < Date.now()) throw new Error("expired");
  if (!body.email || body.email_verified === false) throw new Error("email not verified");
  return body;
}
// Admin powers only count when Google itself proved the email is theirs.
// (Anybody can type any email into the email sign-up, so those accounts are never admins.)
const roleFor = async (u, env, db) => u && u.hash === "google" ? await roleOf(u.email, env, db) : "user";
async function roleOf(email, env, db) {
  const e = String(email || "").toLowerCase();
  if (env.OWNER_EMAIL_SHA256 && (await sha256hex(e)) === String(env.OWNER_EMAIL_SHA256).toLowerCase()) return "owner";
  if (db && await db.prepare("SELECT email FROM admins WHERE email = ?").bind(e).first()) return "admin";
  return "user";
}
async function sha256hex(s) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, "0")).join(""); }
async function newSession(db, userId) {
  const token = randTok(32);
  await db.prepare("INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)").bind(await sha(token), userId, Date.now() + 90 * 864e5).run();
  return token;
}

// Google or Microsoft proved this email. If somebody made a password account with it before, that password and its log-ins stop working.
async function provenUser(db, email, name, how) {
  const find = () => db.prepare("SELECT id, email, name, hash FROM users WHERE email = ?").bind(email).first();
  let u = await find();
  if (!u) { await db.prepare("INSERT INTO users (email, name, salt, hash, created) VALUES (?, ?, '', ?, ?)").bind(email, name, how, Date.now()).run(); u = await find(); }
  else if (u.hash !== how) { await db.batch([db.prepare("UPDATE users SET salt = '', hash = ? WHERE id = ?").bind(how, u.id), db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(u.id)]); }
  return u;
}
let msKeys = null, msKeysAt = 0;
const MS_HOME = "9188040d-6c67-4c5b-b112-36a304b66dad"; // personal Microsoft accounts (Outlook, Hotmail, Xbox)
async function verifyMicrosoft(cred, clientId, nonce) {
  const [h, p, sig] = String(cred || "").split("."); if (!h || !p || !sig) throw new Error("bad token");
  const read = x => JSON.parse(new TextDecoder().decode(unb64u(x))), head = read(h), body = read(p);
  if (!msKeys || Date.now() - msKeysAt > 3600e3) { msKeys = (await fetch("https://login.microsoftonline.com/consumers/discovery/v2.0/keys").then(r => r.json())).keys || []; msKeysAt = Date.now(); }
  const jwk = msKeys.find(k => k.kid === head.kid); if (!jwk || head.alg !== "RS256") throw new Error("unknown key");
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  if (!await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64u(sig), new TextEncoder().encode(h + "." + p))) throw new Error("bad signature");
  if (body.aud !== clientId || body.tid !== MS_HOME || body.iss !== `https://login.microsoftonline.com/${MS_HOME}/v2.0`) throw new Error("wrong app");
  if (!(body.exp * 1000 > Date.now()) || !nonce || body.nonce !== nonce) throw new Error("expired or reused");
  if (!body.email) throw new Error("no email");
  return body;
}
async function handleAccount(req, url, env, cors) {
  const db = await dbReady(env);
  if (!db) return json({ error: "Accounts aren't set up on the server yet", code: "no_db" }, 503, cors);
  const path = url.pathname;
  if (req.method === "POST" && path === "/auth/google") {
    if (!env.GOOGLE_CLIENT_ID) return json({ error: "Google sign-in isn't set up yet", code: "no_google" }, 503, cors);
    let b; try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400, cors); }
    let g; try { g = await verifyGoogle(b.credential, env.GOOGLE_CLIENT_ID); } catch (e) { return json({ error: "Google sign-in didn't work. Try again." }, 401, cors); }
    const email = String(g.email).toLowerCase(), name = String(g.name || g.given_name || email.split("@")[0]).slice(0, 40);
    const u = await provenUser(db, email, name, "google");
    return json({ token: await newSession(db, u.id), user: { email: u.email, name: u.name, picture: g.picture || "", role: await roleOf(email, env, db) } }, 200, cors);
  }
  if (req.method === "POST" && path === "/auth/microsoft") {
    if (!env.MICROSOFT_CLIENT_ID) return json({ error: "Microsoft sign-in isn't set up yet", code: "no_microsoft" }, 503, cors);
    let b; try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400, cors); }
    let g; try { g = await verifyMicrosoft(b.credential, env.MICROSOFT_CLIENT_ID, String(b.nonce || "")); } catch { return json({ error: "Microsoft sign-in didn't work. Try again." }, 401, cors); }
    const email = String(g.email).toLowerCase(), name = String(g.name || email.split("@")[0]).slice(0, 40);
    const old = await db.prepare("SELECT hash FROM users WHERE email = ?").bind(email).first();
    if (old && old.hash === "google") return json({ error: "This email uses Google. Tap 'Continue with Google' instead." }, 409, cors);
    const u = await provenUser(db, email, name, "microsoft");
    return json({ token: await newSession(db, u.id), user: { email: u.email, name: u.name, picture: "", role: "user" } }, 200, cors);
  }
  if (req.method === "POST" && (path === "/auth/signup" || path === "/auth/login")) {
    let b; try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400, cors); }
    const email = String(b.email || "").trim().toLowerCase().slice(0, 120), pass = String(b.password || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "That email doesn't look right" }, 400, cors);
    if (pass.length < (path === "/auth/signup" ? 8 : 6) || pass.length > 200) return json({ error: "Passwords need at least 8 characters" }, 400, cors);
    // slow down people guessing passwords: 8 wrong tries locks that email for 15 minutes
    const tk = "login:" + email, now = Date.now();
    const tr = await db.prepare("SELECT n, until FROM tries WHERE k = ?").bind(tk).first();
    if (tr && tr.n >= 8 && tr.until > now) return json({ error: "Too many tries. Wait 15 minutes and try again." }, 429, cors);
    if (path === "/auth/signup") {
      const name = String(b.name || email.split("@")[0]).trim().slice(0, 40);
      if (await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first()) return json({ error: "That email already has an account. Log in instead." }, 409, cors);
      const salt = randTok(16), hash = await passHash(pass, salt);
      await db.prepare("INSERT INTO users (email, name, salt, hash, created) VALUES (?, ?, ?, ?, ?)").bind(email, name, salt, hash, now).run();
    }
    const u = await db.prepare("SELECT id, email, name, salt, hash FROM users WHERE email = ?").bind(email).first();
    if (u && u.hash === "google") return json({ error: "This email uses Google. Tap 'Continue with Google' instead." }, 401, cors);
    if (u && u.hash === "microsoft") return json({ error: "This email uses Microsoft. Tap 'Continue with Microsoft' instead." }, 401, cors);
    if (!u || !sameStr(await passHash(pass, u.salt), u.hash)) {
      await db.prepare("INSERT INTO tries (k, n, until) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = CASE WHEN until < ? THEN 1 ELSE n + 1 END, until = ?").bind(tk, now + 900000, now, now + 900000).run();
      return json({ error: "Wrong email or password" }, 401, cors);
    }
    await db.prepare("DELETE FROM tries WHERE k = ?").bind(tk).run();
    const token = await newSession(db, u.id);
    if (Math.random() < 0.05) await db.prepare("DELETE FROM sessions WHERE expires < ?").bind(now).run();
    return json({ token, user: { email: u.email, name: u.name, role: "user" } }, 200, cors);
  }
  const me = await sessionUser(req, db);
  if (!me) return json({ error: "Please log in again", code: "auth" }, 401, cors);
  if (path === "/auth/logout" && req.method === "POST") { await db.prepare("DELETE FROM sessions WHERE token = ?").bind(await sha((req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, ""))).run(); return json({ ok: true }, 200, cors); }
  if (path === "/auth/me" && req.method === "GET") return json({ user: { email: me.email, name: me.name, role: await roleFor(me, env, db) } }, 200, cors);
  // admin panel access: the owner can give it to (or take it from) other accounts
  if (path.startsWith("/admin/")) {
    const role = await roleFor(me, env, db);
    if (role !== "owner" && role !== "admin") return json({ error: "Admins only" }, 403, cors);
    if (path === "/admin/list" && req.method === "GET") {
      const rows = (await db.prepare("SELECT email, added FROM admins ORDER BY added DESC").all()).results || [];
      const users = (await db.prepare("SELECT COUNT(*) AS n FROM users").first())?.n || 0;
      return json({ admins: rows, users, you: role }, 200, cors);
    }
    if (path === "/admin/stats" && req.method === "GET") {
      const since = new Date(Date.now() - 13 * 864e5).toISOString().slice(0, 10);
      const rows = (await db.prepare("SELECT day, k, n FROM stats WHERE day >= ?").bind(since).all().catch(() => ({}))).results || [];
      const fb = (await db.prepare("SELECT why, COUNT(*) AS n FROM feedback GROUP BY why ORDER BY n DESC LIMIT 12").all().catch(() => ({}))).results || [];
      const ls = (await db.prepare("SELECT id, q, fix FROM lessons ORDER BY id DESC LIMIT 200").all().catch(() => ({}))).results || [];
      const on = (await db.prepare("SELECT COUNT(*) AS n FROM online WHERE t > ?").bind(Date.now() - 200000).first().catch(() => null))?.n || 0;
      return json({ day: today(), rows, online: on, feedback: fb, lessons: ls, batteries: Object.fromEntries(BATTERIES.map(b => [b.id, !!env[b.key]])) }, 200, cors);
    }
    if (path === "/admin/lesson" && req.method === "POST") { // only admins get this far
      const b = await req.json().catch(() => ({})); lessonBox.t = 0;
      if (b.del) { await db.prepare("DELETE FROM lessons WHERE id = ?").bind(parseInt(b.del, 10) || 0).run(); return json({ ok: true }, 200, cors); }
      const q = String(b.q || "").trim().slice(0, 300), fix = String(b.fix || "").trim().slice(0, 600);
      if (q.length < 3 || fix.length < 2) return json({ error: "Write the right answer first" }, 400, cors);
      await db.prepare("INSERT INTO lessons (q, fix, t) VALUES (?, ?, ?)").bind(q, fix, Date.now()).run();
      if (b.id) await db.prepare("DELETE FROM feedback WHERE id = ?").bind(parseInt(b.id, 10) || 0).run();
      return json({ ok: true }, 200, cors);
    }
    if (path === "/admin/feedback/done" && req.method === "POST") {
      const b = await req.json().catch(() => ({})); await db.prepare("DELETE FROM feedback WHERE id = ?").bind(parseInt(b.id, 10) || 0).run(); return json({ ok: true }, 200, cors);
    }
    if (role !== "owner") return json({ error: "Only the owner can change who is an admin" }, 403, cors);
    let b; try { b = await req.json(); } catch { b = {}; }
    const email = String(b.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Type a real email" }, 400, cors);
    if (path === "/admin/grant" && req.method === "POST") { await db.prepare("INSERT INTO admins (email, added_by, added) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING").bind(email, me.email, Date.now()).run(); return json({ ok: true }, 200, cors); }
    if (path === "/admin/revoke" && req.method === "POST") { await db.prepare("DELETE FROM admins WHERE email = ?").bind(email).run(); return json({ ok: true }, 200, cors); }
  }
  if (path === "/auth/delete" && req.method === "POST") {
    await db.batch([db.prepare("DELETE FROM userdata WHERE user_id = ?").bind(me.id), db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(me.id), db.prepare("DELETE FROM users WHERE id = ?").bind(me.id)]);
    return json({ ok: true }, 200, cors);
  }
  if (path === "/sync" && req.method === "GET") {
    const row = await db.prepare("SELECT body, updated FROM userdata WHERE user_id = ?").bind(me.id).first();
    return new Response(JSON.stringify({ updated: row?.updated || 0, data: row?.body ? JSON.parse(row.body) : null }), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  if (path === "/sync" && req.method === "PUT") {
    const text = await req.text();
    if (text.length > 1_800_000) return json({ error: "Too much to sync" }, 413, cors);
    try { JSON.parse(text); } catch { return json({ error: "Bad data" }, 400, cors); }
    const now = Date.now();
    await db.prepare("INSERT INTO userdata (user_id, body, updated) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET body = excluded.body, updated = excluded.updated").bind(me.id, text, now).run();
    return json({ ok: true, updated: now }, 200, cors);
  }
  return json({ error: "Not found" }, 404, cors);
}

// Turns whatever the picture model sends back (base64 text, data URL, bytes or a stream) into image bytes
async function imageBytes(out) {
  let v = out && typeof out === "object" && "image" in out ? out.image : out;
  if (v instanceof Response) v = v.body;
  if (v instanceof ReadableStream) return new Uint8Array(await new Response(v).arrayBuffer());
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (typeof v === "string") {
    const b64 = v.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
    return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  }
  throw new Error("Unknown picture format: " + typeof v);
}
const imageType = b => b[0] === 0x89 && b[1] === 0x50 ? "image/png" : b[0] === 0x52 && b[1] === 0x49 ? "image/webp" : "image/jpeg";

async function handleImage(url, env, cors, req) {
  const prompt = (url.searchParams.get("prompt") || "").trim().slice(0, 2000);
  if (!prompt) return json({ error: "Missing prompt" }, 400, cors);
  if (BLOCKED.test(prompt)) return json({ code: "blocked", error: "That picture isn't allowed. Try something else!" }, 400, cors);
  const size = n => Math.min(1536, Math.max(256, Math.round((parseInt(url.searchParams.get(n) || "1024", 10) || 1024) / 16) * 16));
  const width = size("width"), height = size("height");
  const seed = Math.abs(parseInt(url.searchParams.get("seed") || "0", 10)) % 2147483647 || Math.floor(Math.random() * 1e9);
  // Art director: the chat AI turns a short idea into a rich, detailed picture description.
  let full = prompt;
  if (url.searchParams.get("raw") !== "1") try {
    const r = await env.AI.run(ART_MODEL, { max_tokens: 160, temperature: 0.6, messages: [
      { role: "system", content: "You write prompts for an image AI. Rewrite the user's idea into ONE vivid, detailed English description (max 70 words): main subject first, then what it looks like, pose, setting, lighting, colors, art style and camera angle. Keep every detail the user asked for and keep it family-friendly. Reply with the description only." },
      { role: "user", content: prompt } ] });
    const t = String(r.response || "").trim().replace(/^["']|["']$/g, "");
    if (t.length > 20) full = t.slice(0, 1500);
  } catch {}
  let bytes;
  try {
    const form = new FormData();
    form.append("prompt", full); form.append("width", String(width)); form.append("height", String(height)); form.append("seed", String(seed));
    const fr = new Response(form);
    // quality: fast (klein 4B), hd (klein 9B) or max (FLUX.2 dev with many steps, super realistic)
    let q = url.searchParams.get("q") || (url.searchParams.get("hd") === "1" ? "hd" : "fast");
    if (req) { const g = await picGate(req, q, env); if (g.block) return json(g.block, 429, cors); q = g.kind; }
    const steps = Math.min(50, Math.max(10, parseInt(url.searchParams.get("steps") || "30", 10) || 30));
    const chain = q === "max" ? [MAX_IMAGE_MODEL, HD_IMAGE_MODEL, IMAGE_MODEL] : q === "hd" ? [HD_IMAGE_MODEL, IMAGE_MODEL] : [IMAGE_MODEL];
    let out, lastErr;
    for (const model of chain) {
      const f = new FormData();
      f.append("prompt", full); f.append("width", String(width)); f.append("height", String(height)); f.append("seed", String(seed));
      if (model === MAX_IMAGE_MODEL) { f.append("steps", String(steps)); f.append("guidance", "4"); }
      const r = new Response(f);
      try { out = await env.AI.run(model, { multipart: { body: r.body, contentType: r.headers.get("content-type") } }); break; }
      catch (e) { lastErr = e; if (/4006|neurons/i.test(String(e && e.message))) throw e; }
    }
    if (!out) throw lastErr || new Error("no image");
    bytes = await imageBytes(out);
  } catch (e) {
    if (/4006|neurons/i.test(String(e && e.message))) throw e;
    bytes = await imageBytes(await env.AI.run(BACKUP_IMAGE_MODEL, { prompt: full, steps: 8 }));
  }
  return new Response(bytes, { headers: { ...cors, "Content-Type": imageType(bytes), "Cache-Control": "public, max-age=86400" } });
}

// Turns Workers AI's stream ({"response":"..."}) into OpenAI-style chunks the app already understands.
function toOpenAIStream(stream, max = 0) {
  const enc = new TextEncoder(), dec = new TextDecoder();
  let buf = "", thinking = false, thought = "";
  const visible = text => { // moves Qwen's <think>...</think> notes out of the answer (they're sent separately as "reasoning")
    let out = "";
    while (text) {
      if (thinking) { const i = text.indexOf("</think>"); if (i < 0) { thought += text; return out; } thought += text.slice(0, i); thinking = false; text = text.slice(i + 8); }
      else { const i = text.indexOf("<think>"); if (i < 0) return out + text; out += text.slice(0, i); thinking = true; text = text.slice(i + 7); }
    }
    return out;
  };
  return stream.pipeThrough(new TransformStream({
    transform(chunk, ctrl) {
      buf += dec.decode(chunk, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith("data:")) continue;
        const data = t.slice(5).trim();
        if (data === "[DONE]") { ctrl.enqueue(enc.encode("data: [DONE]\n\n")); continue; }
        try {
          const j = JSON.parse(data);
          // Qwen sometimes sends a number token as a real number (17) instead of text ("17"), so turn everything into text
          const pick = v => (v === null || v === undefined || v === "") ? "" : String(v);
          const raw = pick(j.response) || pick(j.choices?.[0]?.delta?.content) || pick(j.choices?.[0]?.text);
          const text = visible(String(raw));
          const rs = pick(j.choices?.[0]?.delta?.reasoning_content) || pick(j.choices?.[0]?.delta?.reasoning) || thought;
          thought = "";
          if (rs) ctrl.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ delta: { reasoning: rs } }] }) + "\n\n"));
          if (text) ctrl.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ delta: { content: text } }] }) + "\n\n"));
          // "length" means the answer hit its limit, so the app knows it has to go on
          if (j.choices?.[0]?.finish_reason === "length" || (max && j.usage?.completion_tokens >= max - 1)) ctrl.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ delta: {}, finish_reason: "length" }] }) + "\n\n"));
        } catch { /* ignore partial lines */ }
      }
    },
    flush(ctrl) { ctrl.enqueue(enc.encode("data: [DONE]\n\n")); },
  }));
}

// ===== shared answer cache: the same first question with the exact same instructions gets the saved answer =====
// The key is a hash of EVERYTHING sent (mode + all instructions + the question), worked out here on the server,
// so nobody can plant a fake answer for other people, and personal instructions never match anyone else's.
function sseFromText(text) {
  const enc = new TextEncoder(), parts = text.match(/[\s\S]{1,60}/g) || [];
  return new ReadableStream({ start(c) { for (const p of parts) c.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ delta: { content: p } }] }) + "\n\n")); c.enqueue(enc.encode("data: [DONE]\n\n")); c.close(); } });
}
async function collectSSE(stream) {
  const rd = stream.getReader(), dec = new TextDecoder(); let buf = "", out = "", bad = false;
  for (;;) { const { done, value } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true });
    let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue; const d = line.slice(5).trim(); if (d === "[DONE]") continue;
      try { const j = JSON.parse(d); if (j.error || j.choices?.[0]?.finish_reason === "length") bad = true; out += j.choices?.[0]?.delta?.content || ""; } catch {} } }
  return bad ? "" : out;
}
async function handleChat(req, env, cors, ctx) {
  let body;
  try { body = await req.json(); } catch { return json({ error: "Bad JSON" }, 400, cors); }
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  const canCache = body.cache === 1 && msgs.filter(m => m && m.role !== "system").length === 1 && msgs.every(m => m && typeof m.content === "string") && String(msgs[msgs.length - 1]?.content || "").length <= (body.fact === 1 ? 16000 : 300) && body.mode !== "vision";
  const db = canCache ? await dbReady(env).catch(() => null) : null;
  let key = null;
  if (db) {
    try {
      await db.prepare("CREATE TABLE IF NOT EXISTS answers (k TEXT PRIMARY KEY, body TEXT NOT NULL, t INTEGER NOT NULL)").run();
      key = await sha256hex(JSON.stringify([body.mode || "fast", body.max_tokens || 0, msgs.map(m => [m.role, body.fact === 1 ? m.content : m.content.replace(/Today is [A-Z][a-z]+, [A-Z][a-z]+ \d+, \d{4}\./, "")])]));
      const hit = await db.prepare("SELECT body FROM answers WHERE k = ? AND t > ?").bind(key, Date.now() - (body.fact === 1 ? 3 * 36e5 : 30 * 864e5)).first();
      if (hit && hit.body) return new Response(sseFromText(hit.body), { headers: { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "X-Phobos-Cache": "hit" } });
    } catch { key = null; }
  }
  const letters = msgs.reduce((n, m) => n + (typeof m?.content === "string" ? m.content.length : 2000), 0), gate = await chatGate(req, body, env, ctx, letters, body.effort === "low"); if (gate.error) return json(gate.error, 429, cors); // saved answers above are free, so they don't count
  const askedMode = body.mode; body.mode = gate.mode; if (gate.max) body.max_tokens = Math.min(parseInt(body.max_tokens, 10) || gate.max, gate.max); body.onlyBattery = !!gate.battery;
  if (askedMode !== gate.mode || gate.max || gate.battery) key = null; // a shorter, low-power answer is never saved for other people
  await addLessons(body, env).catch(() => {});
  const res = await chatCore(body, env, cors);
  if (res.headers.get("X-Phobos-Battery") && gate.battery) { const n = dbReady(env).then(d => d && bump(d, today(), { answers: 1, groq: 1 })).catch(() => {}); if (ctx && ctx.waitUntil) ctx.waitUntil(n); else await n; }
  else if (res.headers.get("X-Phobos-Battery")) { const back = (async () => { const d = await dbReady(env); if (!d) return; await bump(d, today(), { groq: 1 }); await d.prepare("UPDATE stats SET n = MAX(0, n - ?) WHERE day = ? AND k IN ('power', ?)").bind(chatCost(body.mode, letters, body.effort === "low"), today(), "p:" + (CHAT_POWER[body.mode] ? body.mode : "fast")).run(); })().catch(() => {}); if (ctx && ctx.waitUntil) ctx.waitUntil(back); else await back; }
  if (!key || !res.ok || !res.body || !/event-stream/.test(res.headers.get("Content-Type") || "")) return res;
  const [a, b] = res.body.tee();
  const job = collectSSE(b).then(text => text.length > 40 && text.length < 60000 && (text.match(/```/g) || []).length % 2 === 0 ? db.prepare("INSERT OR REPLACE INTO answers (k, body, t) VALUES (?, ?, ?)").bind(key, text, Date.now()).run() : null)
    .then(() => Math.random() < 0.02 ? db.prepare("DELETE FROM answers WHERE t < ?").bind(Date.now() - 30 * 864e5).run() : null).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(job);
  return new Response(a, { status: res.status, headers: res.headers });
}
// ---- lessons: when someone reports a bad answer, an admin can write the right one, and Phobos uses it from then on ----
let lessonBox = { t: 0, l: [] };
const lessonWords = s => [...new Set(String(s || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(x => x.length > 2 && !/^(the|and|for|are|was|what|who|how|when|where|which|why|does|did|can|you|with|that|this|many|much|there|have|has)$/.test(x)))];
async function lessons(env) {
  if (Date.now() - lessonBox.t < 120000) return lessonBox.l;
  const db = await dbReady(env); if (!db) return [];
  const r = await db.prepare("SELECT id, q, fix FROM lessons ORDER BY id DESC LIMIT 200").all().catch(() => ({}));
  lessonBox = { t: Date.now(), l: (r.results || []).map(x => ({ ...x, w: lessonWords(x.q) })) };
  return lessonBox.l;
}
async function addLessons(body, env) {
  const q = lessonWords(String(body.q || "").slice(0, 400)); if (q.length < 1 || !Array.isArray(body.messages)) return;
  const hit = (await lessons(env)).filter(x => x.w.length && x.w.filter(y => q.includes(y)).length / Math.max(x.w.length, q.length) >= 0.6).slice(0, 2);
  const last = body.messages[body.messages.length - 1];
  if (hit.length && last && typeof last.content === "string") last.content += "\n\n(Checked by the owner of Orthosie for this kind of question. Trust it: " + hit.map(x => x.fix).join(" | ") + ")";
}
// ---- what is happening right now: free public lists, collected at most every 4 hours, no AI power ----
// ---- finding videos for the in-app browser (YouTube with its Restricted Mode on, so grown-up videos stay out) ----
async function handleVideos(url, cors) {
  const q = (url.searchParams.get("q") || "").trim().slice(0, 120);
  if (!q || NOT_FOR_KIDS.test(q)) return json({ videos: [] }, 200, cors);
  const r = await fetch("https://www.youtube.com/results?hl=en&gl=US&search_query=" + encodeURIComponent(q), { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "Accept-Language": "en-US,en;q=0.9", Cookie: "PREF=f2=8000000; SOCS=CAI" }, signal: AbortSignal.timeout(9000) }).catch(() => null);
  const t = r && r.ok ? await r.text() : "", videos = [], seen = new Set();
  for (const m of t.matchAll(/"videoRenderer":\{"videoId":"([\w-]{11})"/g)) {
    if (seen.has(m[1]) || videos.length >= 14) continue; seen.add(m[1]);
    const part = t.slice(m.index, m.index + 9000), get = re => { const x = part.match(re); try { return x ? JSON.parse('"' + x[1] + '"') : ""; } catch { return ""; } };
    const title = get(/"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/), channel = get(/"(?:longBylineText|ownerText)":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/), len = get(/"lengthText":\{[\s\S]{0,160}?"simpleText":"([\d:]+)"/);
    if (title && !NOT_FOR_KIDS.test(title)) videos.push({ id: m[1], title, channel, len });
  }
  return json({ videos }, 200, cors);
}
const NOT_FOR_KIDS = /\b(kill\w*|murder\w*|dead|death|dies|died|shoot\w*|shot|stab\w*|rap(e|ist|ed)|sex\w*|porn\w*|nude\w*|onlyfans|nsfw|suicid\w*|overdose|drugs?|cocaine|terror\w*|massacre|abus\w*|epstein|assault\w*|hentai|xxx|erotic\w*)\b/i;
async function handleNow(env, cors) {
  const db = await dbReady(env).catch(() => null); let old = null;
  if (db) try {
    await db.prepare("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, t INTEGER NOT NULL)").run();
    old = await db.prepare("SELECT v, t FROM kv WHERE k = 'now'").first();
    if (old && Date.now() - old.t < 4 * 36e5) return json({ items: JSON.parse(old.v) }, 200, cors);
  } catch {}
  const text = async u => { const r = await fetch(u, { headers: { "User-Agent": "Orthosie/1.0 (https://orthosie.pages.dev)" }, signal: AbortSignal.timeout(7000) }); return r.ok ? r.text() : ""; };
  const un = s => String(s || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, " ").replace(/&lt;[\s\S]*?&gt;/g, " ").replace(/&amp;/g, "&").replace(/&(quot|#34);/g, '"').replace(/&(apos|#39|#x27);/g, "'").replace(/&\w+;|&#\d+;/g, " ").replace(/\s+/g, " ").trim();
  const tag = (x, n) => un((x.match(new RegExp("<" + n + "[^>]*>([\\s\\S]*?)</" + n + ">", "i")) || [])[1]);
  const rss = x => (x.match(/<item[\s>][\s\S]*?<\/item>/gi) || []);
  const day = new Date(Date.now() - 864e5).toISOString().slice(0, 10).replace(/-/g, "/");
  const got = await Promise.allSettled([
    text("https://trends.google.com/trending/rss?geo=US").then(x => rss(x).slice(0, 25).map(i => ({ t: tag(i, "title"), a: tag(i, "ht:news_item_title"), k: "search" }))),
    text("https://knowyourmeme.com/newsfeed.rss").then(x => rss(x).slice(0, 30).map(i => ({ t: tag(i, "title"), a: tag(i, "description").slice(0, 400), k: "meme" }))),
    text("https://api.wikimedia.org/feed/v1/wikipedia/en/featured/" + day).then(x => (JSON.parse(x).mostread?.articles || []).slice(0, 30).map(a => ({ t: a.titles?.normalized || a.title, a: String(a.extract || "").slice(0, 300), k: "topic" }))),
  ]);
  const items = got.flatMap(r => r.status === "fulfilled" ? r.value : []).filter(x => x.t && x.t.length < 120 && !NOT_FOR_KIDS.test(x.t + " " + x.a)).slice(0, 80);
  if (!items.length) return json({ items: old ? JSON.parse(old.v) : [] }, 200, cors);
  if (db) await db.prepare("INSERT OR REPLACE INTO kv (k, v, t) VALUES ('now', ?, ?)").bind(JSON.stringify(items), Date.now()).run().catch(() => {});
  return json({ items }, 200, cors);
}
// ===== extra batteries: other companies with free power. Each one is off until a parent adds its key in Cloudflare as a secret =====
// GROQ_KEY (free every day), OPENROUTER_KEY (free every day), CEREBRAS_KEY (starter credit)
const GROQ = { think: ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"], chat: ["openai/gpt-oss-20b", "qwen/qwen3.8-27b", "openai/gpt-oss-120b"] };
const BATTERIES = [
  { id: "groq", key: "GROQ_KEY", url: "https://api.groq.com/openai/v1/chat/completions", models: GROQ, minute: 7600 }, // minute: word-pieces (tokens) one request may use, just under Groq's limit
  { id: "cerebras", key: "CEREBRAS_KEY", url: "https://api.cerebras.ai/v1/chat/completions", models: { think: ["gpt-oss-120b"], chat: ["gpt-oss-120b"] }, minute: 28000 },
  { id: "openrouter", key: "OPENROUTER_KEY", url: "https://openrouter.ai/api/v1/chat/completions", models: { think: ["openrouter/free"], chat: ["openrouter/free"] }, minute: 30000, extra: { provider: { data_collection: "deny" } } }, // only companies that don't keep what people write
];
const hasBattery = env => BATTERIES.some(b => env[b.key]);
async function askBattery(env, kind, messages, max, temp, effort) {
  if (messages.some(m => typeof m.content !== "string")) return null;
  const need = Math.ceil(messages.reduce((n, m) => n + m.content.length, 0) / 3.6);
  for (const b of BATTERIES) {
    const room = b.minute - need; if (!env[b.key] || room < Math.min(max, 900)) continue; // too long for this one
    for (const model of b.models[kind]) {
      const id = b.id + ":" + model; if ((resting.get(id) || 0) > Date.now()) continue;
      try {
        const r = await fetch(b.url, { method: "POST", signal: AbortSignal.timeout(60000), headers: { Authorization: "Bearer " + env[b.key], "Content-Type": "application/json" },
          body: JSON.stringify({ model, messages, stream: true, temperature: temp, [b.id === "openrouter" ? "max_tokens" : "max_completion_tokens"]: Math.min(max, room), ...(/gpt-oss/.test(model) ? { reasoning_effort: effort || (kind === "chat" ? "low" : "medium") } : b.id === "groq" ? { reasoning_format: "parsed" } : {}), ...(b.extra || {}) }) });
        if (r.ok && r.body) return { st: r.body, model: b.id + "/" + model.split("/").pop(), battery: b.id };
        const wait = parseFloat(r.headers.get("retry-after")) || (r.status === 429 ? 60 : 600);
        resting.set(id, Date.now() + Math.min(6 * 3600, Math.max(5, wait)) * 1000);
        if (r.status === 401 || r.status === 403 || r.status === 402) { for (const m of b.models.think) resting.set(b.id + ":" + m, Date.now() + 1800e3); try { const db = await dbReady(env); if (db) await bump(db, today(), { ["dead:" + b.id + "-key"]: 1 }); } catch {} break; }
      } catch { resting.set(id, Date.now() + 60000); }
    }
  }
  return null;
}
const outOfPower = e => /4006|daily free allocation|neurons/i.test(String(e && e.message || e));
const resting = new Map(); // brains that just said no -> when to try them again
const needsPaid = new Set(["@cf/deepseek-ai/deepseek-v4.1-flash-1214"]);
// asks each brain in order until one answers
async function think(env, models, messages, max, temp, thinking, effort) {
  let last;
  for (const model of models) {
    if ((resting.get(model) || 0) > Date.now() && model !== models[models.length - 1]) continue;
    const opt = { messages, stream: true, temperature: temp };
    if (/gemma-4|glm-/.test(model)) { opt.max_completion_tokens = max; opt.chat_template_kwargs = { enable_thinking: !!thinking }; } else opt.max_tokens = max;
    if (effort && /gpt-oss/.test(model)) try { return { st: await env.AI.run(model, { ...opt, reasoning_effort: effort }), model }; } catch (e) { if (/4006|neurons/i.test(String(e && e.message))) throw e; }
    try { return { st: await env.AI.run(model, opt), model }; }
    catch (e) {
      last = e; if (/4006|neurons/i.test(String(e && e.message))) throw e;
      resting.set(model, Date.now() + 10 * 60e3);
      if (!needsPaid.has(model)) try { const db = await dbReady(env); if (db) await bump(db, today(), { ["dead:" + model.split("/").pop()]: 1 }); } catch {}
    }
  }
  throw last || new Error("no brain answered");
}
async function chatCore(body, env, cors) {
  // always keep Phobos's instructions (system), plus the last 40 chat messages
  // text messages, or (for photos) a list of text and image parts
  const part = p => p && p.type === "image_url" && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(p.image_url?.url || "") && p.image_url.url.length < 6_000_000
    ? { type: "image_url", image_url: { url: p.image_url.url } } : { type: "text", text: String(p?.text || "").slice(0, 30000) };
  const all = Array.isArray(body.messages) ? body.messages.map(m => ({
    role: m.role === "assistant" || m.role === "system" ? m.role : "user",
    content: Array.isArray(m.content) ? m.content.slice(0, 5).map(part) : String(m.content || "").slice(0, 30000),
  })) : [];
  const messages = [...all.filter(m => m.role === "system"), ...all.filter(m => m.role !== "system").slice(-40)];
  if (!messages.length) return json({ error: "No messages" }, 400, cors);
  const mode = ["fast", "deep", "code", "vision", "pro", "lite"].includes(body.mode) ? body.mode : "fast";
  const hasImage = messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === "image_url"));
  if (!hasImage) for (const m of messages) if (Array.isArray(m.content)) m.content = m.content.map(p => p.text || "").join("\n");
  const ask = parseInt(body.max_tokens, 10) || 0, cap = (d, top) => Math.min(top, Math.max(64, ask || d));
  const effort = body.effort === "low" ? "low" : "";
  // thinking questions use Groq first when it's on, so Cloudflare's power is left for chats and pictures
  const hard = mode === "deep" || mode === "pro" || mode === "code", max = hard ? cap(7000, 12000) : mode === "lite" ? cap(900, 1200) : cap(2400, 3200);
  let out = (hard || body.onlyBattery) && !hasImage ? await askBattery(env, hard ? "think" : "chat", messages, max, 0.4, effort) : null;
  if (!out && body.onlyBattery) return json({ code: "daily_limit", error: LIMIT_TEXT.daily_limit }, 429, cors);
  if (!out) try {
    out = hasImage || mode === "vision" ? await think(env, VISION_MODELS, messages, 2048, 0.5, false)
      : mode === "lite" ? await think(env, [BACKUP_CHAT_MODEL, GEMMA], messages, max, 0.7, false)
      : mode === "code" ? await think(env, CODE_MODELS, messages, max, 0.3, true, effort)
      : mode === "pro" ? await think(env, PRO_MODELS, messages, max, 0.5, true, effort)
      : mode === "deep" ? await think(env, [...DEEP_MODELS, BACKUP_CHAT_MODEL], messages, Math.min(max, 8000), 0.4, true, effort)
      : await think(env, [...FAST_MODELS, BACKUP_CHAT_MODEL], messages, max, 0.6, false);
  } catch (e) { // Cloudflare is empty: keep chatting on the second battery
    out = outOfPower(e) && !hasImage ? await askBattery(env, "chat", messages, max, 0.6, effort) : null;
    if (!out) throw e;
  }
  const { st, model } = out;
  return new Response(toOpenAIStream(st, max), { headers: { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "X-Phobos-Brain": model.split("/").pop(), ...(out.battery ? { "X-Phobos-Battery": out.battery } : {}) } });
}

async function handleSpeak(url, env, cors) {
  const text = (url.searchParams.get("text") || "").replace(/\s+/g, " ").trim().slice(0, 600);
  if (!text) return json({ error: "Missing text" }, 400, cors);
  { const db = await dbReady(env); if (db) { const c = Math.round(text.length * 2.73); await bump(db, today(), { power: c, "p:voice": c }).catch(() => {}); } } // this voice is very expensive, so count it
  const v = (url.searchParams.get("voice") || "thalia").toLowerCase();
  let r;
  if (url.searchParams.get("lang") === "es") {
    r = await env.AI.run(ES_VOICE_MODEL, { text, speaker: ES_VOICES.includes(v) ? v : "celeste", encoding: "mp3" }, { returnRawResponse: true });
    const b = r instanceof Response ? r.body : r;
    return new Response(b, { headers: { ...cors, "Content-Type": "audio/mpeg", "Cache-Control": "public, max-age=86400" } });
  }
  const speaker = VOICES.includes(v) ? v : "thalia";
  try {
    r = await env.AI.run(VOICE_MODEL, { text, speaker, encoding: "mp3" }, { returnRawResponse: true });
    if (r instanceof Response && !r.ok) throw new Error("aura-2 " + r.status);
  } catch (e) {
    if (/4006|neurons/i.test(String(e && e.message))) throw e;
    r = await env.AI.run(OLD_VOICE_MODEL, { text, speaker: OLD_VOICES[speaker] || "asteria", encoding: "mp3" }, { returnRawResponse: true });
  }
  const body = r instanceof Response ? r.body : r;
  return new Response(body, { headers: { ...cors, "Content-Type": "audio/mpeg", "Cache-Control": "public, max-age=86400" } });
}

// Picture editing: the app sends your photo(s) (max 512x512 each) + what to change
async function handleEdit(req, url, env, cors) {
  const len = +(req.headers.get("content-length") || 0);
  if (len > 4_000_000) return json({ error: "That picture is too big" }, 413, cors);
  const inp = await req.formData();
  const ask = String(inp.get("prompt") || "").slice(0, 1500).trim();
  if (!ask) return json({ error: "Say what to change" }, 400, cors);
  const imgs = [0, 1, 2, 3].map(i => inp.get("image" + i)).filter(f => f && typeof f !== "string" && f.size > 100);
  if (!imgs.length) return json({ error: "Add a photo to edit" }, 400, cors);
  const width = Math.min(1536, Math.max(256, parseInt(inp.get("width") || "1024", 10) || 1024)) & ~15;
  const height = Math.min(1536, Math.max(256, parseInt(inp.get("height") || "1024", 10) || 1024)) & ~15;
  const fast = inp.get("q") === "fast"; // fast edits (video scenes) use the small model and cost like a fast picture
  const gate = await picGate(req, fast ? "fast" : "edit", env); if (gate.block) return json(gate.block, 429, cors);
  const cheap = gate.kind === "edit_hd";
  const prompt = imgs.length > 1
    ? `${ask}. Use the reference images exactly as asked; keep each person's face and identity, and keep everything not mentioned the same.`
    : `Edit this image: ${ask}. Keep everything else exactly the same: the same subject, face and identity, pose, framing, background and style, unless the request changes them. Make the edit look natural and realistic.`;
  const chain = fast || gate.kind === "fast" ? [IMAGE_MODEL] : cheap ? [HD_IMAGE_MODEL, IMAGE_MODEL] : [MAX_IMAGE_MODEL, HD_IMAGE_MODEL, IMAGE_MODEL];
  let out, lastErr;
  for (const model of chain) {
    const f = new FormData();
    f.append("prompt", prompt); f.append("width", String(width)); f.append("height", String(height));
    imgs.forEach((b, i) => f.append("input_image_" + i, b, "in" + i + ".jpg"));
    if (model === MAX_IMAGE_MODEL) { f.append("steps", "30"); f.append("guidance", "4"); }
    const r = new Response(f);
    try { out = await env.AI.run(model, { multipart: { body: r.body, contentType: r.headers.get("content-type") } }); break; }
    catch (e) { lastErr = e; if (/4006|neurons/i.test(String(e && e.message))) throw e; }
  }
  if (!out) throw lastErr || new Error("edit failed");
  const bytes = await imageBytes(out);
  return new Response(bytes, { headers: { ...cors, "Content-Type": imageType(bytes), "Cache-Control": "no-store" } });
}

// Speech to text: the app records your voice and sends it here
async function handleListen(req, url, env, cors) {
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length < 800) return json({ text: "" }, 200, cors);
  if (bytes.length > 6_000_000) return json({ error: "That recording is too long" }, 413, cors);
  const lang = (url.searchParams.get("lang") || "").toLowerCase().replace(/[^a-z]/g, "").slice(0, 3);
  let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  let text = "";
  try {
    const r = await env.AI.run(LISTEN_MODEL, { audio: btoa(bin), vad_filter: true, ...(lang ? { language: lang } : {}) });
    text = r.text || (r.segments || []).map(s => s.text).join(" ");
  } catch (e) {
    if (/4006|neurons/i.test(String(e && e.message))) throw e;
    const r = await env.AI.run(BACKUP_LISTEN_MODEL, { audio: [...bytes] });
    text = r.text || "";
  }
  return json({ text: String(text).replace(/\s+/g, " ").trim() }, 200, cors);
}

// Worldwide news search (GDELT, free and open). Browsers can't call it directly, so the server does.
async function handleNews(url, env, cors) {
  const q = (url.searchParams.get("q") || "").replace(/[^\w\s'-]/g, " ").trim().slice(0, 100);
  if (!q) return json({ articles: [] }, 200, cors);
  try {
    const u = new URL(url); u.searchParams.set("type", "news");
    const r = await handleSearch(u, env, cors); const j = await r.json();
    if (j.results && j.results.length) return new Response(JSON.stringify({ articles: j.results.slice(0, 8).map(a => ({ title: a.title, url: a.url, domain: a.site, seendate: a.date, snippet: a.snippet })) }), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=600" } });
  } catch {}
  const api = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(q + " sourcelang:english")}&mode=artlist&maxrecords=6&format=json&sort=hybridrel&timespan=14d`;
  try {
    const r = await fetch(api, { cf: { cacheTtl: 600 }, signal: AbortSignal.timeout(5000) });
    const j = await r.json();
    const articles = (j.articles || []).map(a => ({ title: a.title, url: a.url, domain: a.domain, seendate: a.seendate }));
    return new Response(JSON.stringify({ articles }), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=600" } });
  } catch { return json({ articles: [] }, 200, cors); }
}

// Real web search (Bing): /search?q=...&type=web|news -> {results:[{title,url,snippet,site,date}]}
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const unent = s => String(s || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
function realLink(u) {
  try {
    const x = new URL(unent(u));
    if (/bing\.com$/.test(x.hostname) && x.pathname.startsWith("/ck/")) { const p = x.searchParams.get("u") || ""; if (p.startsWith("a1")) return atob(p.slice(2).replace(/-/g, "+").replace(/_/g, "/")); }
    if (/bing\.com$/.test(x.hostname) && x.searchParams.get("url")) return x.searchParams.get("url");
    return x.toString();
  } catch { return ""; }
}
function parseRss(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => {
    const g = t => (m[1].match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)<\\/${t}>`)) || [])[1] || "";
    const url = realLink(g("link"));
    return { title: unent(g("title")), url, snippet: unent(g("description")).slice(0, 400), date: unent(g("pubDate")), site: unent(g("News:Source")) || (url ? new URL(url).hostname.replace(/^www\./, "") : "") };
  }).filter(r => r.title && /^https?:/.test(r.url));
}
function parseBingHtml(html) {
  return [...html.matchAll(/<li class="b_algo"[\s\S]*?<\/li>/g)].map(m => {
    const a = m[0].match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    const p = m[0].match(/<p[^>]*>([\s\S]*?)<\/p>/) || m[0].match(/class="b_lineclamp\d*"[^>]*>([\s\S]*?)<\/(?:p|div)>/);
    const url = a ? realLink(a[1]) : "";
    return { title: unent(a && a[2]), url, snippet: unent(p && p[1]).replace(/^[A-Z][a-z]{2} \d{1,2}, \d{4} · /, "").slice(0, 400), site: url ? new URL(url).hostname.replace(/^www\./, "") : "" };
  }).filter(r => r.title && /^https?:/.test(r.url));
}
// words that matter in a question ("who won the 2026 World Cup" -> winner 2026 World Cup), because search feeds do badly with full sentences
const STOP = new Set("the a an and or of to in on at for is are was were be been do does did how what when where which who whom whose why with from by it its this that these those about into than then there their they you your my me i can could would should will just tell find".split(" "));
const keywordsOf = q => q.replace(/\bwon\b/gi, "winner").replace(/[^\p{L}\p{N}\s'.+#-]/gu, " ").split(/\s+/).filter(x => x && !STOP.has(x.toLowerCase())).join(" ").trim() || q;
// how much of the question a result is really about (0 to 1)
function relevance(r, words) {
  if (!words.length) return 1;
  const t = (r.title + " " + r.snippet + " " + r.url).toLowerCase();
  const has = x => new RegExp("(^|[^\\p{L}\\p{N}])" + x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(s|es)?($|[^\\p{L}\\p{N}])", "iu").test(t) || (x.length > 4 && r.url.toLowerCase().includes(x));
  return words.filter(x => has(x === "winner" ? "w" + (t.includes("winner") ? "inner" : t.includes("won") ? "on" : "in") : x)).length / words.length;
}
const ADULT = /porn|xxx|xvideos|xnxx|xhamster|hentai|onlyfans|redtube|chaturbate|brazzers|rule34|nsfw|escort|casino|betting/i;
// ideas while someone types in the Orthosie Browser. Only the typed words are passed on, nothing about the person
async function handleSuggest(url, cors) {
  const q = (url.searchParams.get("q") || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (q.length < 2 || NOT_FOR_KIDS.test(q)) return json({ list: [] }, 200, cors);
  const get = u => fetch(u, { headers: { "User-Agent": UA }, cf: { cacheTtl: 86400, cacheEverything: true }, signal: AbortSignal.timeout(2500) }).then(r => r.ok ? r.json() : null).catch(() => null);
  let j = await get("https://duckduckgo.com/ac/?type=list&kl=us-en&q=" + encodeURIComponent(q)), list = Array.isArray(j?.[1]) ? j[1] : [];
  if (!list.length) { j = await get("https://api.bing.com/osjson.aspx?query=" + encodeURIComponent(q)); list = Array.isArray(j?.[1]) ? j[1] : []; }
  list = list.map(x => String(x).toLowerCase().trim()).filter(x => x && x.length < 90 && !NOT_FOR_KIDS.test(x) && !ADULT.test(x)).slice(0, 8);
  return new Response(JSON.stringify({ list }), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=86400" } });
}
// a real search company made for AIs (1,000 free searches a month). Off until a parent adds TAVILY_KEY in Cloudflare
async function tavily(env, q, news) {
  if (!env.TAVILY_KEY || !q || NOT_FOR_KIDS.test(q) || (resting.get("tavily") || 0) > Date.now()) return [];
  try {
    const r = await fetch("https://api.tavily.com/search", { method: "POST", signal: AbortSignal.timeout(6000), headers: { Authorization: "Bearer " + env.TAVILY_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ query: q, max_results: 10, search_depth: "basic", topic: news ? "news" : "general" }) });
    if (!r.ok) { resting.set("tavily", Date.now() + (r.status === 429 ? 6e4 : 36e5)); return []; }
    return ((await r.json()).results || []).filter(x => /^https?:/.test(x.url || "") && !ADULT.test(x.url)).map(x => ({ title: String(x.title || "").slice(0, 200), url: x.url, snippet: String(x.content || "").replace(/\s+/g, " ").slice(0, 400), date: x.published_date || "", site: new URL(x.url).hostname.replace(/^www\./, ""), news: !!news, score: 1 }));
  } catch { return []; }
}
async function handleSearch(url, env, cors) {
  let q = keywordsOf((url.searchParams.get("q") || "").trim().slice(0, 200));
  { const m = q.match(/^(?:best|top(?: rated)?|good|cheapest) (.+ .+)$/i); if (m) { const [, thing, rest] = m[1].match(/^(.+?)((?: (?:under|for|with|below|over|from|\d).*)?)$/i), w = thing.split(" "); q = [w.pop(), ...w].join(" ") + rest + " best"; } } // the first word counts most: "best gaming laptop" finds the Best Buy store, "laptop gaming best" finds reviews
  const news = url.searchParams.get("type") === "news";
  if (!q) return json({ results: [] }, 200, cors);
  const newsy = news || /\b(news|latest|today|yesterday|this week|this weekend|score|won|winner|happened|happening|going on|breaking|events?)\b/i.test(url.searchParams.get("q") || "");
  // "whats happening in lincoln nebraska this week" is really about "lincoln nebraska"
  const core = newsy ? q.replace(/\b(news|latest|today|yesterday|this|week|weekend|month|whats|happened|happening|going|on|breaking|recent|now|currently|town|city)\b/gi, " ").replace(/\s+/g, " ").trim() || q : q;
  const get = (u, ms = 7000) => fetch(u, { headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" }, cf: { cacheTtl: news ? 600 : 3600 }, signal: AbortSignal.timeout(ms) }).then(r => r.ok ? r.text() : "").catch(() => "");
  // good results are kept for a while, so the same search is instant and the search engines aren't asked twice
  const sdb = await dbReady(env).catch(() => null), sk = "s:" + (news ? "n:" : "") + q.toLowerCase().slice(0, 150), keep = newsy ? 15 * 60e3 : 12 * 36e5;
  if (sdb) try { const old = await sdb.prepare("SELECT v, t FROM kv WHERE k = ?").bind(sk).first(); if (old && Date.now() - old.t < keep) return new Response(old.v, { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=600" } }); } catch { await sdb.prepare("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, t INTEGER NOT NULL)").run().catch(() => {}); }
  const e = encodeURIComponent(q), words = core.toLowerCase().split(/\s+/).filter(x => x.length > 1);
  // the web and the news are searched at the same time, then sorted by how well they match the question
  const real = await tavily(env, (url.searchParams.get("q") || "").trim().slice(0, 200), news || /\b(news|headlines|breaking)\b/i.test(url.searchParams.get("q") || ""));
  if (real.length >= 3) { const out = JSON.stringify({ results: real }); if (sdb) await sdb.prepare("INSERT OR REPLACE INTO kv (k, v, t) VALUES (?, ?, ?)").bind(sk, out, Date.now()).run().catch(() => {}); return new Response(out, { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=600" } }); }
  const jobs = [get(`https://www.bing.com/news/search?q=${encodeURIComponent(core)}&format=rss&setlang=en&adlt=strict`)];
  if (!news) jobs.push(get(`https://www.bing.com/search?q=${e}&format=rss&setlang=en&count=10&adlt=strict`));
  const gnews = newsy ? get(`https://news.google.com/rss/search?q=${encodeURIComponent(core + " when:14d")}&hl=en-US&gl=US&ceid=US:en`, 5000) : null;
  const lists = await Promise.all(jobs);
  let results = lists.flatMap((x, i) => parseRss(x).map(r => ({ ...r, news: i === 0 })));
  if (gnews) results = results.concat(parseRss(await gnews).slice(0, 12).map(r => ({ ...r, news: true })));
  const good = l => l.filter(r => relevance(r, words) >= 0.5);
  if (!gnews && good(results).length < 3) results = results.concat(parseRss(await get(`https://news.google.com/rss/search?q=${e}&hl=en-US&gl=US&ceid=US:en`)).map(r => ({ ...r, news: true })));
  const asked = (url.searchParams.get("q") || "").trim().slice(0, 200);
  // nothing good? Ask again with the person's own words, a moment later
  if (!news && good(results).length < 3) { await new Promise(r => setTimeout(r, 350)); results = results.concat(parseRss(await get(`https://www.bing.com/search?q=${encodeURIComponent(asked.toLowerCase() === q.toLowerCase() ? words.slice(0, 5).join(" ") : asked)}&format=rss&setlang=en&count=10&adlt=strict`, 4000)).map(r => ({ ...r, news: false }))); }
  if (!news && good(results).length < 3) results = results.concat(parseBingHtml(await get(`https://www.bing.com/search?q=${e}&setlang=en&count=10&adlt=strict`)));
  results = results.filter(r => !ADULT.test(r.url)).map(r => ({ ...r, score: Math.round(relevance(r, words) * 100) / 100 })).filter(r => r.score >= 0.4 && !/\/(store-?(directory|locator)|stores?\/[a-z]{2}\/)|^https?:\/\/(stores?|locations?)\./i.test(words.some(w => /^(store|stores|near|location|hours|in)$/.test(w)) ? "" : r.url)).sort((x, y) => (newsy ? 0 : (x.news ? 1 : 0) - (y.news ? 1 : 0)) || y.score - x.score);
  const seen = new Set();
  results = results.filter(r => { const k = r.url.replace(/[#?].*$/, ""); if (seen.has(k)) return false; seen.add(k); return true; });
  if (!newsy) { let n = 0; const web = results.filter(r => !r.news).length; results = results.filter(r => !r.news || ++n <= Math.max(3, 8 - web)); }
  if (newsy) { const age = r => { const d = Date.parse(r.date || ""); return isNaN(d) ? 30 : (Date.now() - d) / 864e5; }; const fresh = results.filter(r => age(r) <= 60); if (fresh.length >= 3) results = fresh; results.sort((x, y) => (y.score - Math.min(age(y), 30) / 30) - (x.score - Math.min(age(x), 30) / 30)); }
  results = results.slice(0, 10);
  const fine = results.filter(r => r.score >= 0.5).length >= 3; // thin results are never kept
  if (fine && sdb) await sdb.batch([sdb.prepare("INSERT OR REPLACE INTO kv (k, v, t) VALUES (?, ?, ?)").bind(sk, JSON.stringify({ results }), Date.now()), ...(Math.random() < 0.03 ? [sdb.prepare("DELETE FROM kv WHERE k LIKE 's:%' AND t < ?").bind(Date.now() - 864e5)] : [])]).catch(() => {});
  return new Response(JSON.stringify({ results }), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": fine ? `public, max-age=${news ? 600 : 3600}` : "no-store" } });
}

// YouTube: /yt?v=VIDEO_ID -> {title, channel, captions, text} (the video's subtitles, or its description if it has none)
async function handleYouTube(url, env, cors) {
  const id = (url.searchParams.get("v") || "").match(/^[\w-]{11}$/)?.[0];
  if (!id) return json({ error: "That isn't a YouTube video link" }, 400, cors);
  const H = { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9", "Cookie": "CONSENT=YES+1; SOCS=CAI" };
  let title = "", channel = "", desc = "", text = "", lang = "";
  try {
    const html = await fetch(`https://www.youtube.com/watch?v=${id}&hl=en`, { headers: H, signal: AbortSignal.timeout(9000) }).then(r => r.text());
    const pr = html.match(/ytInitialPlayerResponse\s*=\s*(\{[\s\S]+?\});\s*(?:var\s|<\/script>)/);
    const p = pr ? JSON.parse(pr[1]) : {};
    title = p.videoDetails?.title || ""; channel = p.videoDetails?.author || ""; desc = p.videoDetails?.shortDescription || "";
    const tracks = p.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const t = tracks.find(t => /^en/.test(t.languageCode) && t.kind !== "asr") || tracks.find(t => /^en/.test(t.languageCode)) || tracks[0];
    if (t?.baseUrl) {
      lang = t.languageCode || "";
      const cap = await fetch(t.baseUrl + "&fmt=json3", { headers: H, signal: AbortSignal.timeout(8000) }).then(r => r.ok ? r.json() : null).catch(() => null);
      if (cap?.events) text = cap.events.map(e => (e.segs || []).map(s => s.utf8 || "").join("")).join(" ").replace(/\s+/g, " ").trim();
      if (!text) { const xml = await fetch(t.baseUrl, { headers: H, signal: AbortSignal.timeout(8000) }).then(r => r.text()).catch(() => ""); text = unent([...xml.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)].map(m => m[1]).join(" ")); }
    }
  } catch {}
  if (!title) {
    const o = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${id}&format=json`).then(r => r.ok ? r.json() : null).catch(() => null);
    if (o) { title = o.title || ""; channel = o.author_name || ""; }
  }
  if (!title && !text) return json({ error: "Couldn't open that video" }, 502, cors);
  return json({ id, url: `https://www.youtube.com/watch?v=${id}`, title, channel, captions: !!text, lang, text: (text || desc).slice(0, 40000) }, 200, cors);
}

// Reads a public web page: title, main text and (with &links=1) its links. Used by Phobos and by the Orthosie browser.
const TAG = /<\/?[a-z!](?:"[^"]*"|'[^']*'|[^'">])*>/gi;
const unesc = s => s.replace(/&nbsp;|&#160;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&[rl]squo;/g, "'").replace(/&[rl]dquo;/g, '"').replace(/&[mn]dash;/g, "-").replace(/&#x([0-9a-f]{1,6});/gi, (m, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch { return " "; } }).replace(/&#(\d{1,7});/g, (m, n) => { try { return String.fromCodePoint(+n); } catch { return " "; } }).replace(/&amp;/g, "&");
const isPrivate = h => /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(h) || /\.(internal|local|localhost)$/i.test(h) || !h.includes(".");
async function handleRead(url, env, cors) {
  let target;
  try { target = new URL(url.searchParams.get("url") || ""); } catch { return json({ error: "Bad link" }, 400, cors); }
  if (!/^https?:$/.test(target.protocol) || isPrivate(target.hostname)) return json({ error: "That link can't be opened" }, 400, cors);
  if (ADULT.test(target.hostname)) return json({ error: "That site isn't allowed on Orthosie" }, 403, cors);
  try {
    const r = await fetch(target.toString(), { headers: { "User-Agent": "Mozilla/5.0 (compatible; OrthosieAI/1.0; +https://orthosie.pages.dev/)", "Accept": "text/html,text/plain" }, redirect: "follow", cf: { cacheTtl: 900 }, signal: AbortSignal.timeout(9000) });
    const at = new URL(r.url || target.toString());
    if (isPrivate(at.hostname) || ADULT.test(at.hostname)) return json({ error: "That link can't be opened" }, 400, cors);
    if (!r.ok) return json({ error: `This site said no (${r.status})` }, 502, cors);
    const type = r.headers.get("content-type") || "";
    if (!/text\/(html|plain)|xhtml/.test(type)) return json({ error: "That link isn't a web page" }, 415, cors);
    const html = (await r.text()).slice(0, url.searchParams.get("page") === "1" ? 1500000 : 600000);
    if (url.searchParams.get("src") === "1") return json({ url: at.toString(), src: html.slice(0, 400000) }, 200, cors);
    const title = unesc((html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || at.hostname).replace(/\s+/g, " ").trim().slice(0, 200);
    let body = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(head|script|style|noscript|svg|nav|footer|form|template|iframe)\b[\s\S]*?<\/\1>/gi, " ");
    const main = body.match(/<(article|main)\b[\s\S]*<\/\1>/i);
    if (main && main[0].length > 1500) body = main[0];
    const links = [];
    if (url.searchParams.get("links") === "1") {
      const seen = new Set();
      for (const m of body.matchAll(/<a\b[^>]*?href=["']([^"'#][^"']*)["'][^>]*>([\s\S]{1,300}?)<\/a>/gi)) {
        const text = unesc(m[2].replace(TAG, " ")).replace(/\s+/g, " ").trim();
        if (text.length < 4 || text.length > 110) continue;
        try { const u = new URL(unesc(m[1]), at); u.hash = ""; const k = u.toString(); if (/^https?:$/.test(u.protocol) && !seen.has(k)) { seen.add(k); links.push({ t: text, u: k }); } } catch {}
        if (links.length >= 40) break;
      }
    }
    const text = unesc(body.replace(/<h[1-4]\b[^>]*>/gi, "\n## ").replace(/<li\b[^>]*>/gi, "\n- ").replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section|table)>/gi, "\n").replace(TAG, " "))
      .replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n(?:##|-)\s*(?=\n)/g, "").replace(/\n{2,}/g, "\n").trim().slice(0, 20000);
    // the page itself, without any of its code, to show it the way it really looks
    let page = "";
    if (url.searchParams.get("page") === "1") page = html
      .replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|template|object|embed|iframe|frame|frameset|portal)\b[\s\S]*?<\/\1\s*>/gi, "").replace(/<(script|object|embed|iframe|frame|base|portal)\b[^>]*>/gi, "")
      .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "").replace(/<\/?noscript[^>]*>/gi, "").replace(/<input\b[^>]*type\s*=\s*["']?password[^>]*>/gi, "").replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "").replace(/<link\b[^>]*rel=["']?(preload|modulepreload|prefetch|manifest)[^>]*>/gi, "");
    return new Response(JSON.stringify({ url: at.toString(), title, text, ...(page ? { page } : {}), ...(links.length ? { links } : {}) }), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=900" } });
  } catch { return json({ error: "Couldn't open that page" }, 502, cors); }
}

export default {
  async fetch(req, env, ctx) {
    const cors = corsHeaders(req);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    const url = new URL(req.url);
    try {
      if (/^\/(chat|image|edit|listen|stat|speak|search|read|news|docs|yt|now|videos)$/.test(url.pathname) && !fromUs(req)) return json({ error: "Please use the Orthosie website" }, 403, cors);
      if (url.pathname === "/image" && req.method === "GET") return await handleImage(url, env, cors, req);
      if (url.pathname === "/chat" && req.method === "POST") return await handleChat(req, env, cors, ctx);
      if (url.pathname === "/speak" && req.method === "GET") return await handleSpeak(url, env, cors);
      if (url.pathname.startsWith("/auth/") || url.pathname.startsWith("/admin/") || url.pathname === "/sync") return await handleAccount(req, url, env, cors);
      if (url.pathname === "/yt" && req.method === "GET") return await handleYouTube(url, env, cors);
      if (url.pathname === "/search" && req.method === "GET") return await handleSearch(url, env, cors);
      if (url.pathname === "/edit" && req.method === "POST") return await handleEdit(req, url, env, cors);
      if (url.pathname === "/listen" && req.method === "POST") return await handleListen(req, url, env, cors);
      if (url.pathname === "/stat" && req.method === "POST") return await handleStat(req, env, cors);
      if (url.pathname === "/videos" && req.method === "GET") return await handleVideos(url, cors);
      if (url.pathname === "/now" && req.method === "GET") return await handleNow(env, cors);
      if (url.pathname === "/docs" && req.method === "GET") return await handleDocs(url, env, cors);
      if (url.pathname === "/news" && req.method === "GET") return await handleNews(url, env, cors);
      if (url.pathname === "/suggest" && req.method === "GET") return await handleSuggest(url, cors);
      if (url.pathname === "/read" && req.method === "GET") return await handleRead(url, env, cors);
      if (url.pathname === "/") return json({ ok: true, name: "Orthosie AI server" }, 200, cors);
      return json({ error: "Not found" }, 404, cors);
    } catch (e) {
      const f = friendlyError(e);
      return json({ code: f.code, error: f.error, detail: f.detail }, f.status, cors);
    }
  },
};
