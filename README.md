<div align="center">

<img src="assets/images/icon.png" width="88" alt="EchoX" />

# EchoX

**A calm, voice-first social app for India, in Hindi and English.**

One question a day, answered out loud. A feed that shows your photos the way you took them, in the language you think
in, with privacy controls you can read the code of. Open source, MIT.

<p>
<a href="https://github.com/Ak2556/echo-mobile/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Ak2556/echo-mobile/ci.yml?branch=main&label=CI&style=flat-square" alt="CI" /></a>
<img src="https://img.shields.io/badge/beta-Android%20now%20%C2%B7%20iPhone%20soon-555?style=flat-square" alt="Private beta: Android now, iPhone soon" />
<img src="https://img.shields.io/badge/languages-English%20%2B%20Hindi-4C7A34?style=flat-square" alt="English and Hindi" />
<a href="LICENSE"><img src="https://img.shields.io/github/license/Ak2556/echo-mobile?style=flat-square" alt="MIT licence" /></a>
</p>

**[Get the beta](https://downloadecho.com)** · [Screens](#screens) · [What is different](#what-is-different) · [Privacy and safety](#privacy-and-safety) · [Engineering](#engineering) · [Proof](#proof-you-can-check) · [For developers](#for-developers)

<sub>Private beta. Android is available from <a href="https://downloadecho.com">downloadecho.com</a>; iPhone is not out yet.</sub>

</div>

---

## Screens

<div align="center">

<table>
<tr>
<td align="center"><img src="docs/screenshots/daily-question.jpg" height="380" alt="The daily question screen: today's question, an empty answer box, and a note that other people's answers appear after you submit yours" /></td>
<td align="center"><img src="docs/screenshots/tools.jpg" height="380" alt="The Tools tab: a search box, recent tools, and a grid of ten tools" /></td>
<td align="center"><img src="docs/screenshots/privacy-switches.jpg" height="380" alt="Settings, Privacy and safety: switches for last active, online status, profile photo, read receipts, downloads and personalised notifications" /></td>
</tr>
<tr>
<td align="center"><sub><b>One question a day.</b> Other people's answers appear after you submit yours.</sub></td>
<td align="center"><sub><b>Tools.</b> Ten of them in the tab, ten more utilities by voice.</sub></td>
<td align="center"><sub><b>Privacy controls</b> in Settings.</sub></td>
</tr>
<tr>
<td align="center"><img src="docs/screenshots/feed-photo-fitted.jpg" height="380" alt="A feed post with a 9:16 photo shown whole inside its frame, with black bars at the sides" /></td>
<td align="center"><img src="docs/screenshots/feed-carousel-portrait.jpg" height="380" alt="A photo carousel on page 2 of 4: a 3:4 photo shown whole inside a wider frame" /></td>
<td align="center"><img src="docs/screenshots/feed-carousel-panorama.jpg" height="380" alt="The same carousel on page 4 of 4: a 3:1 panorama shown whole inside the frame, with black above and below" /></td>
</tr>
<tr>
<td align="center"><sub><b>Photos stay whole.</b> A 9:16 shot is not cropped.</sub></td>
<td align="center"><sub><b>Swipe a carousel.</b> A portrait page keeps its shape.</sub></td>
<td align="center"><sub><b>Any shape.</b> A panorama on the last page.</sub></td>
</tr>
</table>

</div>

<sub>The first three are real screens of the app, captured on the iOS simulator from the production iOS bundle
(`a37121d5`). The last three render the real feed card with a demo account and generated landscapes, so no real person
or photo appears in them.</sub>

## At a glance

| | |
|---|---|
| **Status** | Private beta. Android from [downloadecho.com](https://downloadecho.com), iPhone soon |
| **Languages** | English and Hindi are offered. The code carries 26 |
| **Platforms** | iOS and Android app. The same code exports to the web and to a macOS shell |
| **Stack** | React Native 0.81, Expo SDK 54, Supabase, Cloudflare R2, Google Gemini |
| **Licence** | MIT |
| **Scale** | A private beta. This README makes no claim about capacity; see [Scale](#scale) |

## Why EchoX

Writing a full thought in Devanagari or Tamil on a phone is slow enough that most people don't. The thought gets
shortened, or never posted. And apps that do translate usually translate the content and leave an English interface
around it, so the product never feels made for you.

EchoX starts from the other end: **you talk, it understands, and the whole app speaks your language.**

## What is different

| | | Proof |
|---|---|---|
| **Voice first, on the phone when it can be** | Common commands such as opening a screen are resolved on the device with no network. Only the rest goes to a model. Dictation fills the field you are in and never sends | [`localIntent`](lib/voice/localIntent.ts), [`dispatch` tests](lib/voice/dispatch.test.ts) |
| **The whole interface in Hindi** | The tabs, prompts and buttons follow the language, not just the posts. Newer screens ship with their Hindi lines, and a test fails if one is missing | [Insights test](test/insightsRpc.test.ts) |
| **Private messages that are private** | One-to-one text, links, contacts and shared posts can be end-to-end encrypted | [design](docs/design/dm-e2ee.md), [`lib/e2ee`](lib/e2ee) |
| **Analytics only if you agree** | They start after consent and stop at once when you withdraw. Crash reports are scrubbed of who they happened to | [analytics test](lib/core/analytics.test.ts), [scrubber](lib/core/sentryScrub.ts) |
| **Moderation that fails closed** | A new post is hidden from feeds until a check passes it. Decisions can be appealed for at least six months | [gate](supabase/migrations/20260529000000_enforce_moderation_gate.sql), [appeals](supabase/migrations/20260801120000_dsa_art20_author_appeals.sql) |
| **A list of what it does not do** | See [What EchoX does not claim](#what-echox-does-not-claim) | [security doc](docs/architecture/05-security-and-privacy.md) |
| **Open** | MIT-licensed, with its architecture, runbooks and design notes in the repository | [docs](docs/README.md) |

## What it does

**Talk instead of type.** Hold the floating button and speak. A request becomes a transcript, what you meant and a
spoken reply in one model call. Dictation only fills the field you are in; it never sends, so a misheard word can't
publish or reply for you.

**One question a day.** There is one daily question, the same for everyone. You answer it, and the app then shows you
how everyone else answered. A daily push reminds you.

**An assistant with two modes.** *Ask* answers questions. *Do* takes actions, and anything significant stops to ask you
to confirm first.

**Post and connect.** Photos (up to six, swiped sideways, each shown whole) and video, and one post can mix photos and
a video. Captions are optional. Comments, reactions, reposts, bookmarks and follows work as you would expect, and you
can make your account private and approve who follows you.

**Message.** One-to-one and group chats, with read receipts and online status you can switch off. One-to-one text is
end-to-end encrypted; the exact scope is under [Privacy and safety](#privacy-and-safety).

**Get things done.** The Tools tab holds ten: Tasks, Habits, Fitness, Notes, Pomodoro, Money, Learn, Shopping, Editor
and Marketplace. Ten smaller utilities are not in the grid but open by voice: Calculator, Voice Memo, World Clock,
Markdown, Bill Splitter, BMI, Converter, Color Tools, JSON Formatter and Dice. On iPhone, a running Pomodoro, a voice
memo being recorded and an upload in progress show in the Dynamic Island and on the lock screen.

**See how your posts are doing.** Insights shows views, likes, comments, re-echoes and new followers over 7, 30 or 90
days. It shows counts only, never who.

**Use it in your language.** English and Hindi are offered. The code carries 26 languages, but the rest have not been
properly translated yet, so they are not offered.

**Use it offline.** What you have already loaded stays readable, and what you write offline is queued and sent when the
connection returns. Voice and the assistant need a connection.

Some built features are switched off by default until they are ready: salons, office hours, the year-in-review, quests,
badges, stories and live audio rooms.

## Privacy and safety

The privacy policy is the authority. It is in the app and at [downloadecho.com/privacy](https://downloadecho.com/privacy).
What follows is the short version, checked against it.

| | |
|---|---|
| **One-to-one messages can be end-to-end encrypted** | Text, shared links, contacts and shared posts, when both people are on a current version. EchoX's servers never hold the keys |
| **It does not cover everything** | Photos, voice messages and group chats are encrypted in transit and at rest with keys EchoX holds, so EchoX can technically access them. There is no way yet to verify the other person's key |
| **You choose what others see** | Last active, online status and read receipts have switches. A private account needs your approval to follow |
| **Deleting your account deletes it** | Settings → Delete account removes your profile, posts, comments, messages, AI history, mini-app data, push tokens, sign-in record and every file you uploaded. Only what the law requires us to keep stays |
| **Analytics are opt-in** | They run only if you accept them, and you can turn them off again. Crash reports run by default, with personal details scrubbed |
| **18 and over** | The date of birth is asked at sign-up and the minimum age is enforced on the server |

**AI.** The assistant, voice, interface and feed translation, moderation and recommendations use Google Gemini. Requests
go to Google directly; OpenRouter carries them only if Google is unavailable. The first time you use the assistant, a
voice command, a rewrite or coaching, EchoX asks permission, and **Settings → Privacy** turns those four off. Three
things use AI whatever that switch says, because they are part of publishing and reading: the safety check on what you
publish, the embeddings behind recommendations, and the translation of posts in your feed when your content language is
not English.

**Where data lives.** Your account, content and messages are stored in Japan. Uploaded media is stored on Cloudflare's
network. AI processing, crash diagnostics and analytics happen in the United States.

**Moderation.** New posts are hidden from feeds until an automated check passes them, and text and uploaded images are
both checked. You can report anything, and block or mute people. If a moderation decision about your own content looks
wrong, you can appeal it for at least six months.

### What EchoX does not claim

Stated plainly, because each is easy to assume the other way. From the [security document](docs/architecture/05-security-and-privacy.md):

- No end-to-end encryption beyond one-to-one text.
- No visual moderation of video. Text and still images pass the check; a still-image model cannot read an mp4.
- No metadata privacy. The server knows who messages whom.
- A private account's pictures are protected by their file names, not by an access check. Since the December 2026 change
  a new upload's name carries 128 random bits, so it cannot be found, but anyone who has the link can open it. Earlier
  uploads have guessable names.
- No switch turns off all AI. The safety check, recommendations and feed translation run regardless.
- No claim of being unbreakable. Defence in depth reduces risk; it does not remove it.

## Engineering

```mermaid
flowchart LR
    APP["<b>EchoX app</b><br/>iOS · Android"] -->|"user's JWT"| SB["<b>Supabase</b><br/>Postgres + row-level security<br/>Auth · Realtime · queues"]
    APP -->|"signed uploads"| WK["<b>Media worker</b><br/>Cloudflare Worker + R2"]
    SB --> FN["<b>Edge functions</b><br/>moderation · voice · assistant · push"]
    FN --> AI["Google Gemini<br/>OpenRouter if Gemini is down"]
```

The client is assumed to be modified, so the database and the server enforce the rules, and the client holds only the
public anon key and the user's own token. Everything is documented in [docs/architecture](docs/architecture/README.md),
with a diagram of every major flow.

| Layer | Control |
|---|---|
| **Client** | Holds no secret. The service-role key was checked absent from the release bundle, the OTA bundle and the web export |
| **Identity** | Supabase Auth: OTP, Google, Apple and PKCE, with the session encrypted at rest |
| **API boundary** | Row-level security and column grants on the tables, and views that run as the caller |
| **Database** | Triggers for per-user rate limits and write guards, and security-definer functions that check the caller |
| **Server code** | Edge functions authenticate their caller. Model calls are metered and time-limited at 25 seconds per attempt, and fall back to a second provider behind a circuit breaker |
| **Media** | The Worker is the only signer, with per-bucket policy and size ceilings |
| **Content and data** | Moderation fails closed, one-to-one text is end-to-end encrypted, and account erasure reaches every store |

### Reliability

- **Slow work is queued.** Moderation, push, the daily broadcast and similar jobs run as retried queue jobs with idempotent
  handlers, so a retried job cannot duplicate its effect.
- **Offline writes are not lost.** A write that must survive a dead connection goes through an outbox
  ([`store/outbox.ts`](store/outbox.ts), [`outboxProcessor`](lib/core/outboxProcessor.ts)).
- **Features can be switched off without a build.** Remote flags are the kill switch, and the compiled defaults are the
  fallback when nothing can be fetched ([`remoteFlags`](lib/core/remoteFlags.ts), [`featureFlags`](lib/core/featureFlags.ts)).
- **Failures are watched.** A scheduled health check, a probe function and a [monitoring runbook](docs/runbook/monitoring.md)
  say what is monitored, what is not, and what to do when an alert fires.
- **The database can be rebuilt from the repository.** [`supabase/recovery`](supabase/recovery/README.md) holds the
  bundle, and a test fails if it falls out of date ([`recoveryBundle`](test/recoveryBundle.test.ts)).

### Quality gates

Measured on 2026-12-05 at `a5b8ad53`. Re-run the command to reproduce.

| Gate | Result |
|---|---|
| Unit and UI tests (`npm test`) | 3,695 tests in 409 files, all passing |
| Types (`npm run typecheck`) | Clean |
| Lint (`npm run lint`) | 0 errors, 177 warnings |
| End-to-end | 7 Maestro flows. A cold launch on a release APK in an emulator runs on pull requests that change app code |
| Edge functions | 24 functions, type-checked with `deno check` on pull requests that touch them |
| Static analysis | CodeQL and secret scanning run on pull requests |
| Flow probes (`npm run probe:flows`) | Real flows asserted against a local Supabase stack with throwaway users |
| Page budget (`npm run check:page`) | Checked in CI |

### Accessibility and language

- Photos have screen-reader labels, and an author's description is read when there is one.
- A test measures text-on-surface contrast in nine themes against the WCAG AA minimum of 4.5:1
  ([`themeContrast`](lib/ui/themeContrast.test.ts)).
- A setting reduces animation.
- 26 languages are in the code and English and Hindi are offered; `npm run i18n:generate` fills missing strings from English.

### Scale

EchoX is a private beta, and this README makes no claim about capacity. What exists: a k6 load-test harness
([`loadtest/`](loadtest/README.md)) covering feed reads, post writes, likes, the assistant stream and realtime fan-out,
which refuses to run against the production project; per-user rate limits in the database; and metered, time-limited AI
calls. No load-test results are published in this repository.

## Proof you can check

Each claim above points at something in the repository. The ones that matter most:

| Claim | Where to look |
|---|---|
| A new post is hidden until moderation passes | [`20260529000000_enforce_moderation_gate.sql`](supabase/migrations/20260529000000_enforce_moderation_gate.sql): new rows default to `check_content = false` and the feeds filter on it |
| Appeals stay open for at least six months | [`20260801120000_dsa_art20_author_appeals.sql`](supabase/migrations/20260801120000_dsa_art20_author_appeals.sql): `appeal_deadline … default (now() + interval '6 months')` |
| Per-user rate limits are in the database | [`20260622091000_app_wide_rate_limits.sql`](supabase/migrations/20260622091000_app_wide_rate_limits.sql) |
| Client writes have a policy, and views run as the caller | [`upsertPolicies`](test/upsertPolicies.test.ts), [`securityHardening`](test/securityHardening.test.ts), [`profilesColumnGrants`](test/profilesColumnGrants.test.ts) |
| Edge function imports cannot float | [`edgeFunctionImports`](test/edgeFunctionImports.test.ts): "none is a floating range" |
| The privacy policy matches the code | [`privacyClaims`](test/privacyClaims.test.ts) reads the policy and the code together |
| Analytics start after consent and stop on withdrawal | [`analytics.test.ts`](lib/core/analytics.test.ts) |
| Crash reports are scrubbed | [`sentryScrub`](lib/core/sentryScrub.ts) and [its test](lib/core/sentryScrub.test.ts): emails, tokens and ids masked, query strings dropped |
| Insights returns counts, never who | [`insightsRpc`](test/insightsRpc.test.ts) |
| Common voice commands resolve on the device | [`localIntent`](lib/voice/localIntent.ts), and [`dispatch`](lib/voice/dispatch.test.ts), which opens all twenty tools by voice in Hindi |
| Dictation fills a field and never sends | The comment on `composeText` in [`lib/voice/actions.ts`](lib/voice/actions.ts) |
| Photos are shown whole, never cropped | [`MediaGrid.test.tsx`](components/feed/MediaGrid.test.tsx), [`mediaFrame.test.ts`](lib/media/mediaFrame.test.ts) |
| A failed photo download is retried | [`photoRetry`](lib/media/photoRetry.test.ts) |
| Text contrast is tested in nine themes | [`themeContrast`](lib/ui/themeContrast.test.ts) |
| The database can be rebuilt from the repository | [`recoveryBundle`](test/recoveryBundle.test.ts) |
| End-to-end encryption design and limits | [`docs/design/dm-e2ee.md`](docs/design/dm-e2ee.md), [`lib/e2ee`](lib/e2ee) |
| Presence and read-receipt rules | [`presence design`](docs/superpowers/specs/2026-10-16-presence-design.md), [`presenceChannel`](test/presenceChannel.test.ts), [`userDevicesLastSeen`](test/userDevicesLastSeen.test.ts) |
| A cold launch is tested on a release APK | [`maestro-e2e.yml`](.github/workflows/maestro-e2e.yml), [`ci-launch.yaml`](e2e/ci-launch.yaml) |
| Third-party code and licences are recorded | [`NOTICE`](NOTICE), [`sbom.json`](sbom.json) |

---

## For developers

EchoX is the product name. The repository, the npm package and the bundle identifier are still `echo`
(`com.downloadecho.echo`). One TypeScript codebase ships to iOS and Android, and exports to the web and to an Electron
shell for macOS.

| | |
|---|---|
| **App** | React Native 0.81 and Expo SDK 54, expo-router, TanStack Query, Zustand, MMKV, Reanimated, Skia (the photo editor) |
| **Backend** | Supabase: Postgres with row-level security, Auth, Realtime, queues, and Deno edge functions |
| **Media** | Cloudflare R2 behind a Worker |
| **AI** | Google Gemini called directly, with OpenRouter as the fallback |
| **Observability** | Sentry for crashes, PostHog for analytics (opt-in) |

Data access is meant to go through `lib/supabaseEchoApi.ts`, though a handful of screens (profile editing, account
deletion, a chat screen and the sign-up wizard) still import the Supabase client directly.

### Run it

You need Node 20 or newer. For iOS builds, Xcode; for Android, JDK 17 (newer versions fail the CMake step with a
misleading message); for database work, the Supabase CLI, and Docker for the local stack.

```bash
git clone https://github.com/Ak2556/echo-mobile.git && cd echo-mobile
npm ci && cp .env.example .env     # add your Supabase URL and anon key
npm start                          # then press i, a or w
```

Without Supabase credentials the app starts on local seed data with remote features switched off, so you can explore
the UI. `EXPO_PUBLIC_*` variables are read at build time and are public in the bundle, so never put a secret in one.

`ios/` and `android/` are generated by `expo prebuild` and gitignored. **Never edit them**: configure native behaviour in
`app.json`, `app.config.js` and `plugins/`.

| Command | |
|---|---|
| `npm run lint` · `npm run typecheck` · `npm test` | What CI runs on every push and pull request, with `npm run check:page` |
| `npm run probe:flows` | Asserts the real outcome of core flows against a local Supabase stack |
| `npm run audit:backend` | Calls each production RPC for real |
| `npm run i18n:generate` | Fills missing translations from English into `lib/i18n/i18nGenerated.ts` |
| `npm run mac:dev` | Exports the web bundle and opens it in the Electron shell |

### Tests

Vitest runs two projects: `logic` (node, `*.test.ts`) and `ui` (jsdom, `*.test.tsx`, with `react-native` aliased to
`react-native-web`). Tests sit beside the code they cover; guard tests that read source or migrations live in `test/`.
End-to-end flows are Maestro files in `e2e/`. More in [docs/testing.md](docs/testing.md).

### Where things are

| | |
|---|---|
| `app/` · `components/` · `hooks/` | Screens (file-based routes), UI by area, and React Query and screen hooks |
| `lib/` | Logic grouped by area: `ai`, `auth`, `core`, `e2ee`, `feed`, `i18n`, `media`, `mini-apps`, `moderation`, `voice` and more |
| `store/` · `constants/` | Zustand slices and the offline outbox; constants, including the legal documents in `constants/legal` |
| `supabase/` | `migrations/` (the only source of truth for the schema), `functions/` (edge functions), `recovery/` |
| `cloudflare/` · `wrangler.toml` | The media Worker. Cloudflare deploys it from the root `wrangler.toml` on every push to `main` |
| `modules/echo-media/` · `plugins/` | A local Android native module, and the Expo config plugins |
| `desktop/` · `e2e/` · `loadtest/` | The macOS shell, Maestro flows and k6 load tests |
| `docs/` · `scripts/` · `public/` | Documentation, tooling, and static web files including the download page |

### Delivery

GitHub Actions run CI, edge-function checks, the Android E2E test, an Android beta build, a web export to GitHub Pages,
a scheduled health check and a scheduled database backup. A push to `main` publishes an update to the `preview` channel.
Installed builds read the `production` channel, and an update reaches a build only if its runtime matches: the runtime
is a fingerprint of the native inputs, so a native change needs a new build, not an update.

| Read next | |
|---|---|
| **[Development guide](docs/development.md)** | Requirements, configuration, everyday commands, troubleshooting |
| **[Architecture](docs/architecture/README.md)** | How it is put together and why |
| **[Contributing](CONTRIBUTING.md)** | The rules a pull request follows. Read this before opening one |
| **[Security policy](SECURITY.md)** | How to report a vulnerability privately |
| **[Documentation index](docs/README.md)** | Everything else, including runbooks and design notes |

## FAQ

**Is it free?** The beta is free.

**Which devices?** Android today and iPhone soon. The same code also exports to the web and to a Mac desktop shell, but
the beta download page offers Android only.

**Can I delete everything?** Yes: Settings → Delete account.

**Is the code open?** Yes. It is MIT-licensed and in this repository.

**Something is wrong.** Write to `support@downloadecho.com`. Report a security issue privately, as described in
[SECURITY.md](SECURITY.md).

## Status

EchoX is in private beta, and in a polish-and-fix phase rather than a feature phase. The legal documents (Terms and
Privacy Policy) have not yet had a lawyer's sign-off. Planned after launch, in this order: subscriptions once the free
tier retains people, regional advertising, deeper OS integration (Siri and Shortcuts, widgets), and more languages once
each is properly translated. These are plans, not commitments.

## Licence

MIT. See [`LICENSE`](LICENSE). EchoX stands on [Expo](https://expo.dev), [React Native](https://reactnative.dev),
[Supabase](https://supabase.com), [Cloudflare](https://www.cloudflare.com) and many other open-source projects;
[`NOTICE`](NOTICE) records the attributions.

---

<div align="center">
<sub>Built by <a href="https://github.com/Ak2556">Akash Thakur</a> · <a href="https://downloadecho.com">downloadecho.com</a></sub>
</div>
