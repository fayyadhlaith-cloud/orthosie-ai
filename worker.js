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
const CHAT_MODEL = "@cf/qwen/qwen3-30b-a3b-fp8";          // smart and cheap
const BACKUP_CHAT_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";
const CODE_MODEL = "@cf/qwen/qwen2.5-coder-32b-instruct";        // made for programming
const VISION_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";   // can look at pictures
const ART_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast"; // quick picture-prompt writer
const VOICE_MODEL = "@cf/deepgram/aura-2-en";  // newer, much more natural voices
const OLD_VOICE_MODEL = "@cf/deepgram/aura-1";
const ES_VOICE_MODEL = "@cf/deepgram/aura-2-es";
const ES_VOICES = ["celeste","estrella","carina","diana","selena","javier","alvaro","nestor","sirio","aquila"];
const VOICES = ["thalia","andromeda","helena","luna","cora","pandora","apollo","arcas","aries","orion","hermes","draco","asteria","athena","hera","zeus","amalthea","aurora","callista","cordelia","delia","electra","harmonia","iris","juno","minerva","ophelia","phoebe","theia","vesta","atlas","hyperion","janus","jupiter","mars","neptune","odysseus","orpheus","pluto","saturn"];
const OLD_VOICES = { female: "asteria", male: "orion", thalia: "asteria", andromeda: "stella", helena: "hera", luna: "luna", cora: "athena", pandora: "athena", apollo: "perseus", arcas: "arcas", aries: "arcas", orion: "orion", hermes: "orpheus", draco: "helios", zeus: "zeus" };
const LISTEN_MODEL = "@cf/openai/whisper-large-v3-turbo";
const BACKUP_LISTEN_MODEL = "@cf/openai/whisper";
const ALLOWED_ORIGINS = ["https://fayyadhlaith-cloud.github.io"];
const BLOCKED = /\b(nude|naked|nsfw|porn|sexy|sex|gore|gory|blood|bloody|kill|murder|corpse|weapon|gun|drugs?)\b/i;

function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "";
  const ok = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

const json = (data, status, cors) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });

function friendlyError(e) {
  const msg = String(e && e.message || e);
  if (/4006|daily free allocation|neurons/i.test(msg)) return { code: "daily_limit", status: 429, error: "Orthosie's free daily limit is used up. It resets at 6 PM Central (midnight UTC)." };
  return { code: "server", status: 502, error: "The AI service had a problem. Please try again.", detail: msg.slice(0, 300) };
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

async function handleImage(url, env, cors) {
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
    const q = url.searchParams.get("q") || (url.searchParams.get("hd") === "1" ? "hd" : "fast");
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
function toOpenAIStream(stream) {
  const enc = new TextEncoder(), dec = new TextDecoder();
  let buf = "", thinking = false;
  const visible = text => { // drops Qwen's hidden <think>...</think> notes
    let out = "";
    while (text) {
      if (thinking) { const i = text.indexOf("</think>"); if (i < 0) return out; thinking = false; text = text.slice(i + 8); }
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
          if (text) ctrl.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ delta: { content: text } }] }) + "\n\n"));
        } catch { /* ignore partial lines */ }
      }
    },
    flush(ctrl) { ctrl.enqueue(enc.encode("data: [DONE]\n\n")); },
  }));
}

async function handleChat(req, env, cors) {
  let body;
  try { body = await req.json(); } catch { return json({ error: "Bad JSON" }, 400, cors); }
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
  const mode = ["fast", "deep", "code", "vision"].includes(body.mode) ? body.mode : "fast";
  const deep = mode === "deep";
  const hasImage = messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === "image_url"));
  // pictures: the vision model; code: the coding model; everything else: Qwen3
  if (hasImage || mode === "vision" || mode === "code") {
    const model = hasImage || mode === "vision" ? VISION_MODEL : CODE_MODEL;
    const msgs = hasImage ? messages : messages.map(m => ({ ...m, content: Array.isArray(m.content) ? m.content.map(p => p.text || "").join("\n") : m.content }));
    try {
      const st = await env.AI.run(model, { messages: msgs, stream: true, max_tokens: 2048, temperature: 0.5 });
      return new Response(toOpenAIStream(st), { headers: { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
    } catch (e) {
      if (/4006|neurons/i.test(String(e && e.message)) || hasImage) throw e;
    }
  }
  for (const m of messages) if (Array.isArray(m.content)) m.content = m.content.map(p => p.text || "").join("\n");
  const maxTokens = Math.min(deep ? 4096 : 2048, Math.max(64, parseInt(body.max_tokens || (deep ? 3000 : 1400), 10)));
  // Qwen3 thinks before answering unless told /no_think (fast mode skips it for speed)
  const last = messages[messages.length - 1];
  if (!deep && last.role === "user" && typeof last.content === "string") last.content += " /no_think";
  let stream;
  try { stream = await env.AI.run(CHAT_MODEL, { messages, stream: true, max_tokens: maxTokens, temperature: deep ? 0.6 : 0.7 }); }
  catch (e) {
    if (/4006|neurons/i.test(String(e && e.message))) throw e;
    if (!deep) last.content = last.content.replace(/ \/no_think$/, "");
    stream = await env.AI.run(BACKUP_CHAT_MODEL, { messages, stream: true, max_tokens: Math.min(maxTokens, 2048), temperature: 0.7 });
  }
  return new Response(toOpenAIStream(stream), { headers: { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
}

async function handleSpeak(url, env, cors) {
  const text = (url.searchParams.get("text") || "").replace(/\s+/g, " ").trim().slice(0, 600);
  if (!text) return json({ error: "Missing text" }, 400, cors);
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
  const fast = inp.get("q") === "fast";
  const prompt = imgs.length > 1
    ? `${ask}. Use the reference images exactly as asked; keep each person's face and identity, and keep everything not mentioned the same.`
    : `Edit this image: ${ask}. Keep everything else exactly the same: the same subject, face and identity, pose, framing, background and style, unless the request changes them. Make the edit look natural and realistic.`;
  const chain = fast ? [IMAGE_MODEL] : [MAX_IMAGE_MODEL, HD_IMAGE_MODEL, IMAGE_MODEL];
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
    const r = await env.AI.run(LISTEN_MODEL, lang ? { audio: btoa(bin), language: lang } : { audio: btoa(bin) });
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
  const api = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(q + " sourcelang:english")}&mode=artlist&maxrecords=6&format=json&sort=hybridrel&timespan=14d`;
  try {
    const r = await fetch(api, { cf: { cacheTtl: 600 } });
    const j = await r.json();
    const articles = (j.articles || []).map(a => ({ title: a.title, url: a.url, domain: a.domain, seendate: a.seendate }));
    return new Response(JSON.stringify({ articles }), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=600" } });
  } catch { return json({ articles: [] }, 200, cors); }
}

// Reads a public web page and returns its title and main text (for "summarize this link")
async function handleRead(url, env, cors) {
  let target;
  try { target = new URL(url.searchParams.get("url") || ""); } catch { return json({ error: "Bad link" }, 400, cors); }
  if (!/^https?:$/.test(target.protocol) || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(target.hostname) || target.hostname.endsWith(".internal")) return json({ error: "That link can't be opened" }, 400, cors);
  try {
    const r = await fetch(target.toString(), { headers: { "User-Agent": "Mozilla/5.0 (compatible; OrthosieAI/1.0; +https://fayyadhlaith-cloud.github.io/orthosie-ai/)", "Accept": "text/html,text/plain" }, redirect: "follow", cf: { cacheTtl: 900 } });
    const type = r.headers.get("content-type") || "";
    if (!/text\/(html|plain)|xhtml/.test(type)) return json({ error: "That link isn't a web page" }, 415, cors);
    const html = (await r.text()).slice(0, 800000);
    const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || target.hostname;
    const text = html.replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, "\n").replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, 20000);
    return json({ url: target.toString(), title: title.trim().slice(0, 200), text }, 200, cors);
  } catch { return json({ error: "Couldn't open that page" }, 502, cors); }
}

export default {
  async fetch(req, env) {
    const cors = corsHeaders(req);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    const url = new URL(req.url);
    try {
      if (url.pathname === "/image" && req.method === "GET") return await handleImage(url, env, cors);
      if (url.pathname === "/chat" && req.method === "POST") return await handleChat(req, env, cors);
      if (url.pathname === "/speak" && req.method === "GET") return await handleSpeak(url, env, cors);
      if (url.pathname === "/edit" && req.method === "POST") return await handleEdit(req, url, env, cors);
      if (url.pathname === "/listen" && req.method === "POST") return await handleListen(req, url, env, cors);
      if (url.pathname === "/news" && req.method === "GET") return await handleNews(url, env, cors);
      if (url.pathname === "/read" && req.method === "GET") return await handleRead(url, env, cors);
      if (url.pathname === "/") return json({ ok: true, name: "Orthosie AI server" }, 200, cors);
      return json({ error: "Not found" }, 404, cors);
    } catch (e) {
      const f = friendlyError(e);
      return json({ code: f.code, error: f.error, detail: f.detail }, f.status, cors);
    }
  },
};
