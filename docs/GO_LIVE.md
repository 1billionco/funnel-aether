# Go-live checklist

Each milestone adds items here. Full launch steps are completed in M9.

## Accounts and settings Joshua sets up

- [ ] **Netlify:** connect the GitHub repo. Confirm the plan includes **Background Functions** by deploying, then running the probe:
      `curl -i -X POST -H "x-fa-background-secret: $BACKGROUND_FN_SECRET" https://<site>/.netlify/functions/probe-background`
      Expect `202`, then about 35s later the line `probe-background ok` in the function log.
- [ ] **Netlify:** note the synchronous function timeout on your plan and set `GENERATION_DEADLINE_MS` about 5s below it (DECISIONS D-007).
- [ ] **Netlify:** if your plan allows it, set the **functions region to London (`lhr`)** (Site configuration → Functions), so DB round trips stay in the UK.
- [ ] **Supabase:** two projects minimum, `funnel-aether-dev` (dev/test) and `funnel-aether-prod`, both in **London (eu-west-2)**.
- [ ] **Supabase prod on the Pro plan before real users join.** Free projects pause after inactivity and have no automated backups.
- [ ] **Supabase migrations:** apply `supabase/migrations` to each project (`supabase link --project-ref <ref>` then `supabase db push`). Never run `supabase/seed.sql` against prod.
- [ ] **Supabase Auth → URL configuration:** Site URL = production URL; add `https://<site>/auth/callback` and `https://deploy-preview-*--<site>.netlify.app/auth/callback` to Redirect URLs.
- [ ] **Supabase Auth → Email Templates (optional, recommended):** links already work in the browser that signed up; this makes them work in any browser or device too (no PKCE cookie needed). In **Confirm signup** and **Magic link**, replace `{{ .ConfirmationURL }}` with `{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=email`. Needs Site URL set correctly.
- [ ] **Supabase Auth → Providers:** enable Google (create an OAuth client in Google Cloud; authorised redirect URI = `https://<project>.supabase.co/auth/v1/callback`). Keep email confirmations on.
- [ ] **Supabase Auth → SMTP:** use Resend SMTP for auth emails (the built-in sender is heavily rate-limited).
- [ ] **Netlify env:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SITE_URL`, `FOUNDER_ADMIN_EMAILS`, `CRON_SECRET`.
- [ ] **First invite:** sign in with a `FOUNDER_ADMIN_EMAILS` address, open `/admin` and create invite codes. Sign-up mode starts as **invite**.
- [ ] **Anthropic:** add `ANTHROPIC_API_KEY` in Netlify. Keep `LLM_MODEL_FAST=claude-haiku-5-5` / `LLM_MODEL_SMART=claude-sonnet-5-5` unless you choose otherwise.
- [ ] **Credits economics:** at Haiku 5.5 prices most fast drafts cost under the ¼-credit minimum (D-024). Decide whether `CREDIT_VALUE_USD` (0.002) and the monthly allowances still make sense.
- [ ] **Model prices:** open `model_prices` (admin, coming in M6, or the Supabase table editor), confirm each Claude row against Anthropic's pricing page, fill in Voyage's price, and set `verified_at`.
- [ ] **Background jobs:** if the probe passes, set `JOB_RUNNER=netlify` and `BACKGROUND_FN_SECRET` in Netlify env.
- [ ] **Anthropic Console and Voyage dashboard:** set a monthly spend limit as a backstop outside the app.
- [ ] **Resend:** verify the sending domain (e.g. `mail.funnelaether.com`); check the current free-tier daily and monthly send limits.
- [ ] **Paystack:** confirm live-account eligibility (registered business in a Paystack country, with a local bank account) before M7 goes live.

## Security (from the audit)

- [ ] Apply migration `20261025000100_security_hardening.sql` to prod.
- [ ] Two-factor authentication on GitHub, Netlify, Supabase, Google and Anthropic.
- [ ] Supabase Auth: minimum password length 8; leaked-password protection on Pro.

## Leads (M4)

- [ ] Apply migration `20261026000100_leads_forms.sql` to prod.
- [ ] Optional: run `pnpm seed:demo --remote-preview` against a preview project only (never prod).

## Email (M5)

- [ ] Apply migration `20261027000100_campaigns_email.sql` to prod.
- [ ] Resend: verify the sending domain (e.g. `mail.funnelaether.com`, needs your own domain), create an API key, and set `RESEND_API_KEY` (secret) and `EMAIL_FROM_DOMAIN` in Netlify.
- [ ] Resend → Webhooks: endpoint `https://<site>/api/webhooks/resend` with events delivered, bounced, complained (and opened if you turn on open tracking). Put the signing secret in `RESEND_WEBHOOK_SECRET` (secret).
- [ ] Check Resend's current daily and monthly limits for your plan and set the caps in `/admin` → Email sending below them.
- [ ] Each business must add its address in Settings before its first campaign (the app enforces this).

## Analytics (M6)

- [ ] Apply migration `20261028000100_analytics.sql` to prod.
- [ ] `/admin` → Guardrails: enter the current £ per $ rate (cost tiles stay in dollars until you do).

## Legal and compliance (business admin, not built)

- [ ] Pay the ICO data protection fee before processing real users' data.
- [ ] Check whether NDPC (Nigeria) registration applies.
- [ ] Have the privacy notice, terms and DPA section legally reviewed, then publish.
