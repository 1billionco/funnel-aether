# FA-PUB-003 — Local content planning

This is an isolated deterministic strategy simulator, not a live AI strategist or a new production entitlement. It is hidden on deployed builds, unavailable against remote databases, and disabled when model or embedding API credentials are available. The same local flag as the mock publishing engine is required. Owners and editors of an active Growth/Advanced organisation with an active primary brand can enter via **Create → Plan a week (local test)**.

The planner reads the same primary brand that Create uses; no user-provided tenant or brand IDs are accepted. The signed-in tenant client reads only rolling seven-day aggregate counts through the existing `org_metrics` invoker RPC subject to RLS. No lead/customer records are passed to the planner. Missing/malformed counts are marked unavailable, zero remains zero; demo data is labelled fictional. Recorded posts are in-app manually marked posts, not verified social reach, click-through rate or attribution.

The form is bounded: one to five content pillars/platforms, one to seven posts in total, goal, offer and audience; each selected platform has a planned post. Starting dates are the next 90 calendar days in the organisation's IANA timezone (UTC fallback when invalid). The result always spans seven consecutive dates with rest days. Local times are illustrative and must be reviewed and converted to UTC before scheduling; no publish time is persisted.

The local strategy uses explicit goal, audience, offer, pillars, channel format compatibility, a conservative early format when recorded posting history is absent, and a balanced sequence of intents/CTAs. It makes no claims about success, factual dates, legal advice or social-platform optimisation. An image, carousel or video is an asset recommendation rather than a claim that the asset exists. Carousel/video delivery and other channels remain unsupported by the local publishing engine.

Selecting **Prepare draft** instantiates the existing Create Studio with the selected channel, the exact active brand ID, and a bounded editable brief held only in page state. No data is placed in URLs/browser storage. Generation remains an explicit click, using the existing metering, generation permission checks and mock model pipeline. The existing generation endpoint additionally checks that a planned draft's local-only gate, active organisation, social-assets entitlement and original brand still apply; generated drafts still require Review. The plan itself creates no draft, queues no job, calls no model, consumes no credits and makes no DB writes; refreshing/navigating away discards it. Asset attachment and approval remain a separate Review responsibility. No new schema migration or event/usage is needed for this purely local, non-model, read-only planning step. Existing generated-draft events/usage continue unchanged.

## Verification

```sh
pnpm check
pnpm exec vitest run tests/unit/content-planner.test.ts
# With the same disposable local Supabase/Next dev app from FA-PUB-002:
AETHER_MOCK_PUBLISHING=1 E2E_BASE_URL=http://127.0.0.1:3100 pnpm exec playwright test tests/e2e/content-planner.spec.ts --project=desktop --project=mobile-360
```

Never set the local flag in Netlify, use a hosted database or copy production keys/data. Real strategic model generation, strategy persistence, multi-brand plan selection, scheduling timezone conversion, performance attribution/optimisation and automatic asset production remain later milestones.
