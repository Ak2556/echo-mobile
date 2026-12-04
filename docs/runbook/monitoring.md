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
