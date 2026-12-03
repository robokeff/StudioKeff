// StudioKeff AI (Gemini): backgrounds, photo enhance, smart titles, smart photo picking, Hebrew narration.
// Paid plans (sk_plans.paid) and admins. Credits per month = sk_plans.ai_quota.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const DEFAULT_LIMIT = Number(Deno.env.get("SK_AI_MONTHLY_LIMIT") || "30");
const TEXT_LIMIT = Number(Deno.env.get("SK_AI_TEXT_LIMIT") || "150");
const IMAGE_MODEL = Deno.env.get("GEMINI_IMAGE_MODEL") || "gemini-3.1-flash-image";
const CREDIT_TYPES = ["ai_image", "ai_enhance", "ai_pick", "ai_tts"];
const VOICES = ["Zephyr", "Kore", "Sulafat", "Aoede", "Puck", "Charon", "Achird", "Orus"];
const API = "https://generativelanguage.googleapis.com/v1beta";
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

let models: { text: string; tts: string } | null = null;
async function pickModels(key: string) {
  if (models) return models;
  const envText = Deno.env.get("GEMINI_TEXT_MODEL"), envTts = Deno.env.get("GEMINI_TTS_MODEL");
  let names: string[] = [];
  try {
    const r = await fetch(`${API}/models?pageSize=1000`, { headers: { "x-goog-api-key": key } });
    if (r.ok) names = ((await r.json()).models || []).filter((m: any) => (m.supportedGenerationMethods || []).includes("generateContent")).map((m: any) => String(m.name).replace(/^models\//, ""));
  } catch (_) { /* fall back */ }
  const ver = (n: string) => { const m = n.match(/gemini-(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
  const rank = (a: string, b: string) => ver(b) - ver(a) || (a.includes("preview") ? 1 : 0) - (b.includes("preview") ? 1 : 0) || a.length - b.length;
  const text = names.filter((n) => /^gemini-[\d.]+-flash/.test(n) && !/image|tts|lite|live|audio|native|exp|embed|computer|thinking/.test(n)).sort(rank)[0];
  const tts = names.filter((n) => /^gemini-[\d.]+-flash.*tts/.test(n) && !/lite/.test(n)).sort(rank)[0]
    || names.filter((n) => /tts/.test(n)).sort(rank)[0];
  models = { text: envText || text || "gemini-2.5-flash", tts: envTts || tts || "gemini-2.5-flash-preview-tts" };
  return models;
}

async function gemini(key: string, model: string, payload: unknown, ms = 90000) {
  const r = await fetch(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(ms),
  }).catch((e) => ({ ok: false, status: 504, text: async () => String(e) }) as Response);
  if (!r.ok) {
    const t = (await r.text()).slice(0, 300);
    console.error("gemini", model, r.status, t);
    throw new Error(r.status === 429 ? "שירות ה-AI עמוס או שנגמרה המכסה ב-Google, נסו שוב מאוחר יותר"
      : r.status === 400 || r.status === 403 ? "Gemini דחה את הבקשה (מפתח, הרשאה או תוכן). נסו לנסח אחרת"
      : r.status === 404 ? "המודל לא זמין כרגע" : `הבקשה נכשלה (${r.status})`);
  }
  return await r.json();
}
const parts = (d: any) => d?.candidates?.[0]?.content?.parts || [];
const inlineOf = (d: any) => { const p = parts(d).find((p: any) => p.inlineData?.data || p.inline_data?.data); return p?.inlineData || p?.inline_data; };
const textOf = (d: any) => parts(d).map((p: any) => p.text || "").join("");
const clean = (s: unknown, n: number) => String(s || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const dataUrl = (s: unknown) => { const m = String(s || "").match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/); return m ? { mimeType: m[1], data: m[2] } : null; };
function parseJson(t: string) { try { return JSON.parse(t); } catch (_) { const m = t.match(/[\[{][\s\S]*[\]}]/); return m ? JSON.parse(m[0]) : null; } }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const body = await req.json().catch(() => ({}));
  const key = Deno.env.get("GEMINI_API_KEY");
  if (body.action === "ping") {
    const m = key ? await pickModels(key) : null;
    return json({ ok: true, gemini: !!key, image: IMAGE_MODEL, models: m, limit: DEFAULT_LIMIT });
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const auth = req.headers.get("Authorization") || "";
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: u } = await asUser.auth.getUser();
  if (!u?.user) return json({ error: "צריך להתחבר" }, 401);
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: prof } = await admin.from("sk_profiles").select("role,status,plan,plan_until").eq("id", u.user.id).single();
  if (!prof || prof.status !== "approved") return json({ error: "החשבון לא מאושר" }, 403);
  const isAdmin = prof.role === "admin";
  let limit = DEFAULT_LIMIT;
  if (!isAdmin) {
    const { data: plan } = await admin.from("sk_plans").select("paid,ai_quota").eq("id", prof.plan || "free").maybeSingle();
    const paid = plan ? !!plan.paid : prof.plan === "pro";
    if (!paid) return json({ error: "יכולות ה-AI זמינות במסלולים בתשלום" }, 403);
    if (prof.plan_until && prof.plan_until < new Date().toISOString().slice(0, 10)) return json({ error: "תוקף המנוי הסתיים" }, 403);
    if (plan && Number.isFinite(plan.ai_quota)) limit = plan.ai_quota;
  }

  const since = new Date(); since.setUTCDate(1); since.setUTCHours(0, 0, 0, 0);
  const countOf = async (types: string[]) => {
    const { count } = await admin.from("sk_events").select("id", { count: "exact", head: true })
      .eq("user_id", u.user.id).in("type", types).gte("created_at", since.toISOString());
    return count || 0;
  };
  const used = await countOf(CREDIT_TYPES);
  const lim = isAdmin ? null : limit;
  if (body.action === "quota") return json({ used, limit: lim });
  if (!key) return json({ error: "מפתח Gemini לא הוגדר בשרת" }, 503);
  const log = (type: string) => admin.from("sk_events").insert({ user_id: u.user.id, type });
  const needCredit = () => (!isAdmin && used >= limit) ? json({ error: `נגמרה מכסת ה-AI של החודש (${limit})` }, 429) : null;

  try {
    // 1. רקע לפתיח
    if (body.action === "image") {
      const nc = needCredit(); if (nc) return nc;
      const idea = clean(body.prompt, 400);
      if (idea.length < 3) return json({ error: "כתבו תיאור קצר של הרקע" }, 400);
      const aspect = ["9:16", "1:1"].includes(body.aspect) ? body.aspect : "16:9";
      const prompt = `Background image for the opening title card of a family or school video. Scene: ${idea}.\nCinematic, rich lighting, high quality, vivid colors. Keep a calm, uncluttered empty area in the center for a title. No text, no letters, no numbers, no logos, no watermark. No identifiable real people; if people appear they are small, distant or seen from behind. Child-appropriate.`;
      const d = await gemini(key, IMAGE_MODEL, { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspect } } });
      const inl = inlineOf(d); if (!inl) return json({ error: "לא התקבלה תמונה. נסו לנסח את הבקשה אחרת" }, 422);
      await log("ai_image");
      return json({ image: `data:${inl.mimeType || inl.mime_type || "image/png"};base64,${inl.data}`, used: used + 1, limit: lim });
    }

    // 2. שיפור תמונה
    if (body.action === "enhance") {
      const nc = needCredit(); if (nc) return nc;
      const img = dataUrl(body.image); if (!img) return json({ error: "התמונה לא תקינה" }, 400);
      if (img.data.length > 6_000_000) return json({ error: "התמונה גדולה מדי" }, 413);
      const mode = String(body.mode || "auto");
      const how: Record<string, string> = {
        auto: "Improve sharpness, exposure, white balance, contrast and color so it looks like a professional photo.",
        light: "The photo is too dark: brighten it naturally, recover shadow detail, reduce noise.",
        old: "This is an old or damaged photo: remove scratches, dust and fading, restore natural colors and sharpness.",
        sharp: "The photo is blurry or soft: make it sharp and clear, recover fine detail, reduce noise.",
      };
      const prompt = `Edit this photo. ${how[mode] || how.auto} Keep exactly the same people, faces, expressions, poses, composition, framing and background. Do not add, remove or change any object or person. Do not add text or watermark. Output only the edited photo at the same aspect ratio.`;
      const d = await gemini(key, IMAGE_MODEL, { contents: [{ parts: [{ inlineData: img }, { text: prompt }] }], generationConfig: { responseModalities: ["IMAGE"] } });
      const inl = inlineOf(d); if (!inl) return json({ error: "לא התקבלה תמונה משופרת. נסו מצב אחר" }, 422);
      await log("ai_enhance");
      return json({ image: `data:${inl.mimeType || inl.mime_type || "image/png"};base64,${inl.data}`, used: used + 1, limit: lim });
    }

    // 3. כותרות, ברכות וכתוביות
    if (body.action === "text") {
      if (!isAdmin && await countOf(["ai_text"]) >= TEXT_LIMIT) return json({ error: `נגמרה מכסת ההצעות לחודש (${TEXT_LIMIT})` }, 429);
      const ev = clean(body.event, 60), det = clean(body.details, 400), tone = clean(body.tone, 30) || "חם ומרגש";
      const kind = body.kind === "narration" ? "narration" : "titles";
      const { text: tm } = await pickModels(key);
      const ask = kind === "narration"
        ? `כתוב טקסט קריינות קצר בעברית תקנית וטבעית לסרטון ${ev || "משפחתי"}. פרטים: ${det || "אין"}. טון: ${tone}. 3 עד 5 משפטים קצרים, כ-${Math.max(10, Math.min(90, Number(body.seconds) || 25))} שניות הקראה. בלי אימוג'י, בלי סוגריים, בלי הוראות במה. החזר JSON: {"options":["נוסח 1","נוסח 2"]}`
        : `אתה קופירייטר ישראלי לסרטוני משפחה ובית ספר. אירוע: ${ev || "סרטון משפחתי"}. פרטים: ${det || "אין"}. טון: ${tone}.
הצע 3 חבילות כותרות בעברית תקנית, קצרות ומקוריות, בלי אימוג'י. כל חבילה: title (2–4 מילים, הכותרת הגדולה), sub (עד 5 מילים, שורה קטנה מעל), family (שם המשפחה/הכיתה/הקבוצה אם ידוע מהפרטים, אחרת ריק), open (משפט פתיחה של עד 12 מילים), close (משפט סיום/תודה של עד 12 מילים).
החזר JSON בלבד: {"sets":[{"title":"","sub":"","family":"","open":"","close":""}]}`;
      const d = await gemini(key, tm, { contents: [{ parts: [{ text: ask }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.9 } }, 45000);
      const out = parseJson(textOf(d));
      if (!out) return json({ error: "לא התקבלו הצעות, נסו שוב" }, 422);
      await log("ai_text");
      return json(out);
    }

    // 4. בחירת רגעים חכמה
    if (body.action === "pick") {
      const nc = needCredit(); if (nc) return nc;
      const list = Array.isArray(body.images) ? body.images.slice(0, 80) : [];
      const imgs = list.map((x: any) => ({ id: String(x.id).slice(0, 20), img: dataUrl(x.data) })).filter((x: any) => x.img && x.img.data.length < 400_000);
      if (imgs.length < 4) return json({ error: "צריך לפחות 4 תמונות" }, 400);
      const want = Math.max(3, Math.min(imgs.length, Number(body.want) || Math.ceil(imgs.length * 0.6)));
      const { text: tm } = await pickModels(key);
      const p: any[] = [{ text: `You are a professional video editor choosing photos for a family/school memory video set to music. Below are ${imgs.length} photos, each preceded by its id.\nFor every photo give a quality score 0-100 (sharpness, exposure, open eyes, smiles, emotion, composition, story value). Mark near-duplicates: for a group of similar shots keep only the best and set "dup":true on the rest. Mark up to ${Math.max(2, Math.round(want / 6))} strongest emotional photos as "hero":true (they will land on the song's peaks). Choose the best ${want} non-duplicate photos as "keep":true. Order: put keep photos in a pleasing story order (chronological feel: arrival, activities, group, ending) in "order" (1..${want}).\nReturn JSON only: {"items":[{"id":"","score":0,"keep":true,"dup":false,"hero":false,"order":1,"why":"עד 6 מילים בעברית"}]}` }];
      for (const x of imgs) { p.push({ text: `id: ${x.id}` }); p.push({ inlineData: x.img }); }
      const d = await gemini(key, tm, { contents: [{ parts: p }], generationConfig: { responseMimeType: "application/json", temperature: 0.2 } }, 120000);
      const out = parseJson(textOf(d));
      if (!out?.items) return json({ error: "הניתוח לא הצליח, נסו עם פחות תמונות" }, 422);
      await log("ai_pick");
      return json({ items: out.items, used: used + 1, limit: lim });
    }

    // 5. קריינות בעברית
    if (body.action === "tts") {
      const nc = needCredit(); if (nc) return nc;
      const text = clean(body.text, 1500);
      if (text.length < 2) return json({ error: "כתבו טקסט להקראה" }, 400);
      const voice = VOICES.includes(body.voice) ? body.voice : "Zephyr";
      const styles: Record<string, string> = {
        warm: "Read aloud in Hebrew, in a warm, gentle and touching voice, at a calm pace",
        happy: "Read aloud in Hebrew, in a happy, energetic and smiling voice",
        festive: "Read aloud in Hebrew, like a festive ceremony host, clear and moving",
        calm: "Read aloud in Hebrew, slowly and calmly, like a documentary narrator",
        kids: "Read aloud in Hebrew, in a playful, lively voice suitable for children",
      };
      const style = styles[body.style] || styles.warm;
      const { tts } = await pickModels(key);
      const d = await gemini(key, tts, {
        contents: [{ parts: [{ text: `${style}, with correct Hebrew pronunciation:\n${text}` }] }],
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
      }, 120000);
      const inl = inlineOf(d); if (!inl) return json({ error: "לא התקבל קול, נסו שוב" }, 422);
      await log("ai_tts");
      return json({ audio: inl.data, mime: inl.mimeType || inl.mime_type || "audio/L16;rate=24000", used: used + 1, limit: lim });
    }
  } catch (e) {
    return json({ error: (e as Error).message || "שגיאה" }, 502);
  }
  return json({ error: "unknown action" }, 400);
});
