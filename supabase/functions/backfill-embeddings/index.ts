// backfill-embeddings — one-off (re-runnable) backfill that fills in the
// `embedding` column for echoes published before embeddings were wired up.
//
// Processes a batch per invocation and returns how many rows still need
// embedding, so a caller can loop until { remaining: 0 }. Uses the service
// role and runs entirely server-side. Embeddings come from _shared/embed (the
// same model and path as embed-echo: Gemini direct, OpenRouter as the
// fallback), 768-dim to match the vector(768) column.
//
// POST body: { "limit"?: number }  (default 20, max 50)

import { timingSafeEqual } from '../_shared/timingSafeEqual.ts';
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { embedText, embeddingModel, hasEmbeddingProvider } from "../_shared/embed.ts";
import { embeddingTextFor } from "../_shared/embeddingText.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const EMBEDDING_DIM = 768;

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
  conversation_snapshot: { role: string; content: string }[] | null;
  media_alt: string[] | null;
  media_urls: string[] | null;
}

// Shared with embed-echo: an uncaptioned photo is embedded from its alt text, else the words such
// posts used to be saved with, so it is neither skipped forever nor counted in `remaining` forever.
function buildEmbeddingText(row: EchoRow): string {
  return embeddingTextFor(row);
}

function computeThoughtfulness(row: EchoRow): number {
  const snapshotLen = Array.isArray(row.conversation_snapshot) ? row.conversation_snapshot.length : 0;
  const depth = Math.min(1, Math.log10(snapshotLen + 1) / 1.1);
  const responseLen = (row.response || "").length;
  const substance = Math.min(1, responseLen / 1500);
  return Number((depth * 0.55 + substance * 0.45).toFixed(4));
}

async function generateEmbedding(text: string, model: string, dims: number | null): Promise<number[]> {
  return await embedText(text, { model, dims, title: "EchoX Embeddings Backfill" });
}

const ADMIN_SECRET = Deno.env.get("ADMIN_SECRET") ?? "";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: CORS_HEADERS });
  }

  // Admin-only ops tool — reject all callers that don't know the secret.
  const provided = req.headers.get("x-admin-secret") ?? "";
  if (!ADMIN_SECRET || !(await timingSafeEqual(provided, ADMIN_SECRET))) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  if (!hasEmbeddingProvider()) {
    return new Response(JSON.stringify({ error: "no embedding provider configured" }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  let limit = 20;
  let model = embeddingModel();
  let dims: number | null = EMBEDDING_DIM;
  let probe = false;
  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  if (typeof body?.limit === "number") limit = Math.max(1, Math.min(50, body.limit));
  if (typeof body?.model === "string" && body.model) model = body.model;
  if (body?.dims === null || typeof body?.dims === "number") dims = body.dims as number | null;
  if (body?.probe === true) probe = true;

  // Probe mode: test a model slug end-to-end without touching the DB.
  if (probe) {
    try {
      const v = await generateEmbedding("hello world, this is a probe.", model, dims);
      return new Response(JSON.stringify({ ok: true, model, dims, len: v.length }), {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    } catch (e) {
      console.error("[backfill-embeddings] probe failed", e instanceof Error ? e.message : String(e));
      return new Response(JSON.stringify({ ok: false, model, dims, error: "embedding failed (see function logs)" }), {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  const { data: rows, error: fetchErr } = await supabase
    .from("public_echoes")
    .select("id, title, prompt, response, conversation_snapshot, media_alt, media_urls")
    .is("embedding", null)
    // Only posts the feed may show. A post moderation hid (check_content
    // false) is never embedded by embed-echo either; embedding it here would
    // hand it to every similarity query that forgets to filter.
    .eq("check_content", true)
    .limit(limit);
  if (fetchErr) {
    console.error("[backfill-embeddings] fetch failed", fetchErr.message);
    return new Response(JSON.stringify({ error: "could not read rows (see function logs)" }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const batch = (rows ?? []) as EchoRow[];
  let processed = 0;
  const failures: { id: string; error: string }[] = [];

  for (const row of batch) {
    const text = buildEmbeddingText(row);
    if (!text.trim()) continue;
    try {
      const embedding = await generateEmbedding(text, model, dims);
      if (embedding.length !== EMBEDDING_DIM) {
        failures.push({ id: row.id, error: `dim mismatch: got ${embedding.length}, want ${EMBEDDING_DIM}` });
        continue;
      }
      const { error: updErr } = await supabase
        .from("public_echoes")
        .update({
          embedding: `[${embedding.join(",")}]`,
          thoughtfulness_score: computeThoughtfulness(row),
        })
        .eq("id", row.id);
      if (updErr) { console.error("[backfill-embeddings] update failed", row.id, updErr.message); failures.push({ id: row.id, error: "update failed" }); }
      else processed++;
    } catch (e) {
      console.error("[backfill-embeddings] row failed", row.id, e instanceof Error ? e.message : String(e));
      failures.push({ id: row.id, error: "embedding failed" });
    }
  }

  // How many still need embedding after this batch.
  const { count: remaining } = await supabase
    .from("public_echoes")
    .select("id", { count: "exact", head: true })
    .is("embedding", null)
    .eq("check_content", true);

  return new Response(
    JSON.stringify({ processed, failed: failures.length, failures: failures.slice(0, 5), remaining: remaining ?? null }),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
  );
});
