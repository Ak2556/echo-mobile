# Monitoring and incident response

Written for one person. Every procedure here assumes you are alone, possibly
tired, and that the thing you are looking at may not be the thing that is wrong.

---

## The lesson this file was born from

From 2026-08-15 to 2026-09-06, the healthcheck failed every fifteen minutes and
appended a comment to a single incident issue. It reached **439 comments**. It
was pinging a FastAPI service that had been deleted. Every workflow run reported
`success`, because the alert job's failure did not fail the workflow.

Nothing was broken. But for twenty-two days the only production alarm produced a
continuous false positive, which means a real outage in that window would have
been indistinguishable from the noise.

**The rule that follows from it:** a check that cannot fail is decoration, and a
check that always fails is worse than no check. If an alert fires and you decide
not to act, that is not "triage" — either fix the check or delete it, in the
same sitting. An alarm you have learned to ignore is a liability, not a safety
net.

---

## What is monitored

`.github/workflows/healthcheck.yml`, every 15 minutes:

| Check | Healthy | What its failure means |
|---|---|---|
| Supabase REST | 200/401/404 | The database is unreachable. Everything is down. |
| Cloudflare media worker | any < 500 | Images and video will not load. The app looks broken but works. |
| Supabase edge functions | any < 500 | Voice, chat and translation are down. AI features fail. |
| `downloadecho.com/privacy` | 200 | Store listings are out of compliance. Not user-visible; blocks resubmission. |

The worker probe requests a key that will never exist in a real bucket, so it
exercises R2 binding rather than just routing. A probe against an unrouted path
would 404 even on a completely broken worker — which is why the obvious version
of this check is worthless.

## What is NOT monitored, and what to do about it

- **Crons.** `personalized-fanout` was silently dead for weeks (missing Vault
  secret, missing FK) while reporting healthy. `cron_health()` now checks each
  job's last success and the job queues (below), and the healthcheck reports
  it, but a job that succeeds while doing nothing still looks healthy.
- **Quota.** Voice, chat and translation fail with errors that look like bugs when
  they are budget. The Google Cloud project behind the Gemini key has billing
  enabled and credits (owner, 2026-12-04). The privacy policy says Echo uses the
  *paid* Gemini API, which is true only while the `GEMINI_API_KEY` secret belongs
  to that billed project: check that before rotating the key, and keep billing
  linked (policy header, open item 5).
- **Push delivery.** Only a fraction of users have tokens.

Until these are covered, `npm run audit:backend` is the manual substitute. Run
it before every release. It calls each RPC for real rather than trusting that a
green deploy means a working one.

## Heartbeat (dead-man's switch)

Every five minutes, if `cron_health()` is clean, the database pings the URL in
Vault as `heartbeat_url` (`20260928190000_heartbeat.sql`). Point it at a monitor
that alerts when pings stop, such as healthchecks.io (open source; hosted or
self-hosted). Silence then means something is wrong, including the cases the
GitHub healthcheck cannot see: the database is down, the project is paused, or
GitHub stopped running the schedule after 60 quiet days.

```sql
select vault.create_secret('https://hc-ping.com/<your-check-uuid>', 'heartbeat_url');
```

## Background jobs (push, moderation, daily broadcast, entitlements)

Pushes, post moderation, the daily-question broadcast and subscription syncs
are pgmq jobs (`20260928110000_job_layer.sql` and later). A trigger or claim
enqueues one in the same transaction as its row; the `worker` edge
function drains it, retrying with backoff (30s, 60s, 120s ...) and moving a job
that fails six times to the `dlq` queue. The `jobs-sweeper` cron re-kicks any
queue with a claimable job once a minute, so a crashed worker delays work but
never loses it.

`cron_health()` fails, and the healthcheck opens its incident, when:

| Message | Meaning | First thing to check |
|---|---|---|
| `N job(s) in the dead-letter queue` | A job failed six times, or delivered partially. | Read the letters (below). |
| `<queue>: N job(s) unclaimed for 15 minutes` | Nothing is draining. | `WORKER_SECRET` set, `worker` deployed, Vault `worker_secret` equal to it. |

```sql
-- what failed, and why
select msg_id, message->>'queue' q, message->>'kind' kind, message->>'error' err, enqueued_at
  from pgmq.q_dlq order by msg_id;
-- after fixing the cause: send failed jobs back to their queue, then clear the letters
select public.jobs_enqueue(message->>'queue', message->'msg')
  from pgmq.q_dlq where message->>'kind' = 'failed';
select pgmq.purge_queue('dlq');
```

`kind = 'report'` letters are informational (for example a push some devices
received and others refused); read them, then purge. Pushes older than six
hours are dropped rather than re-sent: the in-app inbox already has them.

## A person says they get no notifications

Two places can say why, and neither needs the person's account.

**1. The server's decision.** Each push the server decides not to send writes one
line to the edge logs (Dashboard, Edge Functions, `worker`, Logs; `push-fanout` for
manual sends): `push_skip {"reason":"...","kind":"...","notification_id":"...", ...}`.
It names the notification and never the recipient. Search for the id, or for
`push_skip` and read the reasons:

| `reason` | Meaning | What to do |
|---|---|---|
| `no profile` | The account has no profile row. | Nothing: a deleted or half-made account. |
| `no token` | No device the server may use. `stored` is how many rows the account has in `push_tokens`, `ios` how many of those are iOS. A token kept only in the older `profiles.push_token` column is not counted. | `stored` 0: the account never registered, or Expo reported its token dead and it was pruned; either way the person has to open the app with notifications allowed. `stored` above 0 and equal to `ios`: only iOS devices, and iOS is skipped until the function secret `IOS_PUSH_ENABLED` is exactly `true` (and Expo holds APNs credentials). `stored` above `ios`: the server ruled the other tokens out, see `deviceTokens` in `_shared/expoTickets.ts`. |
| `muted by user preference` | They switched that kind off in Notification Preferences. | Nothing. The inbox still has it. |
| `daily cap` | Six pushes (three friend posts) had already gone out that UTC day. `sent` is how many, `replayed` how many rows that was worked out from, `limited_by` is `total` or `kind`. | Nothing, unless the numbers look wrong. |

During a big fan-out a worker writes at most 30 of these lines in each ten seconds,
then one `push_skip_suppressed {"count":n}` for the rest, because Supabase drops log
lines past a rate limit. Three other ends are not skips and look different: a push
dropped as stale writes a `[worker:push] dropping a push older than the age limit`
warning with the notification id, one for a row that has gone writes nothing, and one
that Expo refuses is a letter in the dead-letter queue (above).

The daily cap is six pushes a UTC day, three of them friend posts at most; the day
starts at 00:00 UTC, which is 05:30 in India. It counts the pushes it let through, not
notification rows, so rows that were held back or muted do not use up the day, and
messages and account decisions bypass it. It works from the first six rows of the day
that are not friend posts and the first three friend posts (`capDecision` in
`lib/notifications/routing.ts`), so it reads nine rows however busy the day. It is
approximate in three ways: a push it let through that then found no device still
counts; a person's *current* preferences decide which of the day's rows were muted;
and the limit is per UTC day, so up to twelve can arrive either side of midnight. If
the day cannot be read the push is sent and `daily cap check failed` is logged. The
exact version needs a `pushed_at` column the worker stamps.

**2. The phone's registration.** The app registers its token at launch and again
when it comes back to the front (at most every ten minutes, and not for someone who
switched notifications off in the app), and retries a failure after 30 s, 2 min and
10 min. A failure is reported once per run and per cause with the tags
`source:push_register` (`stage:` `permission`, `permission_status`, `no_project`,
`token`, `guard`, `unexpected`), `source:push_token_save` (`stage: upsert`, `code:` the
database's error) or `source:push_token_save_legacy`. A connection that is simply
down is not reported. `42501` is the row policy refusing the write; `P0001` is the
limit of 60 token writes an hour per account.

Counts only, no personal data:

```sql
-- which platforms have a token
select coalesce(platform, '(null)') as platform, count(*) from public.push_tokens group by 1 order by 2 desc;
-- people with a notification row this week and no row in push_tokens
-- (a token kept only in the older profiles.push_token column is not counted)
select count(*) filter (where t.user_id is null) as without_token, count(*) as recipients
  from (select distinct user_id from public.notifications where created_at > now() - interval '7 days') n
  left join (select distinct user_id from public.push_tokens) t using (user_id);
```

Every kind is sent at high priority, so a late push is not Android holding it back
for Doze. If there is no `push_skip` line and no dead letter, the server handed the
push to Expo. It does not log a success or read Expo's receipts, so past that point
only the phone can say (battery optimisation, the app's channel switched off in the
system settings).

---

## When an alert fires

**1. Confirm it is real before doing anything.** The alert may be the wrong
shape, as it was for twenty-two days.

```bash
curl -s -o /dev/null -w '%{http_code}\n' "$SUPABASE_URL/rest/v1/"
curl -s -o /dev/null -w '%{http_code}\n' "$WORKER_URL/media/echo-media/__healthcheck__"
curl -s -o /dev/null -w '%{http_code}\n' -X OPTIONS "$SUPABASE_URL/functions/v1/voice-command"
curl -s -o /dev/null -w '%{http_code}\n' -L https://downloadecho.com/privacy
```

**2. Check whether it is quota rather than breakage.** AI failures are usually
budget, not bugs. Look at the provider dashboard before reading any code.

**3. Check whether it is you.** The most recent deploy is the most likely cause.
`git log --oneline -5` and the Actions tab, in that order.

---

## Rollback, fastest first

| Broken thing | How to undo it | How long |
|---|---|---|
| JS-only regression | Re-run **OTA Updates** from the previous good commit | minutes |
| Edge function | `supabase functions deploy <name>` from the previous commit | minutes |
| Cloudflare worker | `wrangler rollback` or redeploy the previous version | minutes |
| Web / downloadecho.com | Netlify → Deploys → publish the previous deploy | one click |
| Native regression | **You cannot roll back a released binary.** Halt the staged rollout in Play Console, then ship a fix. | hours to days |

The asymmetry in that last row is the whole argument for keeping risky things
behind flags rather than in native code.

**Note the gap: there is no remote kill switch.** `lib/core/featureFlags.ts` is a
compile-time constant map. Disabling a feature today requires an OTA at best and
a store release at worst. Until that changes, the fastest way to stop a
misbehaving feature is usually to break its backend — revoke the function
secret, or drop the RPC's grant — which is ugly and should be recorded here as a
deliberate act, not discovered later as sabotage.

---

## Database changes

`supabase/migrations/` is meant to be the only source of truth for the schema.
**As of 2026-09-06 it is not:** five local migrations have no remote counterpart
and five remote entries have no local file, all from 2026-09-02 and 09-04. That
is the signature of SQL applied through the dashboard or MCP instead of
`db push`, which lands the change under a fresh timestamp.

Consequences: `supabase db push` would try to re-apply five migrations, and the
schema cannot be rebuilt from the repository. Repair with
`supabase migration repair --status applied <version>` before the next
migration, not after.

**Always use the CLI, never the claude.ai Supabase connector** — it resolves to
the wrong project.

---

## Restoring the database

Backups are at `s3://echo-backups/db/echo-YYYY-MM-DD.sql.gz.age`, 30 days retained,
written nightly by `.github/workflows/db-backup.yml`, each with an
`echo-YYYY-MM-DD.counts.txt` beside it (row counts taken from the live database
just before the dump). That workflow is inert until `SUPABASE_DB_URL`,
`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and
`BACKUP_AGE_PUBLIC_KEY` are set — it warns and exits rather than failing every
night, so **check that a backup exists before you need one.**

The dump is encrypted with [age](https://github.com/FiloSottile/age) because it
holds every account and message. **Restoring needs the age private key**, which
is deliberately not in GitHub or this repository: it lives in your password
manager and on paper. Without it the backups cannot be read, so prove you can
restore with only that key, on a machine that never held it before.

```bash
export ENDPOINT="https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com"
aws s3 ls s3://echo-backups/db/ --endpoint-url "$ENDPOINT"
aws s3 cp s3://echo-backups/db/echo-2026-09-07.sql.gz.age . --endpoint-url "$ENDPOINT"
aws s3 cp s3://echo-backups/db/echo-2026-09-07.counts.txt . --endpoint-url "$ENDPOINT"
age -d -i /path/to/age-private-key.txt echo-2026-09-07.sql.gz.age | gunzip | psql "$TARGET_DB_URL"
# Same completeness check the nightly job runs: the restored copy must hold the rows the
# live database held when the backup was taken.
scripts/check-restored-counts.sh echo-2026-09-07.counts.txt "$TARGET_DB_URL"
```

**The dump is taken with `--clean --if-exists`, so it DROPS existing objects
before recreating them.** Never point it at production to "merge" data back in —
it will delete what is there. Restore into a fresh project or a local
`supabase start` database, verify, then decide what to move.

Restore into a local database at least once a quarter. A backup nobody has
restored is a hypothesis, not a backup.

---

## If you are unavailable

The obligations that do not pause because you are asleep, ill, or travelling:

- **Illegal content notices** to `dsa@downloadecho.com` (DSA Art. 16) must be
  handled in a timely way. Automated acknowledgement is not a decision.
- **Account deletion requests** — the `delete-account` function handles these
  without you, which is why it must keep working.
- **Payment disputes** through Razorpay and the stores have response windows.

Before any absence longer than a couple of days: run `npm run audit:backend`,
confirm no incident issue is open, and check the AI provider's balance. Those
three cover most of what fails quietly.
