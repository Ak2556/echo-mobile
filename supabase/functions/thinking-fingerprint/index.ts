// thinking-fingerprint — synthesise a short portrait of how a user thinks from
// their published echoes (text + 768-d embeddings).
//
// Two signals are combined:
//   1. An embedding-derived "range" metric: how spread-out a user's echoes are
//      in semantic space (focused thinker ↔ wide-ranging thinker).
//   2. An LLM synthesis: archetype, themes, reasoning style, and a signature
//      question, derived from a digest of the user's echo content.
//
// The synthesis is expensive, so results are cached in thinking_fingerprints
// and only regenerated when the user's echo_count changes or the row goes stale
// (>14 days). Pass { force: true } to bypass the cache.
//
// Model calls go through _shared/aiChat: Gemini direct (GEMINI_API_KEY), then
// OpenRouter (OPENROUTER_API_KEY), the same path as chat and moderation.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { chatCompletion, chatModel, hasChatProvider } from "../_shared/aiChat.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

const SYNTH_MODEL = Deno.env.get("FINGERPRINT_MODEL") || chatModel();
const SYNTH_TIMEOUT_MS = 15000;
const MIN_ECHOES = 3;
const MAX_ECHOES = 24;
const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface EchoRow {
  id: string;
  title: string | null;
  prompt: string;
  response: string;
  embedding: string | number[] | null;
}

interface Fingerprint {
  archetype: string;
  summary: string;
  themes: string[];
  reasoning_style: string;
  signature_question: string;
  range: number; // 0..100 embedding spread; low = focused, high = wide-ranging
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });

/** pgvector columns come back as the string "[v1,v2,…]" via PostgREST. */
function parseVector(v: string | number[] | null): number[] | null {
  if (Array.isArray(v)) return v;
  if (typeof v !== "string") return null;
  try {
    const arr = JSON.parse(v);
    return Array.isArray(arr) ? arr : null;
  } catch {
    return null;
  }
}

function l2normalize(v: number[]): number[] {
  let sum = 0;
  for (const x of v) sum += x * x;
  const norm = Math.sqrt(sum) || 1;
  return v.map((x) => x / norm);
}

/**
 * "Range" = mean cosine distance of each echo from the user's centroid. A
 * tightly clustered author (always circling the same ideas) scores low; an
 * author whose echoes roam across topics scores high. Scaled to a 0–100 readout.
 */
function computeRange(vectors: number[][]): number {
  if (vectors.length < 2) return 0;
  const dim = vectors[0].length;
  const normed = vectors.map(l2normalize);
  const centroid = new Array(dim).fill(0);
  for (const v of normed) for (let i = 0; i < dim; i++) centroid[i] += v[i];
  for (let i = 0; i < dim; i++) centroid[i] /= normed.length;
  const cNorm = l2normalize(centroid);
  let total = 0;
  for (const v of normed) {
    let dot = 0;
    for (let i = 0; i < dim; i++) dot += v[i] * cNorm[i];
    total += 1 - dot; // cosine distance
  }
  const mean = total / normed.length;
  return Math.max(0, Math.min(100, Math.round(mean * 150)));
}

function buildDigest(rows: EchoRow[]): string {
  const lines: string[] = [];
  for (const r of rows) {
    const head = (r.title || r.prompt || "").replace(/\s+/g, " ").trim().slice(0, 120);
    const body = (r.response || "").replace(/\s+/g, " ").trim().slice(0, 240);
    if (head || body) lines.push(`- ${head}${body ? `: ${body}` : ""}`);
  }
  return lines.join("\n").slice(0, 4000);
}

const SYSTEM_PROMPT =
  "You are an insightful analyst. Given a list of a person's published " +
  "AI-conversation excerpts ('echoes'), infer how this person thinks. Be " +
  "specific and honest, not flattering filler. Respond with ONLY a compact JSON " +
  "object of the form " +
  '{"archetype": string, "summary": string, "themes": string[], "reasoning_style": string, "signature_question": string}. ' +
  "archetype: a 2-4 word label for their intellectual style (e.g. 'Systems-minded skeptic'). " +
  "summary: 2-3 sentences describing how they think and what they're drawn to. " +
  "themes: 3-6 short topic tags (1-2 words each). " +
  "reasoning_style: one sentence on HOW they reason (e.g. 'tests ideas against edge cases'). " +
  "signature_question: one question this person seems to keep returning to. " +
  "Output no prose outside the JSON.";

function coerceFingerprint(content: string, range: number): Fingerprint | null {
  if (!content) return null;
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return null;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(content.slice(start, end + 1));
  } catch {
    return null;
  }
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const themes = Array.isArray(obj.themes)
    ? obj.themes.filter((t): t is string => typeof t === "string").map((t) => t.trim().slice(0, 28)).filter(Boolean).slice(0, 6)
    : [];
  const archetype = str(obj.archetype, 48);
  const summary = str(obj.summary, 600);
  if (!archetype && !summary) return null;
  return {
    archetype: archetype || "Original thinker",
    summary,
    themes,
    reasoning_style: str(obj.reasoning_style, 200),
    signature_question: str(obj.signature_question, 200),
    range,
  };
}

async function synthesize(digest: string, range: number): Promise<Fingerprint | null> {
  if (!hasChatProvider()) return null;
  // Gemini direct first, OpenRouter as the fallback, retired models handled:
  // see _shared/aiChat. The JSON needs about 400 tokens; the rest is room for
  // newer models that reason before they answer, which at 400 could leave none.
  try {
    const { content } = await chatCompletion({
      model: SYNTH_MODEL,
      title: "EchoX Thinking Fingerprint",
      temperature: 0.4,
      max_tokens: 1024,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: `Here are the person's echoes:\n\n${digest}` },
      ],
      timeoutMs: SYNTH_TIMEOUT_MS,
    });
    return coerceFingerprint(content, range);
  } catch (e) {
    console.error("[thinking-fingerprint] synthesis failed:", e instanceof Error ? e.message : String(e));
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: CORS_HEADERS });

  let userId = "";
  let force = false;
  try {
    const body = await req.json();
    userId = String(body?.user_id ?? "");
    force = body?.force === true;
    if (!userId) throw new Error("user_id required");
  } catch (err) {
    return json({ error: (err as Error).message }, 400);
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  // Require a valid user session. Cross-user reads are allowed (fingerprints
  // are derived from public echoes), but unauthenticated callers are rejected
  // to prevent profile enumeration and unwanted LLM synthesis costs.
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "authorization required" }, 401);
  const { data: authData, error: authErr } = await supabase.auth.getUser(token);
  if (authErr || !authData.user) return json({ error: "invalid authorization" }, 401);

  // Whose echoes may this caller read? Not everyone's: a private account's echoes
  // are visible only to the people it approved. `supabase` above is the service
  // role and ignores row-level security, so reading public_echoes through it
  // handed any signed-in user a summary of a private account's posts (and sent
  // those posts to the model). Every read of someone's echoes therefore goes
  // through `asCaller`, the caller's own token, so the policy that guards the
  // feed guards this too. The cached fingerprint is only served after that read
  // shows the caller may see the echoes it was built from.
  const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  // Minors, and accounts whose age is unknown, are not profiled (can_be_profiled
  // fails closed). Answered exactly like "not enough echoes yet", so the reply
  // says nothing about why.
  const { data: profilable, error: profilableErr } = await supabase.rpc("can_be_profiled", { p_uid: userId });
  if (profilableErr) return json({ error: "could not check eligibility" }, 500);
  if (profilable !== true) return json({ ready: false, echo_count: 0 });

  // How many moderated echoes does this user have that the caller may see? (cache key)
  const { count: echoCount } = await asCaller
    .from("public_echoes")
    .select("id", { count: "exact", head: true })
    .eq("author_id", userId)
    .eq("check_content", true);
  const total = echoCount ?? 0;

  if (total < MIN_ECHOES) {
    return json({ ready: false, echo_count: total });
  }

  // Serve from cache when fresh and the echo count is unchanged.
  if (!force) {
    const { data: cached } = await supabase
      .from("thinking_fingerprints")
      .select("data, echo_count, generated_at")
      .eq("user_id", userId)
      .maybeSingle();
    if (cached) {
      const fresh = Date.now() - new Date((cached as { generated_at: string }).generated_at).getTime() < CACHE_TTL_MS;
      if (fresh && (cached as { echo_count: number }).echo_count === total) {
        return json({ ready: true, echo_count: total, cached: true, ...(cached as { data: Fingerprint }).data });
      }
    }
  }

  const { error: burstLimitError } = await supabase.rpc("check_app_rate_limit", {
    p_action: "thinking_fingerprint_hour",
    p_limit: 12,
    p_window_seconds: 3600,
    p_user_id: authData.user.id,
  });
  if (burstLimitError) {
    return json({ error: "Rate limit reached. Try again later." }, 429);
  }

  const { error: dailyLimitError } = await supabase.rpc("check_app_rate_limit", {
    p_action: "thinking_fingerprint_day",
    p_limit: 40,
    p_window_seconds: 86400,
    p_user_id: authData.user.id,
  });
  if (dailyLimitError) {
    return json({ error: "Rate limit reached. Try again later." }, 429);
  }

  // Pull the most recent echoes for analysis.
  const { data: rows, error } = await asCaller
    .from("public_echoes")
    .select("id, title, prompt, response, embedding")
    .eq("author_id", userId)
    .eq("check_content", true)
    .order("created_at", { ascending: false })
    .limit(MAX_ECHOES);
  if (error) return json({ error: error.message }, 500);

  const echoes = (rows ?? []) as EchoRow[];
  const vectors = echoes.map((e) => parseVector(e.embedding)).filter((v): v is number[] => Array.isArray(v) && v.length > 0);
  const range = computeRange(vectors);

  const digest = buildDigest(echoes);
  const fingerprint = await synthesize(digest, range);
  if (!fingerprint) {
    return json({ ready: false, echo_count: total, error: "synthesis unavailable" });
  }

  // Cache it (best-effort; a failed write just means we recompute next time).
  await supabase
    .from("thinking_fingerprints")
    .upsert({ user_id: userId, data: fingerprint, echo_count: total, generated_at: new Date().toISOString() }, { onConflict: "user_id" });

  return json({ ready: true, echo_count: total, cached: false, ...fingerprint });
});
