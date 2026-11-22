# Decisions log

Each decision: context → choice → why. Newest at the bottom. "Revisit" marks things to check before go-live.

## D-001 · Scaffold fresh (M0)

No `funnel-aether-frontend` checkout was in the workspace, so the app is scaffolded fresh with `create-next-app@16.4.2`. The persona switcher is therefore never carried over; seeded demo accounts arrive in M1/M11. The backend repo (`1billionco/funnel-aether-backend`) will be read for porting in M2–M4, never deployed.

## D-002 · Package manager: pnpm, Node 22

Fast installs and a strict dependency graph. `packageManager` is pinned in `package.json`; Netlify builds on Node 22 (`netlify.toml`).

## D-003 · shadcn/ui components written by hand

The shadcn registry (`ui.shadcn.com`) was unreachable from the build sandbox. The components follow the shadcn pattern exactly (copy-in source on the `radix-ui` package, `cva`, `cn`, `components.json` present), so the CLI can be used later without conflict. Each component is restyled to the §7 tokens.

## D-004 · Contrast-safe token variants

The spec palette was checked against WCAG 2.1 AA:

- Signal amber `#D97706` on white is 3.19:1, which fails for text. Amber **fills** carry ink text (5.61:1). Amber **text** uses `--amber-ink` (`#92400E` light, `#F59E0B` dark).
- Teal `#0F766E` as text on the dark surface is 3.39:1, which fails. Dark mode adds `--primary-fg: #2DD4BF` for teal text and links; buttons keep the brand teal fill with white text (5.47:1).
- Approve-green text on its own 10% tint is just under 4.5:1. Light mode uses `--approve-fg: #166534` for text; the fill stays `#15803D`.
- Dark-mode status text uses lighter variants (`#4ADE80`, `#F97066`, `#8DA2FB`).
  axe runs in Playwright on `/dev/ui` in both themes (`tests/e2e/design-system.spec.ts`).

## D-005 · `cacheComponents` off

Next 16's scaffold enables `cacheComponents`. Almost every app route is per-tenant and dynamic, and §7.3 requires Lite mode to be decided server-side in the root layout from cookies and headers. Under `cacheComponents`, that read would need Suspense boundaries around the whole document. Turning it off keeps the boring, conventional model. Revisit for marketing pages in M8 if Lighthouse needs it.

## D-006 · CSP baseline without nonces

As §9 allows, the CSP is static (set in `next.config.ts`, built by `lib/security/csp.ts`). Next.js emits inline bootstrap scripts, so `script-src` includes `'unsafe-inline'`; Next's own CSP guide confirms this for the no-nonce setup. Nonces would force dynamic rendering everywhere. `connect-src` only lists hosts actually configured (Supabase REST and Realtime, PostHog when keyed, Sentry when keyed). `frame-ancestors 'none'` plus `X-Frame-Options: DENY` apply everywhere except `/f/*`, which gets `frame-ancestors *` for embedding. **Revisit in M9:** consider SRI or nonces for app routes.

## D-007 · Generation deadline is configurable

Netlify's synchronous-function limit couldn't be confirmed from the sandbox (docs host unreachable), and secondary sources disagree (10s vs 60s). The spec's 25s abort is therefore `GENERATION_DEADLINE_MS` (default 25000). Joshua confirms the real limit on his plan (see GO_LIVE), and we set the deadline about 5s under it. **Revisit at M3.**

## D-008 · DB tests on the Supabase CLI local stack

Docker is available, so RLS and integration tests run against `supabase start` (light profile: studio, edge-runtime, logflare, vector, imgproxy, supavisor, postgres-meta and mailpit excluded). `tests/db/helpers.ts` refuses any non-local host unless `ALLOW_REMOTE_TEST_DB=1` is set for a dedicated test project, so tests can never hit production. CI runs the same stack.

## D-009 · `/dev/ui` hidden in production

Gated on `NEXT_PUBLIC_APP_ENV`, which is inlined at build from Netlify's `CONTEXT`. The page shows on deploy previews and branch deploys and returns 404 on production.

## D-010 · Playwright pinned to 1.56.1

That version matches the pre-installed Chromium (revision 1194) in the build sandbox. CI installs its own browser with `playwright install --with-deps chromium`.

## D-011 · Brand fonts via `next/font/google`

Fraunces, Geist and Geist Mono are self-hosted at build time by `next/font`, so there are no runtime requests to Google and `font-src 'self'` holds. In Lite mode (M1) the font CSS variables are not attached to `<html>`, so the browser never downloads them and the system stack applies.

## D-012 · What the backend repo actually contains (M0 review)

`1billionco/funnel-aether-backend` (`main` and `branding-for-funnel-aether-79d7d` are identical, about 970 lines of Python) contains **only the brand-voice service**: profile and document models, chunking, retrieval, and the training-quality score (type diversity 40 + required types 20 + chunk volume 30 + document count 10, capped at 100). It does **not** contain the heuristic lead scoring, the analytics guardrail definitions, the brand-alignment output score, or the Sarah/Chinedu seed data that §0 lists. Brand voice will be ported in M2. Unless Joshua supplies the originals, the rest is built fresh from the spec (§6.4, §8, §10, §11 and Appendix A personas), with the formulas recorded here.

## D-013 · CI runners pinned to `ubuntu-24.04`

`ubuntu-latest` moved to Ubuntu 26 on 19 Oct 2026, and `playwright install --with-deps` for the pinned Playwright 1.56 failed there. The runners are pinned to 24.04 until Playwright is upgraded (do that together with the sandbox browser, D-010).

## D-014 · Invite gating enforced in `create_organization` (M1)

Invite codes are checked when the user creates a business, inside the `create_organization` RPC, which locks the invite row and redeems it atomically. They aren't checked at account creation. This covers Google OAuth (no form to check): the code is stored in an httpOnly cookie before the redirect and passed to the RPC during onboarding. An un-invited account can exist, but it can't create an org, which is the thing that consumes resources. A Supabase "before user created" hook was considered and rejected for now: it needs per-environment dashboard setup and would add a second place to keep in sync. The RPC also enforces sign-up mode (`open | invite | closed`), the `max_orgs` cap and one owned org per user (founder admins exempt).

## D-015 · Column-level grants for server-owned fields (M1)

RLS decides which rows a member can touch; column grants decide which fields. Users can't write `organizations.plan`, `market_locked`, `onboarding_completed_at`, `brands.training_quality_score` / counts, or `profiles.is_founder_admin`, even on their own rows. Those change only through SECURITY DEFINER RPCs or the service role. Tests cover it (`tests/db/tenancy.test.ts`).

## D-016 · URL shape `/{org-slug}/…` with reserved slugs (M1)

Following the spec's `/(app)/[org]` layout, app URLs sit at the root (`/hartley-co/today`). Static routes win over the dynamic segment, and a reserved-slug list in SQL (`private.is_reserved_slug`) stops an org taking `admin`, `sign-in`, `f`, `api` and so on. A missing org and a forbidden org both return 404, so URLs don't reveal which slugs exist.

## D-017 · Lite mode decision and fonts (M1)

Lite mode is decided server-side in the root layout: explicit cookie (`fa_lite` = `1` or `0`), else the `Save-Data: on` header. NG orgs have `lite_mode_default = true`, which sets the cookie on first sign-in or onboarding if the user hasn't chosen. `navigator.connection` only _suggests_ switching (a banner). Fonts use `preload: false` so Lite mode, which doesn't attach the font CSS variables, downloads no font files. The cost is a brief font swap on first paint in full mode. Reading cookies in the root layout makes every route dynamic; that is acceptable because nearly every route is per-user anyway (D-005).

## D-018 · Rate limits: Postgres token bucket, test bypass (M1)

`rate_limit_take()` is service-role only. Auth attempts are limited per IP hash (10 per 10 minutes) and per email (5 per 15 minutes). The e2e suite signs everyone in from one IP, so `RATE_LIMIT_BYPASS=1` disables limits **only when the build isn't production** (`NEXT_PUBLIC_APP_ENV` is inlined from Netlify's `CONTEXT`). A unit test covers the guard.

## D-019 · Post-sign-in routing (M1)

A Server Action that redirects to a Route Handler leaves the client router stuck on the handler URL. The landing page is therefore computed inside the sign-in action and the email/OAuth callback (`afterSignIn`), which also mirrors `FOUNDER_ADMIN_EMAILS` into the profile flag and applies the org's Lite default. `/auth/continue` is a plain page that redirects.

## D-020 · Deferred from M1

Team invitations (Advanced plan seats) and the ⌘K command palette are deferred to later milestones; Settings shows the seat count, and the top bar has a Create button. Data export and org deletion (Settings → Data & privacy) are deferred to M9 with an interim "email the founder" note.

## D-021 · Job runner: background function or `after()` (M2)

`dispatchJob()` writes a `jobs` row, then either POSTs the job ID to `/.netlify/functions/run-job-background` with the shared secret (when `JOB_RUNNER=netlify`), or runs it with `next/server` `after()` within the route's time limit. Inline is the default locally, in CI, and on a Netlify plan without Background Functions. Payloads hold IDs only. Set `JOB_RUNNER=netlify` once the `probe-background` check passes. Document processing for typical uploads (a few pages) finishes well inside the inline limit.

## D-022 · MMR diversity uses word overlap, not vectors (M2)

Retrieval asks Postgres for the 20 most similar chunks (`match_brand_chunks`, pgvector 0.8 iterative HNSW scan so the brand and model filter still returns k rows), then picks 6 with maximal marginal relevance. Relevance is the DB cosine similarity; redundancy is Jaccard word overlap between chunks. That avoids sending 20 × 1024 floats back on every request (about 70–90 ms per round trip from Netlify's US region to London). Revisit if retrieved samples look repetitive.

## D-023 · Onboarding brand summary isn't charged credits (M2)

The summary is a one-off onboarding step on the fast model, and the credit ledger arrives in M3. It is logged in `usage_events` (`feature = brand_summary`, `router_reason = onboarding_fast`), so it counts in cost telemetry, but no credits are deducted. Content generation (M3) is metered.

## D-024 · `model_prices` seeded from Anthropic's published rates (M2)

The spec says prices are never hard-coded and Joshua fills them in. The table is seeded with Anthropic's published October 2026 rates (Haiku 5.5: $0.10 / $0.50; Sonnet 5.5: $2 / $10, cache read $0.20). Where a cache price isn't published, it's derived from the documented 0.1× read and 1.25× write multipliers. Every seeded row has `verified_at = NULL` until Joshua confirms it. Voyage's price is left NULL (cost recorded as 0) for Joshua to fill in. **Note for the credit economics:** Haiku 5.5 is roughly 10× cheaper than the spec's planning assumption, so most fast generations will hit the 0.25-credit minimum.

## D-025 · Model request profiles (M2)

The LLM request shape is chosen per model family (`lib/ai/anthropic.ts` `modelProfile`). On Haiku 5.5 thinking is off and effort is low (short marketing copy doesn't benefit from it). Sonnet 5.5 uses `thinking: between_tools` (its supported way to turn thinking off) at medium effort, plus Anthropic's server-side refusal fallback (`fallbacks: "default"`), which reruns a declined request on another model inside the same call. No sampling parameters are sent (the API rejects `temperature` since 21 Oct 2026). Prompt caching markers go on the stable brand block only when it is at least 512 tokens, the minimum for current models.

## D-026 · Brand-match score designed fresh (M3)

The backend's alignment scorer wasn't in the repo (D-012), so `lib/ai/quality.ts` implements §6.4 directly:

- **Similarity (up to 70 points):** half from the cosine similarity to the brand centroid, half from the best match among the 3 nearest chunks. Raw similarity is normalised per embedder (mock 0.02–0.40, Voyage 0.30–0.80).
- **Call to action:** +15.
- **Fits the channel's length limit:** +10.
- **Uses a favourite phrase:** +5.
- **Penalties:** −15 per avoided word (capped at −30) and −5 for American spelling in UK orgs.
- **No samples yet:** a neutral 40 replaces the similarity part.

The top 3 reasons, problems first, show as a chip. **Revisit** the Voyage normalisation range against real data in the beta.

## D-027 · Monthly credits top up, packs carry over (M3)

At each new period the balance is topped up to the plan allowance (`greatest(0, allowance − balance)`). Unused monthly credits don't accumulate, but anything above the allowance (future NG credit packs) is kept. Free periods roll monthly from org creation. The grant happens in `create_organization`'s onboarding step and lazily inside `reserve_generation`, so it never depends on a scheduled job firing.

## D-028 · Budget breach pauses the day; the kill switch is manual (M3)

`reserve_generation` treats the global daily budget as a pause for that UTC day ("capacity paused for today"). It records `breached_at` and a `budget_breached` event the first time. The persistent `ai_kill_switch` is only flipped by a human in `/admin`. Emailing Joshua on breach waits for M5 (Resend); until then it's an event plus a server log line, shown in admin.

## D-029 · Escalation only when time allows (M3)

Streamed short outputs escalate to the smart model on a low brand match (< 60) only if more than 12 s remain before the deadline. The escalation is a second reservation and a new version with `router_reason = low_brand_match`. Long-form types already route to the smart model on paid plans. A regenerate-with-feedback after a fast attempt routes to smart (`regen_after_fast`). Free plans never reach the smart model (exhaustively unit-tested).

## D-030 · Output contract: streamed body, then a META block (M3)

Variants are separated by `===VARIANT===`, followed by `===META===` and JSON (title, subject, preheader, hashtags, cta, flags). Only the text before META streams to the user; the parser tolerates code fences and missing or broken JSON. That gives a streamed body plus structured fields in one call, without needing structured-output mode on a streaming request. Model flags merge with a rule-based detector (scarcity, testimonials, regulated claims, avoided words).

## D-031 · Draft writes go through the server (M3)

Members can read drafts, versions, audit and ledger under RLS; all writes use the service role via `withOrg` after an app-level role check. Owners and editors can create, edit and regenerate; reviewers can approve, reject, schedule and mark as posted. That keeps server-owned fields (credits, model, scores) safe without per-column grants on a busy table.

## D-032 · Undo is a server action, not a delayed commit (M3)

Approve and reject happen immediately, so nothing is lost if the tab closes. The toast's Undo calls `undoDecision`, which works for the same user within 10 minutes and is audited as `undo`.

## D-033 · Auth redirects use the public host, not `request.url` (post-M3 fix)

On Netlify (and under `next start`), `request.url` in a Route Handler can carry an internal or deploy-specific host. The email-link callback set the session cookie on the public host, then redirected to that other host, so people landed back on sign-in. Redirects now use `requestOrigin()` (x-forwarded-host, then Host). If a link is opened in a different browser from the one that asked for it (no PKCE verifier cookie), Supabase has still confirmed the email, so the callback says so and asks the visitor to sign in. The `token_hash` email template is optional: it makes links work across browsers and devices too.

## D-034 · Invite checks and org creation are service-role only (security audit)

Invite codes are chosen by people, so they can be guessed. Database functions callable with the public anon key can't be rate-limited per caller (a failed call rolls back any counter), so `check_invite_code` and `create_organization(p_user, …)` are now service-role only, called by the server after per-IP and per-user token buckets. AI calls that aren't charged as credits (brand summary) go through `ai_spend_gate` and `record_ai_spend`, so the kill switch and global budget cover every model call. Full findings are in `docs/SECURITY_AUDIT.md`.

## D-035 · Lead scoring heuristic (M4)

The old backend never built lead scoring, so the factors come from spec §8: source (form 25, manual 15, import 10), completeness (email 8, phone 7, message 7, company 3), engagement (clicks and replies 8 each, form resubmission 6, opens 1 each since they're indicative; capped at 25), recency (≤7 days 15, ≤30 days 8, ≤90 days 3) and consent (email 8, WhatsApp 2). Bands: hot ≥ 70, warm 40–69, cold < 40. Calibrated so a form lead from this week who left a way to reach them, said what they need and agreed to marketing is hot; without the message they're warm. Each score stores its top three reasons plus one "what would raise it" hint. Scores are recomputed on capture and engagement; custom weights (Advanced) come later.

## D-036 · Every plan sees lead scores (M4)

Scoring is a cheap heuristic and is central to the Convert phase and to Today's "New hot leads", so all plans see bands and reasons. The `lead_scoring` entitlement (Growth+) gates score analytics in M6 (§5: "12 months + lead scoring" sits in the analytics row).

## D-037 · A full contact list refuses new form sign-ups politely (M4)

`capture_lead` enforces the plan's contact limit atomically (it locks the org row). When the list is full, a new visitor sees "can't take new enquiries right now" (plus the WhatsApp button if set) and nothing is stored; someone already on the list can still resubmit. The owner sees an amber banner on Leads (a human needs to act) and a `contact_limit_reached` event is recorded for the admin.

## D-038 · Lead writes go through the server; consent only moves forwards (M4)

As with drafts (D-031), members read leads, forms and timelines under RLS, and all writes use the service role after a role check (owners and editors; reviewers read only). Consent is set only by the form (with the exact sentence and a timestamp, enforced by a check constraint), an import the owner confirms, or a resubmission that ticks the box; a resubmission without the box never withdraws it. Deleting a lead is a real erasure (row and timeline), recorded in `admin_audit`.

## D-039 · CSV imports: consent only when confirmed, file deleted after (M4)

The browser uploads to a private `lead-imports` bucket with a signed URL; a background job parses common header names, merges by email in batches of 500 inside one SQL function, rescores and deletes the file whether or not the import succeeded. Imported leads have no marketing consent unless the owner ticks "Everyone on this list agreed…", which is recorded as the consent text with their email and the date. Exports neutralise spreadsheet formulas (cells starting = + - @).

## D-040 · Lead detail is a page, not a drawer (M4)

A page gives a deep link (Today and campaign stats link to it), works without JavaScript and is easier at 360px. The spec's drawer is a desktop affordance we can add later over the same page.

## D-041 · Public form: Server Action, honeypot, limited colours (M4)

`/f/[slug]` works without JavaScript (Server Action with progressive enhancement), keeps UTM and `ref` parameters for attribution, uses a hidden honeypot field (bots get a fake "thank you") plus the per-IP rate limit, and is embeddable (CSP allows framing on `/f/*` only). Form colours come from six presets that all keep white button text at WCAG AA contrast. QR codes encode `?ref=qr` so scans show up as their own source.

## D-042 · Demo businesses are seeded by a script, never in production (M4)

`pnpm seed:demo` creates Hartley & Co. Advisory (Sarah, UK, Growth) and Chinedu Electronics & Home (Chinedu, NG, Free, Lite) with brand profiles, processed samples, drafts in mixed states, scored leads and a form. It refuses any database except the local stack, or a preview project named explicitly with `--remote-preview` and `DEMO_SEED_TARGET`. Demo orgs are `is_demo`, so they always use the mock AI.

## D-043 · Campaign enrolment is a snapshot at activation (M5)

Starting a campaign enrols everyone in the audience who can be emailed at that moment; people who arrive later can be added from their lead page ("Add to a live campaign"). Automatic enrolment of future leads is a later option. It changes who gets emailed without a fresh human decision, so it needs its own approval step.

## D-044 · What guarantees a human approved every email (M5)

A campaign starts only when every step's draft is approved; approved drafts can't be edited, so what was approved is exactly what is sent. Starting it is recorded in `approval_events` (`send`) for each step. The dispatcher also refuses (marks `skipped`) any send whose draft isn't approved. Consent is re-checked at send time inside the claim (`claim_due_sends`), so an unsubscribe, bounce or complaint stops the next email immediately.

## D-045 · Our own click tracking; no open pixel (M5)

Links are rewritten to `/r/{send}/{n}`, which only redirects to links stored with that send (not an open redirect), records a `clicked` event and raises the lead's score. We add no tracking pixel; if Resend reports opens, they're stored and labelled "indicative" (spec §8, ICO guidance on pixels).

## D-046 · Unsubscribe by a random token; one click (M5)

Each lead has a random `unsubscribe_token`. The footer link opens a page with a single "Unsubscribe" button (so link-scanning email security tools can't unsubscribe someone by pre-fetching), and `List-Unsubscribe` + `List-Unsubscribe-Post: One-Click` point to a POST endpoint that unsubscribes immediately (RFC 8058).

## D-047 · Sending limits and auto-pause (M5)

All tenants send from `hello@EMAIL_FROM_DOMAIN` with the business as the display name and the owner as reply-to. Limits, all enforced inside the atomic claim: a global daily and monthly cap (admin-editable, default 80/day and 2,500/month, to be set below the Resend plan's limits; we couldn't check Resend's current limits from the build environment), the plan's monthly sends per org (Free: 100), and a global pause. A spam complaint, or a bounce rate over 5% with at least 20 sends in 30 days, pauses that business's sending until the founder resumes it in `/admin`.

## D-048 · Free plan channels are not yet restricted to one (M5)

Spec §5 says Free gets one channel (email or WhatsApp assets). Enforcing that would remove WhatsApp click-to-chat from Nigerian free users or email from UK ones mid-beta, so for the validation build Free keeps both, with email capped at 100 sends a month, 1 active campaign and 2 steps. Revisit at the pricing go/no-go (flagged for Joshua).

## D-049 · Resend over REST, verified against the official SDK (M5)

No SDK dependency: `POST https://api.resend.com/emails` with `reply_to`, `headers`, `tags` and an `Idempotency-Key` (the send id, so retries can't double-send). Field names and the webhook format (Standard Webhooks / Svix headers; `email.bounced` carries `bounce.type`, events carry `data.email_id`) were checked against the published `resend` npm package (6.34.1), since resend.com wasn't reachable from the build environment.

## D-050 · The weekly summary is written from the numbers, not by an LLM (M6)

The Analyse phase's "plain-language weekly summary" is a template over the week's counts ("This week you captured 7 leads (2 hot), approved 4 drafts…"), plus anomaly flags with a suggested next step (leads down ≥ 40% on a base of 5+, bounces > 3% or unsubscribes > 2% of 20+ sends, approvals stopping). It can't invent a statistic (CLAUDE.md), costs nothing per org per week, and is fully unit-tested. An AI-written commentary can be layered on later through the normal credit and approval flow.

## D-051 · Guardrail cost tiles are AI-only, in pounds at a rate you set (M6)

Cost per active user is AI spend from `usage_events` over 30 days ÷ businesses active in 30 days; infrastructure isn't measurable per user, so the tile says "AI only". Targets are in pounds, but no exchange rate is assumed: until you enter £ per $ in `/admin`, tiles show dollars with status "No data". Demo businesses are excluded from every number. Paid churn uses `subscription_cancelled` events ÷ (paying now + cancelled this month); it becomes meaningful once billing (M7) emits those events. AI support deflection shows "not yet instrumented", as the spec allows.

## D-052 · Analytics entitlements (M6)

Free sees 7 days; Growth and Advanced choose 7, 30 or 90 days (`analytics_days`). The score breakdown is Growth+ (`lead_scoring`, D-036) and the source-by-source attribution table is Advanced (`attribution`, "attribution-lite" in §5); both show a gentle "see plans" line instead. Lite mode replaces the chart with sentences and CSS bars. Chart colours are three categorical tokens (`--chart-1..3`), validated for colour-blind separation in light and dark, with a legend and a table view so colour is never the only cue.

## D-053 · NPS on Today at day 7 and day 30 (M6)

The prompt (0–10 plus an optional reason) appears on Today once the user is 7 and then 30 days past sign-up, and stops once they answer or press "Not now" after that milestone (recorded as `feedback` or an `nps_dismissed` event). If day 7 was missed, only the latest due milestone is asked.

## D-054 · Every wait shows a signal (Phase 1)

Each app section has a `loading.tsx` skeleton, so Next can prefetch it and show it the moment you click; a thin top bar runs from click until the new URL commits, and nav links show a pulsing dot while their page loads. Submit buttons show a spinner and block repeat clicks automatically while their form is sending (`useFormStatus`), or via `loading` for buttons driven by a transition. Errors land on a friendly screen with "Try again", a way back to Today and a reference code, never a blank page. Motion respects `prefers-reduced-motion`.

## D-055 · The org check runs alongside the auth check (Phase 1)

`requireOrg` reads the org (with its memberships embedded) in parallel with `auth.getUser()` rather than after it. Safe because the database verifies the same JWT itself under RLS: a bad or expired token returns no row, and the role is still taken only from the membership matching the verified user id. With functions in the US and the database in London (~80 ms per round trip), this and parallelising Today's queries took Today from 6 sequential database waits to 2.

## D-056 · Count in SQL, not in JavaScript (Phase 1)

Campaign totals (`campaign_stats`), the analytics hot/warm/cold split (added to `org_lead_breakdown`) and the admin router blend are now counted in the database instead of fetching up to 10,000–20,000 rows to count them in the app. Both functions are security invoker, so RLS still applies (covered by DB tests). Campaign activation still enrols up to 10,000 people per run; that equals the largest plan's contact limit, so it isn't a real cap today. Revisit if a plan ever allows more.

## D-057 · Smaller pages: one file per UI primitive, no Supabase or zod in the browser (Phase 1)

`components/ui/primitives.tsx` was one client module re-exporting eleven Radix primitives, and the root layout imported it for the tooltip provider, so every page shipped all of them. Each primitive is now its own file, and each tooltip brings its own provider. Browser uploads use a 30-line `fetch` that mirrors storage-js `uploadToSignedUrl` (v2.118) instead of the 66 KB Supabase client, and constants that client components need (`TONE_SLIDERS`, `DELAY_OPTIONS`) moved to zod-free modules.

## D-058 · Removed misleading or duplicate status (Phase 1)

The "Gemini fallback" service status is gone: no Gemini provider exists yet, so showing it "live" when a key was set was wrong. The admin header no longer repeats a 7-day router blend; the guardrail tile (30 days, with a target and status) is the one source.

## D-059 · TikTok is a caption plus a filmable script (Phase 2, tester feedback)

TikTok is video-first, so a caption alone isn't much use. A TikTok draft is a short caption (3–5 hashtags) followed by "Video script:" and a 15–30 second shot list the owner can film on a phone: a hook, 3–5 scenes with on-screen text, and a call to action. The prompt forbids music or trend names and any claims about views or reach (CLAUDE.md: never invent statistics). The preview shows the caption on a phone-shaped card and the script as "What to film". It's a `social_post` on the new `tiktok` channel (migration `20261030000100_tiktok_channel.sql`). Like every channel, we never post it: you approve it, then copy it into TikTok yourself.

## D-060 · One brief, several channels: one draft each, up to four (Phase 2, tester feedback)

"Where will it go?" is now a pick-several list for posts and messages (Instagram, Facebook, TikTok, LinkedIn, X, WhatsApp, Email). Each picked channel is its own request through the unchanged pipeline: it reserves its own credits, gets routed (free plan → fast model), writes its own `usage_events`, emits its own events and lands in Review as its own draft needing approval. Nothing is batched past the safety checks. Requests run in parallel so the wait is that of the slowest channel, and each stays within the function time limit. The estimate is the sum across channels. Picking a second channel drops "versions" to 1 each, so credits don't quietly multiply. The limit is four channels at once, which keeps Review manageable. On plans with a daily draft limit (Free: 5), the screen shows how many are left today and won't let you pick more channels than that. Long-form types (landing page, SEO brief) stay single-channel.

## D-061 · Credit packs for Nigerian businesses on every plan (M7)

Spec §5 describes NG credit packs as pay-as-you-go for Chinedu, a cash-flow-sensitive micro-retailer who is most likely on Free. So packs are on sale to every NG business (`canBuyPacks`: market NG + `credit_packs`, now on Free too), not just Growth+. UK businesses don't see packs (Paystack is NG-only). Pack credits are tracked separately (`pack_balance_milli`): the monthly allowance is spent first, and the monthly top-up only refills the allowance part, so credits someone paid for are never absorbed by the next month's grant (the plain D-027 top-up would have done exactly that). Prices live in `app_settings.credit_pack_prices_ngn`, set by the founder in `/admin`; an unpriced pack shows "Coming soon" and can't be bought.

## D-062 · A fake checkout for local testing that can't run on a hosted site (M7)

With no payment keys, the billing page says payments aren't on yet. For local development and the e2e suite, `BILLING_MOCK=1` turns on an in-app "test checkout" that completes through the same `processBillingEvent` path as a real webhook. Because it grants paid plans, it only works when **both** `BILLING_MOCK=1` and the Supabase URL is local (127.0.0.1/localhost). Set by mistake on Netlify, it does nothing. The test checkout page and its actions are owner-only and refuse to run otherwise.

## D-063 · Plans change only on signed webhooks, processed exactly once (M7)

Checkout redirects never change anything; the success page says "waiting for the provider to confirm" until the webhook lands. Stripe webhooks are verified with HMAC-SHA256 over `t.body` and a 5-minute tolerance; Paystack's with HMAC-SHA512 of the body with the secret key. Both were checked against official sources (the `stripe` npm package 23.0.1 / API `2026-09-30.endive`, and Paystack's OpenAPI spec and dev CLI), since their docs weren't reachable from the build environment. Each event is recorded in `billing_events` by provider event id (Paystack has none, so the body's hash), then claimed, so retries and concurrent deliveries are processed once. A webhook can only complete a checkout we created (`billing_checkouts`), for that checkout's org and provider; credit packs are credited in one locked SQL function that checks the amount and currency. Problems retrying won't fix (unknown checkout, wrong amount, double subscription) are recorded and shown in `/admin` → Billing; transient errors return 500 so the provider retries. Stripe counts as configured only when the webhook secret is set as well, so payments can't be taken that would never switch a plan on.

## D-064 · Failed payments: dunning email, features stay on, plan ends after 14 days (M7)

On a failed renewal the subscription goes `past_due`, the owner gets an email (with the provider's invoice link when there is one) and an amber banner on Plan & credits, and paid features keep working while the provider retries. The plan ends when the provider cancels. As a safety net, a daily job ends any plan that's been past due for 14 days from the **first** failure; retries don't reset the clock. Without it, a Paystack subscription left in "attention" could stay paid for free. Ending returns the business to Free (nothing is deleted) and emails the owner. A later successful payment restores the plan as a normal renewal.

## D-065 · Changing or cancelling plans (M7)

UK: switching Growth ↔ Advanced, updating the card and cancelling all happen in Stripe's customer portal; a plan switch takes effect when Stripe's `customer.subscription.updated` arrives. NG: Paystack has no plan switching, so the owner cancels in Paystack's manage page and picks the new plan when the current one ends. While a paid subscription is live, new checkouts are blocked; a second paid subscription (e.g. two tabs) is still honoured but flagged in `/admin` for a refund. Leftover credits stay after a downgrade (top-up model, D-027), and limits like contacts apply to new additions, not existing data.

## D-066 · Payment providers without SDKs (M7)

Stripe and Paystack are called over REST with `fetch` (as with Resend, D-049). Each provider module exposes the same operations: start a checkout, open billing management, verify a webhook, and normalise its events into one `BillingEvent` type. All decisions about orgs, plans and credits are made once, in `lib/billing/apply.ts`. Adding a provider means adding a module and a branch in `mode.ts`/`checkout.ts`. This replaces the empty `PaymentProvider` interface stub from M0.

## D-067 · Plan changes can't be used to refill credits (M7, from review)

`apply_plan_change` handles credits by the kind of change, not by restarting the period:

- **Free → paid, or back to Free:** a new period starts and the allowance part is topped up.
- **Paid → paid upgrade (e.g. Growth → Advanced in the Stripe portal):** adds the allowance difference once per period. Switching back and forth can't refill the balance.
- **Downgrade, or the same plan:** no credit change.

Renewal payments keep the subscription active but don't grant credits themselves. The monthly allowance arrives once, when the period rolls over, so a renewal webhook arriving after the lazy roll can't double it.

Each subscription row is keyed to the checkout that created it (`subscriptions.checkout_id`, unique). Paystack's near-simultaneous `charge.success` and `subscription.create` therefore land on one row instead of leaving a "ghost" live subscription that would block the downgrade on cancellation.

A Paystack renewal that matches more than one of an owner's businesses (they share a customer code) is recorded for review instead of guessed.

Stripe checkout is card-only, since delayed methods such as Bacs would need async handling, and `checkout.session.async_payment_succeeded` is handled as well.

## D-068 · Test-mode payments on the hosted site are founder-only (M7, from review)

Test keys move no real money, but a completed test checkout grants a real plan and real AI credits on the production database. On a hosted site, test-mode checkout is therefore only available to founder admins (for your own end-to-end checks); everyone else sees "Payments are being tested at the moment. Upgrades open soon." Locally anyone can test. Live keys lift the restriction.

## D-069 · Marketing site: honest copy, plan facts from one place (M8)

The landing, pricing and waitlist pages describe only what the product does today. There are no testimonials, user counts or statistics (CLAUDE.md), and the hero card is labelled as an example. Plan prices and limits on `/pricing` come from the same `plans.ts` and `planLines()` as the in-app billing page, so they can't drift apart. The currency defaults from the host's country header (Netlify `x-nf-geo` / `x-country`) as a hint only, with a £/₦ switch. The pages are server-rendered with almost no JavaScript (mobile Lighthouse 94–97).

## D-070 · Cookie banner only when there's something to consent to (M8)

Sign-in, theme, Lite mode and the consent choice itself are essential cookies. Until a PostHog key is configured there are no non-essential cookies, so no banner is shown. Once `NEXT_PUBLIC_POSTHOG_KEY` is set, the banner appears on the marketing site and in the app, never on public lead forms (those visitors are the businesses' leads). "Accept" and "No thanks" are equally prominent, and PostHog loads only after Accept. The choice is read on the server, so returning visitors see no flash. The footer's Cookies link reopens it. The PostHog loader mirrors the official snippet's stub-and-load mechanics; check it once a real key is added.

## D-071 · Legal pages are drafts with placeholders (M8)

The privacy notice and terms are written from how the product actually works (`docs/PRIVACY_NOTES.md`). They carry a visible "Draft, being reviewed by a lawyer" banner and the `<!-- DRAFT: needs review -->` marker. Anything only Joshua or a lawyer can decide is a [placeholder]: the legal entity, contacts, retention periods, transfer mechanism, VAT, refunds, liability and governing law. The terms include the processor (DPA) section that spec §9 requires, flagged for review against UK GDPR Art. 28 and the NDPA 2023.

## D-072 · Waitlist (M8)

`/waitlist` stores an email, country, optional business name and the exact consent sentence with a timestamp. It works without JavaScript and is protected by a honeypot and a per-IP rate limit. Writes go only through the server, and the list is readable only in the founder admin. A repeat sign-up gets the same "you're on the list" answer, so the form can't be used to check who has signed up. Invite codes still work at `/sign-up`.

## D-073 · Self-serve export and deletion (spec §7.4 #9, §9)

- **Export:** owners can download a zip (`data.json` covering every tenant table plus product events, `leads.csv`, `README.txt`). It's read through RLS as the owner, so it can only ever contain that business's rows; product events, which members can't read, are fetched server-side filtered by org. Embedding vectors are left out. The zip is written by a small stored-only writer instead of a dependency, checked against Python's `zipfile`. Rate-limited to 3 per 10 minutes.
- **Deletion:** the owner types the business name. `request_org_deletion` re-checks owner, name and "no live paid plan" in SQL, so nobody keeps paying for a deleted business. The business is hidden at once and erased after 30 days (`purge_after`) by a daily background job: stored files first, then the org row, which cascades to all tenant data.
- **Restore:** possible from `/admin` until the purge date.
- User accounts aren't deleted with a business; see the RUNBOOK.

## D-074 · Free beta access through invite codes (December validation)

An invite code can now give a paid plan free until a date (`beta_invites.grants_plan` and `grant_until`, set in `/admin`).

- **At sign-up:** onboarding applies it (`grant_beta_plan`), giving that plan's full monthly credits. The country is not locked, since that happens only on a real first payment (spec §5).
- **On the end date:** a daily job (`end_beta_plan`, run in billing housekeeping) moves the business to Free, keeps everything it made, and emails the owner. A tester who has started paying keeps their plan; their first payment clears the beta marker and locks the country.
- **Cost:** credits, the router and the global AI budget still apply, so a free tester costs at most their plan's monthly credits.

## D-075 · Measuring willingness to pay before charging

Plan buttons stay visible whether payments are off, in test mode, or the business is on a free beta plan ("Keep Growth after the beta"). Each press records `upgrade_clicked` with the plan. When payments aren't open, the owner sees "Thanks, we've noted your interest". `/admin` → Billing → Upgrade interest shows distinct businesses per plan and country over 90 days, leaving out demo businesses. This gives the go/no-go on pricing real behaviour rather than survey answers, and nobody is charged.

## D-076 · Google sign-in button only when Google is switched on

The button used to send everyone to Supabase's authorize URL. With the Google provider off in the Supabase project, that returns raw JSON: `{"code":400,"error_code":"validation_failed","msg":"Unsupported provider: provider is not enabled"}` (confirmed against the local stack). The sign-in and sign-up pages now ask Supabase's public `/auth/v1/settings` whether Google is on, cached for 5 minutes, and show the button only then. The server action checks again, and a cancelled Google consent now says so instead of "link expired". Turning Google on later (GO_LIVE) brings the button back with no code change.

## D-077 · Next.js 16.4.6

16.4.2 is affected by seven moderate advisories, all fixed in 16.4.5 (GHSA-mfr8-8qww-v76h, -vc7v-qv4w-wrv8, -7qx7-33qx-rqx2, -f3mh-rxg3-f5g2, -pc58-hwjq-p385, -rhh4-g77r-r9qj, -vvgp-ww4w-46vf). `next build` warned, and on one run stopped with a fatal error, so deploys were at risk. We upgraded `next` and `eslint-config-next` to 16.4.6.
