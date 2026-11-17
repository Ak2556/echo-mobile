// Ops probe — asks whether Echo still works, not whether its jobs ran.
//
// Every monitor before this one measured the machine: cron_health passes when
// each job ran recently and no 4xx was logged in the last two hours. Server-side
// moderation was dead from 2026-08-21 to 2026-09-22 and every check stayed
// green the whole time, because with little traffic the broken path made no
// calls, and a path that is never called never fails.
//
// So this probe asserts outcomes instead:
//
//   moderation  — run a real classification. Proves the provider answers, the
//                 quota is not spent, and the model id is still served. This is
//                 the check that would have caught the month-long outage, the
//                 credit-less OpenRouter account, and a delisted model.
//   job_queues  — every pgmq queue's oldest waiting job. A queue nothing
//                 drains looks healthy everywhere else: the sweeper cron
//                 "succeeds" each minute even when its kick returns early.
//   stuck_posts — count posts that are still hidden with no verdict recorded
//                 twenty minutes after they were written. Uses real user posts,
//                 so it needs no synthetic content in anyone's feed.
//
// A failure pushes straight to the moderators' devices and emails
// OPS_ALERT_EMAIL — two channels, since push can fail with the very outage it
// reports. Not left to the GitHub healthcheck: it asks for every fifteen
// minutes, is throttled to every three to five hours, and reports by opening
// an issue nobody is paged by.
//
// Called by pg_cron with x-ops-probe-secret, and deployed with verify_jwt off
// (supabase/config.toml). This function trusts only the secret. It used to rely
// on the gateway accepting the Vault service key as a bearer token; Supabase
// began answering 401 "Legacy API keys are disabled" to that key on 2026-11-02,
// and the probe stopped running without anything noticing.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { timingSafeEqual } from "../_shared/timingSafeEqual.ts";
import { moderateContent } from "../embed-echo/moderation.ts";
import { chatCompletion, chatModel } from "../_shared/aiChat.ts";
import { cosine, embedViaGemini, embedViaOpenRouter } from "../_shared/embed.ts";
import {
  alertBody,
  alertDelivered,
  alertEmail,
  alertRecipients,
  chatProbeDue,
  interpretChat,
  interpretEmbeddings,
  interpretModeration,
  interpretQueues,
  interpretSignups,
  interpretStuck,
  signupWindow,
  overallStatus,
  shouldAlert as shouldAlertFrom,
  stuckWindow,
  type CheckResult,
  type ProbeRunRow,
} from "./policy.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PROBE_SECRET = Deno.env.get("OPS_PROBE_SECRET") ?? "";
// Email channel, via Resend (downloadecho.com is already verified there).
// Unset, the probe still pushes; it just has one channel instead of two.
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const ALERT_TO = alertRecipients(Deno.env.get("OPS_ALERT_EMAIL"));
const ALERT_FROM = Deno.env.get("OPS_ALERT_FROM") || "EchoX ops <alerts@downloadecho.com>";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, x-ops-probe-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

/**
 * One real classification. The text is deliberately ordinary: a "safe" verdict
 * is the expected answer, and anything else — a flag, an unparseable reply, a
 * quota error — means the gate in front of every published post is not working.
 */
async function checkModeration(): Promise<CheckResult> {
  const started = Date.now();
  try {
    const verdict = await moderateContent("A quiet walk after lunch, and the day felt lighter.");
    return interpretModeration(verdict, Date.now() - started);
  } catch (e) {
    return { check: "moderation", ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * One real request to the assistant's model. The moderation check above uses
 * flash-lite, so it stayed green on 2026-11-19 while Google refused the chat
 * model (gemini-2.5-flash) and every assistant turn failed. Google's model list
 * still showed the retired model, so only a real request tells.
 */
const CHAT_PROBE_MODEL = Deno.env.get("CHAT_PROBE_MODEL") || chatModel();

async function checkChat(): Promise<CheckResult> {
  const started = Date.now();
  try {
    const out = await chatCompletion({
      model: CHAT_PROBE_MODEL,
      messages: [{ role: "user", content: "Reply with the single word: ok" }],
      max_tokens: 64,
      title: "ops-probe",
    });
    return interpretChat(CHAT_PROBE_MODEL, { answeredBy: out.model, fallbackReason: out.fallbackReason }, Date.now() - started);
  } catch (e) {
    return interpretChat(CHAT_PROBE_MODEL, { error: e instanceof Error ? e.message : String(e) }, Date.now() - started);
  }
}

/**
 * One sentence embedded both ways. Posts embedded before 2026-11-19 came from
 * OpenRouter, newer ones from Gemini direct, and search compares them with each
 * other, so the two paths have to keep agreeing. About ten tokens per run.
 */
async function checkEmbeddings(): Promise<CheckResult> {
  const started = Date.now();
  const text = "A quiet walk after lunch, and the day felt lighter.";
  const settle = (p: Promise<number[]>) =>
    p.then((vector) => ({ vector }), (e) => ({ error: e instanceof Error ? e.message : String(e) }));
  const [gemini, openRouter] = await Promise.all([
    settle(embedViaGemini(text, { title: "ops-probe" })),
    settle(embedViaOpenRouter(text, { title: "ops-probe" })),
  ]);
  return interpretEmbeddings(gemini, openRouter, cosine, Date.now() - started);
}

// deno-lint-ignore no-explicit-any
async function checkStuckPosts(supabase: any): Promise<CheckResult> {
  const window = stuckWindow(Date.now());
  const { count, error } = await supabase
    .from("public_echoes")
    .select("id", { count: "exact", head: true })
    .eq("check_content", false)
    .is("moderated_at", null)
    .gt("created_at", window.since)
    .lt("created_at", window.before);
  return interpretStuck(count ?? null, error ? error.message : null);
}

// deno-lint-ignore no-explicit-any
async function checkSignups(supabase: any): Promise<CheckResult> {
  const window = signupWindow(Date.now());
  const { data, error } = await supabase.rpc("signup_funnel", {
    p_since: window.since,
    p_before: window.before,
    p_last: window.last,
  });
  const row = Array.isArray(data) ? data[0] ?? null : data ?? null;
  return interpretSignups(row, error ? error.message : null);
}

// deno-lint-ignore no-explicit-any
async function checkQueues(supabase: any): Promise<CheckResult> {
  const { data, error } = await supabase.rpc("job_queue_health");
  return interpretQueues(data ?? null, error ? error.message : null, Date.now());
}

/**
 * Push to every moderator's devices. Deliberately carries no `kind`, so an
 * installed build shows the banner and its tap handler ignores it rather than
 * routing somewhere that does not exist.
 */
// deno-lint-ignore no-explicit-any
async function alertModerators(supabase: any, failures: CheckResult[]): Promise<number> {
  const { data: mods } = await supabase.from("profiles").select("id").eq("is_moderator", true);
  const ids = (mods ?? []).map((m: { id: string }) => m.id);
  if (!ids.length) return 0;

  const { data: tokens } = await supabase.from("push_tokens").select("token").in("user_id", ids);
  const list = (tokens ?? []).map((t: { token: string }) => t.token).filter(Boolean);
  if (!list.length) return 0;

  const body = alertBody(failures);
  const payload = list.map((to: string) => ({
    to,
    title: "EchoX probe failed",
    body,
    sound: "default",
    priority: "high",
    channelId: "system",
  }));

  const res = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    console.error("[ops-probe] expo push failed:", res.status, (await res.text()).slice(0, 200));
    return 0;
  }
  return list.length;
}

/** Email the same failures, uncut. Returns whether Resend accepted the message. */
async function alertByEmail(failures: CheckResult[]): Promise<boolean> {
  if (!RESEND_API_KEY || !ALERT_TO.length) return false;
  const mail = alertEmail(failures, new Date().toISOString());
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ from: ALERT_FROM, to: ALERT_TO, subject: mail.subject, text: mail.text }),
    });
    if (!res.ok) {
      console.error("[ops-probe] alert email failed:", res.status, (await res.text()).slice(0, 200));
      return false;
    }
    return true;
  } catch (e) {
    console.error("[ops-probe] alert email failed:", (e as Error).message);
    return false;
  }
}

/** This check's recent history, newest first, for the alert decision in policy.ts. */
// deno-lint-ignore no-explicit-any
async function shouldAlert(supabase: any, result: CheckResult): Promise<boolean> {
  const { data } = await supabase
    .from("probe_runs")
    .select("ok, alerted, ran_at")
    .eq("check_name", result.check)
    .order("ran_at", { ascending: false })
    .limit(20);
  return shouldAlertFrom((data ?? []) as ProbeRunRow[], Date.now(), result);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const provided = req.headers.get("x-ops-probe-secret") ?? "";
  if (!PROBE_SECRET || !provided || !(await timingSafeEqual(provided, PROBE_SECRET))) {
    return json({ error: "forbidden" }, 403);
  }
  if (!SERVICE_ROLE_KEY) return json({ error: "SUPABASE_SERVICE_ROLE_KEY not configured" }, 500);

  // {"test_alert": true} sends one email and stops: no checks, no probe_runs
  // row. An alert channel nobody has seen deliver is the thing this probe
  // exists to distrust, so it needs a way to be seen working.
  const body = await req.json().catch(() => ({}));
  if (body && body.test_alert === true) {
    const emailed = await alertByEmail([
      { check: "test", ok: false, detail: "Test alert. The ops-probe email channel works; no action needed." },
    ]);
    return json({ test_alert: true, emailed });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  const results: CheckResult[] = [];
  results.push(await checkQueues(supabase));
  results.push(await checkStuckPosts(supabase));
  results.push(await checkSignups(supabase));
  results.push(await checkModeration());
  results.push(await checkEmbeddings());
  const { data: lastChat } = await supabase.from("probe_runs").select("ok, detail")
    .eq("check_name", "chat").order("ran_at", { ascending: false }).limit(1).maybeSingle();
  if (chatProbeDue(new Date(), lastChat) || new URL(req.url).searchParams.has("chat")) results.push(await checkChat());

  const outcome = overallStatus(results);
  const failures = outcome.failures;
  let alerted = false;
  let pushed = 0;
  let emailed = false;
  if (failures.length) {
    const wanted = await Promise.all(failures.map((f) => shouldAlert(supabase, f)));
    if (wanted.some(Boolean)) {
      // Independent channels: a push outage must not stop the email.
      [pushed, emailed] = await Promise.all([
        alertModerators(supabase, failures).catch((e: Error) => {
          console.error("[ops-probe] push alert failed:", e.message);
          return 0;
        }),
        alertByEmail(failures),
      ]);
      alerted = alertDelivered(pushed, emailed);
    }
  }

  // Written last so the alert decision above reads the previous run, not this one.
  const { error: writeError } = await supabase.from("probe_runs").insert(
    results.map((r) => ({ check_name: r.check, ok: r.ok, detail: r.detail, alerted: alerted && !r.ok })),
  );
  if (writeError) console.error("[ops-probe] could not record run:", writeError.message);

  return json({
    ok: outcome.ok,
    checks: results,
    alerted,
    devices_notified: pushed,
    emailed,
  }, outcome.status);
});
