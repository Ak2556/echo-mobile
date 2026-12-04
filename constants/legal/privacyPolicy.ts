/**
 * Canonical Privacy Policy content (rendered by app/privacy.tsx).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * STATUS: v3.1 — IN FORCE FROM 2026-09-22. Reviewed against the IT Amendment
 * Rules 2026, SPDI Rules 2011 and App Store 5.1.2(i); counsel sign-off still
 * recommended.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * v2.0 described a system Echo does not run. Every correction below was
 * verified against the code, the migrations and the deployed infrastructure:
 *
 *   WAS  "Echo is operated from the United States, and your data is processed
 *        there."
 *   IS   The production Supabase project runs in ap-northeast-1 (Tokyo).
 *
 *   WAS  Sub-processor table listed Supabase for "file storage".
 *   IS   Every uploaded file lives in Cloudflare R2. Cloudflare was absent
 *        from the table entirely, as were Razorpay and RevenueCat.
 *
 *   WAS  No mention of facial images or voice recordings.
 *   IS   verify-identity sends a selfie and the profile photo to Google Gemini
 *        for liveness and same-person inference; voice-command sends raw audio.
 *
 *   WAS  "Echo's main feed is strictly chronological — there is no behavioral
 *        ranking."
 *   IS   There is a ranked feed, a semantic feed, per-user taste vectors and
 *        thinking fingerprints, all built on content embeddings.
 *
 *   WAS  No mention of advertising.
 *   IS   First-party ads are served in the feed.
 *
 *   WAS  "Uploaded media ... purged automatically" on deletion.
 *   IS   Now true. Before the delete-account edge function (2026-08-22) it was
 *        not: deletion never reached R2.
 *
 * OPEN ITEMS FOR COUNSEL
 *   1. ENTITY. All placeholders live in constants/legal/entity.ts.
 *      grep -rn "\[\[" constants/legal/
 *   2. MINIMUM AGE. DECIDED 2026-09-22: 18+ (ageGate.ts + 20260922130000).
 *   5. GOOGLE PAID TERMS. §4 says Google does not use inputs to improve its
 *      products. That is true only while the Gemini API project has billing
 *      linked; on the unpaid tier Google may use inputs and human reviewers
 *      may read them. Keep billing linked or rewrite §4.
 *   3. CROSS-BORDER. Data sits in Japan; AI, analytics and crash reporting are
 *      in the US. Confirm the DPDP transfer position and whether an EU/UK
 *      transfer mechanism is needed for the storefronts Echo will list in.
 *   4. RETENTION. The periods in §9 must match constants/dataRetention.ts.
 */

import {
  ENTITY_NAME,
  ENTITY_ADDRESS,
  GRIEVANCE_OFFICER_NAME,
  GRIEVANCE_OFFICER_EMAIL,
  DPO_EMAIL,
  SUPPORT_EMAIL,
  DSA_EMAIL,
} from './entity';
import { MINIMUM_AGE, ADULT_AGE } from './ageGate';

export const PRIVACY_UPDATED = 'December 4, 2026';
export const PRIVACY_VERSION = '3.4';

export const PRIVACY_POLICY_MD = `# Privacy Policy

**Last updated:** ${PRIVACY_UPDATED} · **Version ${PRIVACY_VERSION}**

This policy explains what ${ENTITY_NAME} ("**EchoX**", "**we**") collects when you use the EchoX app, why, who else sees it, how long we keep it, and what you can do about it.

It is written to be read, not to be survived. If anything here is unclear, ask us at **${SUPPORT_EMAIL}**.

---

## 1. What we collect

**You give us:**

- **Account** — your email address or phone number, a username, a display name, and optionally a bio and profile photo.
- **Date of birth** — collected once, to confirm you meet our minimum age and to determine whether you are a child under the law that applies to you. It is never shown on your profile and no other user can read it.
- **Content** — posts, comments, reactions, bookmarks, direct messages, and any images or video you upload.
- **Voice** — when you use a voice command, the audio you record.
- **Facial images** — only if you apply for a verified badge: a pose-challenge selfie, compared against your profile photo.
- **Mini-app data** — whatever you put into the tools: habits, tasks, notes and expenses.
- **Body and health data** — weight, measurements, meals, water and workouts from the Fitness tool. This is kept **on your device only** unless you allow us to back it up; we ask the first time you save it.
- **Marketplace listings** — items you list, their prices and photos.
- **iOS waiting list** — if you ask us on downloadecho.com to tell you when the iPhone app is ready, your email address, and nothing else. It is used for that one message and is not linked to any account, not used for any other mailing, and not shared. Tell us at **${SUPPORT_EMAIL}** and we delete it; we delete it ourselves once the iPhone app has shipped.

**We generate:**

- **Interest and taste signals** — mathematical representations (embeddings) of the content you write and engage with, used to rank your feed and find related posts.
- **Usage signals** — what you opened and when, for the features you have enabled.
- **Notification timing** — the hours you usually open EchoX and the part of the app you use most, so reminders arrive when you are likely to want them. This is **on by default**; turn it off in **Settings → Privacy → Personalized Notifications** and we delete it. Your first personalized notification also tells you where that switch is.
- **Mood tone** — if you use the daily mood check-in, the mood you tap stays on your phone. If you also choose to share it, we store only a tone (gentle, playful or hype) so notifications match your day. It expires after 36 hours, and we delete it when you turn it off in **Settings → Privacy → Mood-based notification tone**.

**We collect automatically:**

- **Technical data** — device model, operating system version, app version, IP address and coarse timing, for delivery, security and abuse prevention.
- **Crash diagnostics** — stack traces and breadcrumbs when the app fails.
- **Product analytics** — **only if you opt in.** Analytics is off until you accept it.

---

## 2. What we do not collect

We do not collect precise GPS location, calendar, health data from Apple Health or Google Fit, or advertising identifiers. We do not track you across other apps or websites, and we do not buy data about you.

**Contacts.** On Android, EchoX asks for contacts permission for one purpose: to put *its own* entry in your address book, so that "Message on EchoX" appears on a contact card the way it does for other messaging apps. EchoX does not read your contacts, does not upload them, and does not use them to suggest people to follow. The permission covers reading too, because the component that writes EchoX's entry has to check whether it is already there before adding it again.

---

## 3. Why we use it, and on what legal basis

| What | Why | Basis (GDPR / UK GDPR) |
|---|---|---|
| Account, content, messaging | To provide the service you asked for | Contract |
| Date of birth | Age assurance and child protection | Legal obligation; legitimate interests |
| Feed ranking and recommendations | To show you relevant content | Legitimate interests — you can switch to the Latest feed |
| Personalized notification timing | To send reminders at hours you are usually around | Legitimate interests — on by default, off in one tap (Settings → Privacy) |
| Mood-based notification tone | To match the wording of notifications to your day | Consent — asked on your first check-in, off in one tap (Settings → Privacy) |
| AI features | To answer you and act on your instruction | Consent — asked before first use |
| Face verification | To confirm a verified badge is a real person | Consent — you choose to apply |
| Health data backup | Sync across your devices, and coaching | Explicit consent — asked before anything is uploaded |
| Voice commands | To carry out what you said | Consent — you choose to speak |
| Advertising | To fund a free tier | Legitimate interests; never for under-${ADULT_AGE}s |
| Crash diagnostics | To keep the app working | Legitimate interests |
| Product analytics | To understand what to improve | Consent — opt-in only |
| Moderation and safety | To keep the network usable and lawful | Legal obligation; legitimate interests |

Where we rely on consent you can withdraw it at any time; that does not affect processing that already happened.

---

## 4. AI features, and what leaves the app

EchoX's assistant, voice commands, interface and feed translation, content-moderation classification and recommendations are powered by **Google Gemini**. Requests go to Google directly; **OpenRouter** carries them only if Google's service is unavailable.

**We ask before the first time.** The first time you use the assistant, a voice command, a rewrite or coaching, EchoX tells you your input will go to Google and asks your permission. Nothing from those four features is sent if you decline, and you can change your answer in **Settings → Privacy**.

**What that switch does not cover.** Three things use Google's AI whether or not you have allowed those features, because they are part of publishing and reading on EchoX rather than something you ask for: the safety check of what you are about to publish, the embeddings made from what you post (they power recommendations), and, if your content language is not English, the translation of posts shown in your feed. They are listed below.

When you use these features the relevant input leaves EchoX's systems:

| Feature | What is sent |
|---|---|
| Assistant chat | Your message and recent conversation context |
| Voice command | The audio recording |
| Interface translation | The interface strings, not your content |
| Feed translation | The text of posts shown in your feed, when your content language is not English. Not covered by the AI switch |
| Moderation | Text and pictures you are about to publish (posts, profile photos, marketplace listings) and, where video checking is switched on, video. Not covered by the AI switch |
| Verified badge | Your profile photo and your pose-challenge selfie |
| Recommendations | Your content, to produce embeddings. Not covered by the AI switch |
| Rewrites and coaching | The text you ask to rewrite; your mini-app entries for coaching |
| Thinking profile | Your public posts, to summarise how you write |

**We do not sell your data.** What Google does with the requests we send it is set by the terms of the Gemini API plan we use. On a free plan Google may use inputs and responses to improve its products, and human reviewers may read them; on a paid plan it does not. Our plan is currently a free one, and we will update this section when that changes. Providers may retain inputs briefly for abuse monitoring under their own terms.

**Please do not put passwords, payment details or government identifiers into AI prompts.**

**Face verification.** Your selfie is used for one purpose — confirming you are a real, living person who matches your profile photo — and is **deleted as soon as a decision is made**, whether you are approved or not. If your jurisdiction treats facial images as sensitive or biometric data, this processing happens only because you chose to apply for a badge, and you can decline without losing any other feature.

---

## 5. Your feed is ranked

EchoX ranks your feed using your follows, your engagement and the interest signals described in §1. You can switch to **Latest** for a purely chronological feed at any time. We do not make decisions about you that produce legal or similarly significant effects.

---

## 6. Advertising

EchoX shows advertising in the feed. It is **first-party**: we sell placements ourselves and **no third-party advertising network operates inside the app**. Advertisers do not receive your personal data — they get aggregate counts of views and clicks.

**We do not show advertising to anyone under ${ADULT_AGE}**, and we do not profile them for it.

---

## 7. Who else processes your data

| Who | What they do | Where |
|---|---|---|
| Supabase | Database, authentication, realtime | Japan (ap-northeast-1) |
| Cloudflare | Media storage (R2) and the upload edge | Global network |
| Google (Gemini) | Generates AI output; receives AI inputs directly | United States |
| OpenRouter | Fallback route for AI requests when Google is unavailable | United States |
| Razorpay | Payments for advertising purchases | India |
| RevenueCat | Subscription entitlements | United States |
| Apple · Google | App distribution, in-app purchases, push delivery | United States |
| Expo (EAS) | Builds and over-the-air updates | United States |
| Sentry | Crash diagnostics | United States |
| PostHog | Product analytics — only if you opted in | United States |

Each is bound to use your data only to provide their service to us.

---

## 8. Where your data lives, and when it crosses a border

Your account, content and messages are stored in **Japan**. Uploaded media is stored on **Cloudflare's global network**. AI processing, crash diagnostics and analytics happen in the **United States**.

This means your data crosses borders. Where the law requires a transfer mechanism, we rely on the appropriate one — including Standard Contractual Clauses for transfers out of the EU and UK.

---

## 9. How long we keep it

| Category | Retention |
|---|---|
| Account and profile | Until you delete your account |
| Posts, comments, reactions | Until you delete them, or your account |
| Direct messages | Until you delete them. A one-to-one chat is deleted for both people when either of them deletes their account, and a group chat when the person who created it does |
| Uploaded media | Deleted with the owning content or the account |
| Date of birth | Until you delete your account |
| Verification selfie | Deleted the moment a decision is made |
| Voice recordings | Not retained after the command is carried out |
| AI chat history | Until you delete the conversation, or your account |
| Push tokens | Until you disable push, or delete your account |
| Mood tone (if shared) | 36 hours, or until you turn sharing off |
| Crash diagnostics | About 90 days |
| Product analytics | Deleted within 30 days of an account-deletion request |

Backups roll off within 30 days.

---

## 10. Deleting your account

**Settings → Danger Zone → Delete Account.** This removes your profile, posts, comments, reactions, bookmarks, direct messages, AI history, mini-app data, push tokens and authentication record — **and every file you have uploaded**, including avatars, post images, message attachments and marketplace photos.

We keep only what we are legally required to keep, and content others have already lawfully re-shared cannot be recalled.

---

## 11. Children

EchoX is for adults. You must be at least **${MINIMUM_AGE}** to use it. We ask for your date of birth at sign-up and enforce the minimum on our servers. India's Digital Personal Data Protection Act, 2023 treats anyone under ${ADULT_AGE} as a child whose data may be processed only with verifiable parental consent; we do not collect that consent, so we do not admit anyone under ${ADULT_AGE}.

If you believe someone under ${MINIMUM_AGE} has an account, tell us at **${SUPPORT_EMAIL}** and we will close it and delete its data. Our **Child Safety Standards** (Settings → About) explain how we handle child sexual abuse and exploitation.

---

## 12. Your rights

Wherever you live you can, in the app: edit your profile, delete any post, comment or message, clear your AI history, turn analytics off, turn personalised notifications off, withdraw AI consent, stop backing up health data (which deletes our copy), and delete your account.

Depending on your jurisdiction you also have rights to **access, correct, erase, restrict, port or object to** processing, and to **withdraw consent**. Under India's DPDP Act you additionally have the right to **nominate** someone to exercise your rights if you die or become incapacitated, and the right to a **grievance redressal** process.

**We do not sell or share personal information** as those terms are defined under the CCPA/CPRA.

To exercise a right, email **${DPO_EMAIL}** with "Privacy request" in the subject. We respond within the period the applicable law requires. You may also complain to your data-protection authority.

---

## 13. Grievance redressal (India)

> **Grievance Officer:** ${GRIEVANCE_OFFICER_NAME}
> **Email:** ${GRIEVANCE_OFFICER_EMAIL}
> **Address:** ${ENTITY_ADDRESS}

We acknowledge complaints within **24 hours** and resolve them within **7 days**. Complaints asking us to remove unlawful content are resolved within **36 hours**. Where content shows you nude or in a sexual act, impersonates you, or is an altered or morphed image of you, we act within **2 hours** of your complaint: report it in the app as **Intimate images of me shared without consent** or **Impersonation**, and the post is hidden immediately while we review it. Lawful orders from a court or the appropriate Government are acted on within **3 hours**.

---

## 14. Security

All traffic uses HTTPS. Row-level security in the database restricts every query to the rows you are allowed to see, and private message attachments are served only to participants in that conversation. Sign-in is passwordless by default — a one-time code sent to your verified email or phone.

**One-to-one messages can be end-to-end encrypted.** When you and the person you are talking to both use a current version of EchoX, text messages, shared links, contacts and shared posts are encrypted on your device with keys that never leave it. EchoX cannot read the messages it stores, and cannot hand them to anyone. A lock appears on every message that is end-to-end encrypted, and in the conversation header.

One limit to know about: your device gets the other person's encryption keys from EchoX's own server, and EchoX does not yet let you compare keys with them to check they are genuine. So this protects your messages from anyone who reads EchoX's stored data, including our staff and anyone who breaches our servers, but not from a server that has been compromised or compelled to add a key of its own to your future messages.

This does not cover: photos and voice messages, group chats, messages sent before this feature, or messages to someone on an older version of the app. Those are encrypted in transit and at rest with keys EchoX holds, so EchoX can technically access them. Who you message, when, and how often is also visible to EchoX. If you report an end-to-end encrypted message, your device sends that message and up to five messages before it to our moderators; nothing else in the conversation is disclosed.

No system is perfectly secure. If you think your account is compromised, email **${SUPPORT_EMAIL}** and we will revoke active sessions.

---

## 15. On-device storage

Theme, accent colour, font size, onboarding state, cached translations and your analytics choice are stored on your device. They are not cookies, they never leave the device, and uninstalling clears them.

---

## 16. EU Digital Services Act

If you report content we tell you the outcome (**Settings → My Reports**), and you can appeal a moderation decision for human review (**Settings → Appeals**, Art. 20). Our recommender system and the option of a non-personalised **Latest** feed are described in §5. Contact **${DSA_EMAIL}**.

---

## 17. Language

This policy is published in English and other languages, including languages listed in the **Eighth Schedule to the Constitution of India**. The English version is authoritative; translations are for your convenience.

---

## 18. Changes

We may update this policy. For material changes we will tell you in the app and update the version and date above, and where the law requires it we will ask for your consent again.

---

## 19. Contact

**Privacy and data rights:** ${DPO_EMAIL}
**General:** ${SUPPORT_EMAIL}
**Grievances (India):** ${GRIEVANCE_OFFICER_EMAIL}
**EU Digital Services Act:** ${DSA_EMAIL}

${ENTITY_NAME}
${ENTITY_ADDRESS}
`;
