<div align="center">

<img src="assets/images/icon.png" width="88" alt="EchoX" />

# EchoX

**A calm, voice-first social app for India, in Hindi and English.**

Everyone gets the same question each day. You answer it out loud, then read how everyone else answered. Around that,
you can say what you want and EchoX posts it, searches for it or opens the screen, and 20 small tools are one tap away.

<p>
<a href="https://github.com/Ak2556/echo-mobile/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Ak2556/echo-mobile/ci.yml?branch=main&label=CI&style=flat-square" alt="CI" /></a>
<img src="https://img.shields.io/badge/beta-Android%20now%20%C2%B7%20iPhone%20soon-555?style=flat-square" alt="Private beta: Android now, iPhone soon" />
<img src="https://img.shields.io/badge/languages-English%20%2B%20Hindi-4C7A34?style=flat-square" alt="English and Hindi" />
<a href="LICENSE"><img src="https://img.shields.io/github/license/Ak2556/echo-mobile?style=flat-square" alt="MIT licence" /></a>
</p>

**[Get the beta](https://downloadecho.com)** · [What it does](#what-it-does) · [Privacy and safety](#privacy-and-safety) · [For developers](#for-developers)

<sub>Private beta. Android is available from <a href="https://downloadecho.com">downloadecho.com</a>; iPhone is not out yet.</sub>

</div>

---

## Why EchoX

Writing a full thought in Devanagari or Tamil on a phone is slow enough that most people don't. The thought gets
shortened, or never posted. And apps that do translate usually translate the content and leave an English interface
around it, so the product never feels made for you.

EchoX starts from the other end: **you talk, it understands, and the whole app speaks your language.** English and
Hindi are offered today.

## What it does

**Talk instead of type.** Hold the floating button and speak. A request becomes a transcript, what you meant and a
spoken reply in one model call. Common commands, such as opening a screen, are resolved on the phone with no network. Dictation only
fills the field you are in; it never sends, so a misheard word can't publish or reply for you.

**One question a day.** There is one daily question, the same for everyone. You answer it, and the app then shows you
how everyone else answered. A daily push reminds you.

**An assistant with two modes.** *Ask* answers questions. *Do* takes actions, and anything significant stops to ask you
to confirm first.

**Post and connect.** Photos (up to six, swiped sideways) and video, and one post can mix photos and a video. Captions
are optional. Comments, reactions, reposts, bookmarks and follows work as you would expect, and you can make your
account private and approve who follows you.

**Message.** One-to-one and group chats, with read receipts and online status you can switch off. One-to-one text is
end-to-end encrypted; the exact scope is under [Privacy and safety](#privacy-and-safety).

**Get things done.** Twenty built-in tools: Learn, Tasks, Notes, Pomodoro, Habits, Money, Shopping, Fitness,
Calculator, Voice Memo, Editor, World Clock, Markdown, Marketplace, Bill Splitter, BMI, Converter, Color Tools, JSON
Formatter and Dice. All of them can be opened by voice. On iPhone, a running Pomodoro, a voice memo being recorded and
an upload in progress show in the Dynamic Island and on the lock screen.

**See how your posts are doing.** Insights shows views, likes, comments, re-echoes and new followers over 7, 30 or 90
days. It shows counts only, never who.

**Use it in your language.** The greeting, the tabs, the prompts and the buttons follow the language you choose, not just
the posts. The code carries 26 languages, but only English and Hindi are offered, because the others have not been
properly translated yet.

**Use it offline.** What you have already loaded stays readable, and what you write offline is queued and sent when the
connection returns. Voice and the assistant need a connection.

Some built features are switched off by default until they are ready: salons, office hours, the year-in-review, quests,
badges, stories and live audio rooms.

## Privacy and safety

The privacy policy is the authority and is in the app and at [downloadecho.com/privacy](https://downloadecho.com/privacy).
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

## FAQ

**Is it free?** The beta is free.

**Which devices?** Android today and iPhone soon. The same code also exports to the web and to a Mac desktop shell, but
the beta download page offers Android only.

**Can I delete everything?** Yes: Settings → Delete account.

**Is the code open?** Yes. It is MIT-licensed and in this repository.

**Something is wrong.** Write to `support@downloadecho.com`. Report a security issue privately, as described in
[SECURITY.md](SECURITY.md).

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

```mermaid
flowchart LR
    APP["<b>EchoX app</b><br/>iOS · Android"] -->|"user's JWT"| SB["<b>Supabase</b><br/>Postgres + row-level security<br/>Auth · Realtime · queues"]
    APP -->|"signed uploads"| WK["<b>Media worker</b><br/>Cloudflare Worker + R2"]
    SB --> FN["<b>Edge functions</b><br/>moderation · voice · assistant · push"]
    FN --> AI["Google Gemini<br/>OpenRouter if Gemini is down"]
```

The database enforces the rules about who can read or write what, slow work runs as retried queue jobs, and a post stays
hidden until moderation passes it. Data access is meant to go through `lib/supabaseEchoApi.ts`, though a handful of
screens (profile editing, account deletion, a chat screen and the sign-up wizard) still import the Supabase client
directly. How it fits together, with a diagram of every major flow, is in the
[architecture](docs/architecture/README.md).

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
| `npm run lint` · `npm run typecheck` · `npm test` | What CI runs on every push and pull request, with `npm run check:page` (the page budget) |
| `npm run probe:flows` | Asserts the real outcome of core flows against a local Supabase stack |
| `npm run audit:backend` | Calls each production RPC for real |
| `npm run i18n:generate` | Fills missing translations from English into `lib/i18n/i18nGenerated.ts` |
| `npm run mac:dev` | Exports the web bundle and opens it in the Electron shell |

### Tests

Vitest runs two projects: `logic` (node, `*.test.ts`) and `ui` (jsdom, `*.test.tsx`, with `react-native` aliased to
`react-native-web`). Tests sit beside the code they cover; guard tests that read source or migrations live in `test/`.
End-to-end flows are Maestro files in `e2e/`, and a pull request that changes app code runs a cold-launch flow on a
release APK in an emulator. More in [docs/testing.md](docs/testing.md).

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
| **[Documentation index](docs/README.md)** | Everything else, including runbooks and design notes |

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
