# Environment variables

All variables are optional in code. A missing key degrades to a labelled mock or turns the feature off; it never crashes the app (`lib/env.ts` → `services()`). Set production values in **Netlify → Site configuration → Environment variables**. Never commit them.

| Variable                                                  | Used by                             | Missing →                  | Notes                                                                |
| --------------------------------------------------------- | ----------------------------------- | -------------------------- | -------------------------------------------------------------------- |
| `NEXT_PUBLIC_SITE_URL`                                    | links in emails, OAuth redirects    | relative URLs              | Production custom domain                                             |
| `NEXT_PUBLIC_SUPABASE_URL`                                | all DB access                       | mock (no persistence)      | Supabase project URL (London, eu-west-2)                             |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`                           | browser + user-scoped server client | mock                       | Public; RLS protects data                                            |
| `SUPABASE_SERVICE_ROLE_KEY`                               | background functions, webhooks      | those features off         | **Secret. Bypasses RLS.** Server only                                |
| `ANTHROPIC_API_KEY`                                       | generation                          | mock generator (`is_mock`) | Set a monthly spend limit in the Anthropic Console                   |
| `LLM_MODEL_FAST` / `LLM_MODEL_SMART`                      | router                              | spec defaults              | Verify IDs and prices in Anthropic docs                              |
| `GEMINI_API_KEY` / `GEMINI_MODEL`                         | fallback LLM                        | fallback off               | Check Google's data-use terms before using with real customer data   |
| `GENERATION_DEADLINE_MS`                                  | streamed generation                 | 25000                      | About 5s under the Netlify sync limit (D-007)                        |
| `VOYAGE_API_KEY`                                          | embeddings                          | deterministic mock vectors | Mock vectors are stored with `embedding_model = 'mock'`              |
| `EMBEDDING_MODEL` / `EMBEDDING_DIM`                       | embeddings                          | `voyage-4-lite` / 1024     | Changing the model requires the re-embed job                         |
| `JOB_RUNNER`                                              | background jobs                     | `after()` inline           | Set to `netlify` once Background Functions are confirmed (D-021)     |
| `CREDIT_VALUE_USD`                                        | credit metering                     | 0.002                      | 1 credit = $0.002 of model cost                                      |
| `AI_DAILY_BUDGET_USD`                                     | global kill-switch seed             | 5                          | Also editable in admin (`app_settings`)                              |
| `BACKGROUND_FN_SECRET`                                    | invoking background functions       | invocations rejected       | `openssl rand -hex 32`                                               |
| `CRON_SECRET`                                             | scheduled → background hand-off     | rejected                   | `openssl rand -hex 32`                                               |
| `RESEND_API_KEY` / `EMAIL_FROM_DOMAIN`                    | email                               | mock sender (logged)       | Domain must be verified in Resend                                    |
| `RESEND_WEBHOOK_SECRET`                                   | bounce / complaint / click webhooks | webhook refused (401)      | `whsec_…` from Resend → Webhooks; point it at `/api/webhooks/resend` |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET`             | UK billing                          | mock checkout              | Use `sk_test_` until the pricing go/no-go                            |
| `STRIPE_PRICE_GROWTH_GBP` / `STRIPE_PRICE_ADVANCED_GBP`   | checkout                            | mock                       | Price IDs from the Stripe dashboard                                  |
| `PAYSTACK_SECRET_KEY`                                     | NG billing                          | mock checkout              | Test key first; live needs an eligible business                      |
| `PAYSTACK_PLAN_GROWTH_NGN` / `PAYSTACK_PLAN_ADVANCED_NGN` | NG subscriptions                    | mock                       | Plan codes from Paystack                                             |
| `NEXT_PUBLIC_POSTHOG_KEY` / `NEXT_PUBLIC_POSTHOG_HOST`    | product analytics                   | off                        | EU cloud; loads only after cookie consent                            |
| `SENTRY_DSN`                                              | error monitoring                    | off                        |                                                                      |
| `FOUNDER_ADMIN_EMAILS`                                    | `/admin` access                     | nobody is admin            | Comma-separated                                                      |

Build-time only (set automatically): `CONTEXT` (Netlify) → `NEXT_PUBLIC_APP_ENV`.

Test-only: `RATE_LIMIT_BYPASS=1` (ignored in production builds; D-018), `TEST_DATABASE_URL` (defaults to the local Supabase stack), `ALLOW_REMOTE_TEST_DB=1` (for a dedicated test project only), `E2E_BASE_URL` (runs e2e against a deployed preview).

## FA-PUB-001: local publishing simulation only

Use a disposable local Supabase CLI database at `http://127.0.0.1:54321` (or `http://localhost:54321`), and only local test keys. Apply migrations to that disposable database, not the hosted beta. Put `AETHER_MOCK_PUBLISHING=1` in local `.env.local`, run `pnpm dev`, and start the worker separately:

```sh
pnpm exec tsx --env-file=.env.local scripts/mock-publishing-worker.ts
# One bounded batch for local tests:
pnpm exec tsx --env-file=.env.local scripts/mock-publishing-worker.ts --once
```

Select a synthetic Growth/Advanced business, approve a LinkedIn or Facebook draft, then explicitly confirm the exact text, mock destination and UTC schedule. Refresh the Review page to see the separate simulated receipt or blocked/cancelled status. Nothing is posted externally. The worker polls every five seconds and does not run in Netlify or in production builds. Do not configure this flag on Netlify, use production keys, or apply the new migration to production.

Optional authenticated E2E, against the same isolated dev server and test database:

```sh
AETHER_MOCK_PUBLISHING=1 E2E_BASE_URL=http://127.0.0.1:3000 pnpm exec playwright test tests/e2e/mock-publishing.spec.ts
```

Full isolated Supabase integration and signed-in desktop/mobile browser verification are required before any future staged deployment.

### Local mock media (FA-MEDIA-001)

With the existing mock-only publishing flag, owners/editors can attach an authorized
PNG or JPEG (512 KB maximum, 2048 px per side) in Review. The server decodes and
re-encodes a single PNG, removes metadata and keeps private immutable bytes, a
digest and alt text. Replacing/removing an image returns the draft to pending and
requires fresh approval; the exact image must load before mock scheduling.
There is a maximum of ten attachment versions per local draft. Removed bytes remain private until draft deletion or local reset; removing an image is not physical erasure. Old jobs retain
their immutable identity and fail closed if the draft changes.

This tiny bounded bytea/server-action upload is a **disposable local-only
exception**, not the production media architecture. A production asset workflow
must instead use signed direct-to-private-storage quarantine uploads, validation
and canonicalization, immutable storage objects, quota/lifecycle controls and
separate staging security review. No social provider or external image API is
connected. No external URLs are supported. The local test asset may be uploaded
manually; it is not a real client graphic.
