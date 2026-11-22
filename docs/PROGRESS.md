# Progress

## M0 — Foundations (done)

**Built**

- Next.js 16.4 (App Router, Turbopack) + TypeScript strict + Tailwind v4, pnpm.
- §7 design tokens as CSS variables with full dark mode (follows the OS, with a manual override saved in `localStorage`). Fonts: Fraunces, Geist and Geist Mono via `next/font` (self-hosted).
- shadcn-style UI kit on Radix: Button, Badge/chip, Card, Input/Textarea, Label, Checkbox, Switch, Slider, Progress, Separator, Tabs, Tooltip, Dialog, DropdownMenu, Select, Skeleton, Kbd, Metric, StateBlock.
- `/dev/ui` design system page showing every token and component in light and dark, plus live service modes. Returns 404 on production.
- `lib/env.ts`: zod-parsed env in which every key is optional, with `services()` reporting live, mock or off per integration.
- Supabase: CLI config, first migration (pgvector, pgcrypto), server/browser/service clients (all null-safe in mock mode).
- Provider interfaces: `LLMProvider`, `EmbeddingProvider`, `PaymentProvider`, `ChannelAdapter`.
- Security headers: HSTS, Referrer-Policy, nosniff, Permissions-Policy, and CSP with `frame-ancestors 'none'` everywhere except `/f/*`.
- `netlify.toml`, background-function shared-secret helper, and a `probe-background` function to confirm the plan supports Background Functions.
- Tooling: ESLint, Prettier (with Tailwind class sorting), Vitest (unit), Vitest + Postgres (DB), Playwright (desktop and 360px, with axe), and GitHub Actions CI.
- Docs: CLAUDE.md, DECISIONS, ENV, GO_LIVE, RUNBOOK, PRIVACY_NOTES, and the build spec copied to `docs/BUILD_SPEC.md`.

**Tests:** unit 14 · db 2 · e2e 12 (6 per viewport: rendering, theme persistence, axe in light and dark, no overflow at 360px, headers).

**CI:** green on GitHub (`1billionco/funnel-aether`, run 39966008178). Two CI-only fixes: `typecheck` now runs `next typegen` first, and runners are pinned to `ubuntu-24.04` (D-013).

**Not done / blocked**

- Netlify site not connected yet (Joshua). The "Netlify preview shows `/dev/ui`" check is still pending.

## M1 — Auth, tenancy, onboarding, events (done)

**Built**

- Schema: organizations, memberships, profiles, brands (questionnaire), app_settings, beta_invites, invite_redemptions, events, feedback, jobs, admin_audit, rate limits. RLS on every table plus column grants (D-015).
- RPCs: `create_organization` (sign-up mode, invite codes, org cap, one owned org; D-014), `set_org_market` (locked after first payment), `complete_onboarding`, `touch_org_activity`, `rate_limit_take`, `get_signup_mode`, `check_invite_code`.
- Auth: password, magic link and Google (Server Actions), `/auth/callback` for links and OAuth, `proxy.ts` session refresh plus redirect of signed-out visitors, invite code kept across redirects in a cookie.
- Onboarding: `/onboarding` (country + business), then `/{org}/setup/{brand|samples|summary|first-draft}` with progress bar and skippable steps. Samples, summary and first draft are placeholders until M2/M3.
- App shell: desktop sidebar (amber Review badge), top bar (business switcher, Create, feedback, account menu), mobile bottom tabs (Today, Review, Create, Leads, More), Lite mode (server-decided, slow-connection hint).
- Screens: Today (greeting, next best step, waiting for you, checklist), Brand (questionnaire editor), Settings (profile, business and country, Lite mode, theme, team list), honest placeholders for Review, Create, Leads, Campaigns, Analytics and Billing.
- Plans and entitlements config (`lib/credits/plans.ts`, `can` / `limit`).
- Founder admin `/admin`: sign-up mode, org cap, invite codes, business list.
- Events: `signed_up` (DB trigger), `onboarding_started`, `onboarding_completed`, `feedback_submitted`; in-app feedback button on every app page.

**Tests:** unit 52 · db 27 (cross-tenant RLS, column grants, invite gating, withOrg scoping, rate limit) · e2e 26 (sign-up → onboarding at 360px and desktop, cross-tenant 404, signed-out redirect, admin 404, brand save, Lite mode).

**Joshua to do:** see GO_LIVE (Supabase Auth settings).

## M2 — Brand Voice / RAG (done)

**Built**

- Schema: `brand_documents`, `brand_chunks` (vector(1024), HNSW cosine, `embedding_model` per row), `usage_events`, `model_prices`; `match_brand_chunks` (iterative scan, model-filtered, RLS-invoker), `brand_centroid`, `brand_document_stats`; private `brand-docs` bucket (10 MB, allowed types, org-scoped read/delete policies).
- Ingest: signed-URL uploads (browser → Storage, never through a route), paste, and website import via an SSRF-safe fetch (public IPs only, checked at connect time, redirects re-validated, 8 s / 2 MB caps).
- Pipeline (`lib/brand-voice/process.ts`): extract (PDF, DOCX, TXT, MD, CSV; 60-page / 200k-character caps) → chunk (ported 800/150 recursive splitter) → embed (Voyage, or labelled mock) → store → delete original unless kept → fresh stats → quality score → `brand_trained` event. Failures get friendly messages and a retry button. A re-embed function is ready for model changes.
- Jobs: `jobs` table, `dispatchJob` (Netlify background function or `after()`; D-021), `run-job-background` function.
- LLM layer: `AnthropicProvider` (streaming, per-model profiles, cache markers, refusal fallback; D-025), deterministic `MockProvider`, `usage_events` telemetry costed from `model_prices`.
- Brand summary: AI draft → owner edits → approve (only approved summaries reach prompts). Not charged (D-023).
- UI: Brand page (summary, samples with live status, profile, training-quality card with tips); onboarding steps "Examples of your writing" and "Your brand summary".

**Tests:** unit 98 · db 34 (processing, stale-count regression, k-results with HNSW + filter, keep or delete original, failure path, telemetry, cross-tenant retrieval, chunk and storage isolation) · e2e 28 (adds paste, signed upload, SSRF refusal, summary approve, at 360px and desktop).

## M3 — Content Studio, Approval Queue, router, credits (done)

**Built**

- Schema: drafts, draft_versions, approval_events, credit_ledger, generation_reservations, ai_daily_spend; org credit balance. SQL functions: `ensure_credit_grant`, `reserve_generation` (kill switch, global daily budget, free daily cap, balance; all atomic), `settle_generation`, `refund_generation`, `sweep_stuck_drafts`. All are service-role only.
- Router (`lib/ai/router.ts`): free → fast always; paid → fast by default, smart for long-form or regenerate after fast, one low-match escalation (D-029). `router_reason` is recorded on drafts and usage_events; the admin shows the 7-day blend.
- Credits (`lib/credits/meter.ts`): cost-based milli-credits, ¼-credit minimum, worst case reserved, typical estimate shown before generating, settled to actual, refunded on failure.
- Generation core (`lib/generation/core.ts`): draft row `generating` before the model call, retrieval + 5-layer prompt with a cacheable brand block, streaming with a deadline (saved as `partial`, then Continue), output parsing, flags, brand-match score, versions, telemetry, events. Long-form types run as `generate_draft` background jobs with progressive writes.
- `/api/generate` streams NDJSON; `sweep-drafts` scheduled function every 5 minutes.
- Create: market templates, brief with brand defaults, credit estimate and balance, live streaming into version cards, choose a version, "Open in Review".
- Review: filters, list + detail (desktop), swipe cards (mobile) with undo, LinkedIn / Instagram / Facebook / X / email / WhatsApp / web previews, brand-match chip with reasons, flags (amber), approve / edit-then-approve / reject with reason / regenerate with feedback / continue, A/E/R/G and J/K shortcuts, bulk approve for low-risk drafts, version history with word diff, thumbs up/down, copy / WhatsApp click-to-chat / mark as posted / reminder for approved assets.
- Onboarding step 5 generates the first draft and lands in Review with a welcome note. Today shows real counts and a credits ring; the sidebar shows a credits meter and the amber Review badge.
- Admin: kill switch, daily budget, today's spend, router blend.

**Tests:** unit 124 · db 48 (ledger reconciliation, settle/refund, insufficient credits, daily cap, kill switch, concurrent budget, sweeper, generation incl. regenerate / partial / provider failure, draft RLS) · e2e 35 + 2 viewport-specific skips (generate → edit → approve with credits and audit, reject + regenerate, mobile swipe + undo, onboarding first draft, kill switch isolated in its own project).

**Known gaps / next:** NG credit-pack checkout (M7); founder email on budget breach (M5); command palette (later); seeded demo orgs (Sarah/Chinedu) to be added with M4 data.

## Post-M3 fixes (go-live)

- Home page links to sign-up and sign-in.
- Email links: the callback redirected to the server's internal host, losing the new session, so people landed back on sign-in (D-033). Fixed. Opening a link in another browser now explains that the email is confirmed and asks you to sign in. Clear messages for unconfirmed email and expired links; callback failures are logged to the function log.
- Local stack mirrors production auth URLs (site URL and redirect list on port 3100) so e2e tests read real emails from Mailpit.

**Tests:** unit 129 · db 48 · e2e 39 + 2 viewport skips (adds email link sign-in and link in another browser).

## Security audit (after M3)

See `docs/SECURITY_AUDIT.md`. Fixed: invite-code guessing through the Data API, brand summary bypassing the kill switch and budget, an open-redirect edge case, a JSON-only check on `/api/generate`, and anon access to brand RPCs. New migration `20261025000100_security_hardening.sql` (must be applied to prod).

**Tests:** unit 133 · db 51 · e2e 39 + 2 viewport skips.

## M4 — Leads and forms (done)

**Built**

- Schema: `forms`, `leads` (consent text and timestamp enforced together, unique email per org), `lead_events`; `capture_lead` (atomic contact limit, merge by email, consent only forwards), `import_leads`, `set_lead_scores`; private `lead-imports` bucket. Reads under RLS, writes via the server (D-038).
- Scoring (`lib/leads/scoring.ts`): transparent heuristic with reasons, bands hot/warm/cold (D-035), shown on all plans (D-036).
- Public hosted form `/f/[slug]`: mobile-first, brand colour, consent unticked by default, WhatsApp opt-in, honeypot + rate limit, UTM/ref capture, thank-you with WhatsApp click-to-chat, polite "full" state (D-037), embeddable.
- Leads screens: list (table on desktop, cards on mobile) with search, score/status filters, pagination (10 in Lite), contact usage bar; lead page with score reasons, consent record, timeline, notes, status, WhatsApp / email / call, erasure; manual add; CSV import (background job, D-039) and export; forms list, editor with sensible defaults, share panel (link, embed code, QR as PNG/SVG).
- Today: "New hot leads", real lead counts in the checklist, "This week" sentence with leads.
- Events: `form_created`, `lead_captured`, `contact_limit_reached`, and `first_value_reached` (first approved draft + first lead or send; now also emitted from Review).
- Demo businesses: `pnpm seed:demo` (D-042).
- Fixed: sign out from the account menu (shipped separately).

**Tests:** unit 154 · db 60 · e2e 49 + 2 viewport skips (form → scored lead with consent on a 360px phone, contact limit, honeypot, CSV import/export with formula injection, sign out).

**Joshua to do:** apply migration `20261026000100_leads_forms.sql` in Supabase (SQL editor) before this deploys.

## M5 — Campaigns and email (done)

**Built**

- Schema: `campaigns`, `campaign_steps`, `campaign_enrollments`, `sends`; lead `unsubscribe_token`, `email_bounced_at`, `complained_at`; org email pause; global email caps and pause in `app_settings`. `claim_due_sends` (atomic claim with consent re-check, caps, idempotent per step and lead) and `unsubscribe_lead`.
- Builder: audience by score, status, source and form (with "N match; M agreed to marketing emails"), up to the plan's steps, each an email draft approved in Review, delays, optional AI footer; activation blocked with plain-English reasons until ready (D-044); pause/resume; results (people, sent, clicked, bounced). "Add to a live campaign" on the lead page.
- Sending: Resend over REST or a labelled mock (D-049); escaped HTML + text, name merge, business name and address footer, one-click unsubscribe and `List-Unsubscribe` headers (D-046), click tracking (D-045), reply-to the owner.
- Dispatcher: scheduled function every 10 minutes hands off to a background function (or sends a small batch inline without one); campaigns also send their first step straight after activation.
- Webhook `/api/webhooks/resend` (signature-verified): deliveries, opens (indicative), hard bounces and complaints stop email to that person; complaints and high bounce rates pause the business (D-047). Founder admin: caps, global pause, paused businesses with "Resume sending".
- Events: `campaign_activated`, `email_sent`, `email_clicked`, `email_unsubscribed`, `email_sending_paused`; `first_value_reached` via a first send. Today's checklist now includes the first campaign.
- Demo: Hartley & Co. has a live 2-step campaign.

**Tests:** unit 169 · db 67 · e2e 53 + 2 viewport skips (2-step sequence only to consented leads after both approvals, click redirect, unsubscribe page and one-click POST, webhook signature refusal).

**Joshua to do:** apply migration `20261027000100_campaigns_email.sql`; set up Resend (see GO_LIVE) before real emails go out. Until then every send is a labelled mock.

## M6 — Analytics and admin (done)

**Built**

- Analytics page: plain-English headline first, "Worth a look" anomalies with a suggested next step, eight tiles with change vs the previous period, new leads per day by source (accessible chart with legend, hover values and table view; sentences and bars in Lite mode), where leads came from → customers (Advanced), lead quality by band (Growth+), weekly summary archive; 7 days on Free, 30/90 on paid plans with a gentle upgrade hint (D-052). One SQL round trip each for metrics and breakdown (`org_metrics`, `org_lead_breakdown`, RLS applies).
- Weekly summaries: template-written from the numbers (D-050), stored per business per week, run Mondays 06:00 Europe/London by a scheduled function (05:00 and 06:00 UTC, BST-aware) handing off to a background function.
- Founder admin: guardrail tiles with targets and on-track / watch / off-track (time to value, free → paid, paid churn, AI support deflection "not yet instrumented", AI cost per active free and paying user in £ at an admin-set rate, router blend, approval and edit-before-approve rates) (D-051); activation funnel by market; weekly retention cohorts; NPS score and feedback inbox; email controls from M5. Demo businesses are excluded.
- NPS prompt on Today at day 7 and day 30 (D-053).
- Guardrail calculations are pure functions in `lib/analytics/guardrails.ts`, unit-tested against seeded-style data.

**Tests:** unit 185 · db 70 · e2e 59 + 2 viewport skips.

**Joshua to do:** apply migration `20261028000100_analytics.sql`; in `/admin`, enter today's £ per $ rate so cost tiles show pounds.

## Phase 1 — Speed and loading feedback (done)

**Built**

- Loading feedback everywhere (D-054): skeleton screens for every app section and setup step, a top progress bar on navigation, a pulsing dot on the nav link being loaded (sidebar and mobile), spinners plus double-click protection on submit buttons, friendly error and not-found screens.
- Fewer database waits (D-055, D-056): the org check runs in parallel with the auth check, Today's queries run in one wave, and campaign totals, lead bands and the router blend are counted in SQL. Measured locally: Today went from 6 sequential database waits to 2, and other pages from 4 to 2–3. Each wait is about 80 ms in production (US functions, London database), so Today should be about 0.3 s faster.
- Less JavaScript (D-057), compressed: public lead form 200 → 171 KB, sign-in 205 → 178 KB, Leads 277 → 218 KB; zod no longer loads on Brand. Today and Review are up about 6 KB (215 and 226 KB) because they now carry the progress bar and error screens.
- Removed the misleading Gemini status and the duplicate router-blend line (D-058).

**Tests:** unit 185 · db 70 · e2e 63 + 2 viewport skips (new: loading states).

**Joshua to do:** apply migration `20261029000100_aggregates.sql` after the three M4–M6 migrations.

## Phase 2 — Tester feedback: several channels at once, TikTok (done)

**Built**

- Create: "Where will it go?" lets you pick up to 4 places for one brief. You get one draft per place, written for it, each waiting in Review (D-060). The credit estimate covers all of them. The screen shows Free plan drafts left today and won't let you pick more places than that.
- TikTok channel: a caption plus a 15–30 second video script, with a phone-style preview and a "What to film" panel (D-059). There's a new Nigerian template ("TikTok video for a product") and two templates that post to several places.

**Tests:** unit 187 · db 70 · e2e 65 + 2 viewport skips (new: multi-channel run with credits, usage events, the daily limit and Review).

**Joshua to do:** apply migration `20261030000100_tiktok_channel.sql` after `20261029000100_aggregates.sql`.

## M7 — Billing (done, test mode)

**Built**

- **Plan & credits page:** your plan, renewal or end date, credits left (including pack credits, which carry over), allowance, usage this period and credit history. Plan cards in £ or ₦ come from `plans.ts`. NG credit packs. An amber banner and "Update card" appear when a payment fails. Only the owner can pay, and the page labels whether payments are in test mode or not yet on.
- **Stripe (UK, GBP):** Checkout (card), customer portal for card, switching and cancelling, and webhooks for checkout completed, subscription updated and deleted, invoice paid and invoice payment failed.
- **Paystack (NG, NGN):** subscriptions through plan codes, one-off credit packs at prices you set in `/admin`, the manage-subscription link, and webhooks for charge success, subscription create, not-renew and disable, and invoice payment failed.
- **Safety:**
  - Plans change only on signed, once-only webhooks.
  - A webhook can only complete our own checkout, for the right org, provider and amount.
  - Credit rules can't be gamed (D-067), and paid pack credits are never absorbed by the monthly top-up.
  - A failed payment brings a dunning email and a 14-day grace period from the first failure, then a downgrade by a daily background job (D-064).
  - A payment from a country other than the declared market is flagged, not blocked.
  - Double subscriptions are flagged for a refund.
  - Test mode on the hosted site is founder-only (D-068).
  - The local fake checkout can't run against a hosted database (D-062).
- **Founder admin → Billing:**
  - Whether each provider is live, in test mode or not set up.
  - Pack prices.
  - Subscriptions.
  - Flagged payments.
  - Payment events that need a look.
  - Renewals not confirmed.
- **Events emitted:** `upgrade_clicked`, `checkout_started`, `subscription_started`, `subscription_cancelled`, `credit_pack_purchased`.
- **Verification and review:**
  - API shapes were checked against the official `stripe` package (API 2026-09-30) and Paystack's OpenAPI spec and dev CLI.
  - Two independent code reviews were run; every finding was fixed and covered by a test.

**Joshua to do:**

1. Apply `20261031000100_billing.sql`.
2. Follow GO_LIVE → Billing: Stripe and Paystack test keys, price IDs and plan codes, webhooks, and pack prices.
3. Decide whether UK prices include VAT.

## M8 — Marketing site, legal drafts, polish (done)

**Built**

- **Landing page:** hero, how it works (AI drafts / you decide for each of the 5 phases), "made for how you work" (UK services / NG retail), pricing preview, FAQ, waitlist call to action.
- **Pricing (`/pricing`):** £/₦ switch with a country default; plans from `plans.ts`.
- **Waitlist** (D-072).
- **Privacy notice and terms:** drafts with placeholders, including the processor section (D-071).
- **Cookie consent:** PostHog only after consent; no banner while analytics is off (D-070).
- **SEO:** metadata and canonical URLs, Open Graph share image, `robots.txt` (app, admin, forms and APIs disallowed), `sitemap.xml`.
- **Accessibility:** axe WCAG 2.1 A/AA checks on 7 public and 9 app pages, light and dark, desktop and 360px. All clean after fixing:
  - the unnamed logo link in the mobile top bar;
  - the keyboard-unreachable scrolling table;
  - the lead form's business name coloured with the brand colour, which failed contrast in dark mode;
  - the heading order on Today and Plan & credits.
- **Mobile Lighthouse performance** (local production build, simulated mobile throttling): Today 93–97, Review 94–97, lead form 97–99, home 94, pricing 95–97. Accessibility, best practices and SEO are 98–100. Today in Lite mode: 98–99.
- **Founder admin:** waitlist list.

**Also built (spec §7.4 #9, §9):** Settings → Data & privacy: owners download all data as a zip and can delete the business, with a 30-day grace period, a daily purge of data and files, and a Restore button in `/admin` (D-073, RUNBOOK).

**Joshua to do:**

- Apply `20261101000100_waitlist.sql` and `20261102000100_data_privacy.sql`.
- Set `NEXT_PUBLIC_SITE_URL` to the final domain, so share images and the sitemap use it.
- Have a lawyer review `/privacy` and `/terms` and fill in the [placeholders].
- Optionally add PostHog (EU) keys.

## December beta readiness (after M8)

- **Google sign-in fix (D-076):** the button sent everyone to Supabase's raw "provider is not enabled" error. It now only shows when Google sign-in is switched on in Supabase, and a cancelled Google sign-in is explained.
- **Free beta access (D-074):** invite codes can give Growth or Advanced free until a date, ending automatically.
- **Willingness to pay (D-075):** plan buttons record interest even while payments are off; `/admin` shows it.
- **Next.js 16.4.6 (D-077):** security fixes; deploys were at risk.

**Joshua to do:** apply `20261122000100_beta_access.sql` after the M7/M8 migrations. Then, in `/admin`, create the December code: uses = number of businesses, "Growth, free", end date.
