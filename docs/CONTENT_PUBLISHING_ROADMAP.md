# FA-PUB-003 — content planning and visual assets

## Product contract

An AI marketing department proposes useful content; a human decides what reaches the business’s audience. The publisher is deterministic. It must not make creative decisions, rewrite captions, substitute visuals, change channels or invent a schedule after approval.

| Stage                 | Inputs                                                                                           | Outcome                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Brand intelligence    | Approved brand profile, voice, audience, offer, market, compliance boundaries, relevant evidence | A client-specific brief; unknown information stays unknown                           |
| Content planning      | One campaign goal, content pillars, cadence, permitted channels, available aggregate signals     | A proposed seven-day plan with rationale, suggested format, CTA and publication slot |
| Content production    | A selected plan item and brand context                                                           | Channel-specific draft and visual direction; no external action                      |
| Visual production     | Client-approved media or a draft graphic                                                         | Reviewable canonical image and alt text; unsupported formats clearly marked          |
| Human approval        | Exact draft revision, media identity and alt text, destination, scheduled time                   | Explicit approval; any material edit requires new review                             |
| Delivery and learning | Approved immutable payload and connected destination                                             | A delivery receipt and, only when measured, results that inform the next plan        |

## Milestone boundaries

The local publishing simulation is not a provider integration. Use disposable local Supabase and explicitly enabled mock mode. No client credentials, commercial data, real posts, paid AI calls, or hosted migrations. The deterministic planning and local asset workflows are foundations for later metered AI strategy and visual generation, not claims that AI autonomously plans a real campaign today.

The final product should support an approved client asset library, generated images, templates, and platform-appropriate alternate formats. It should prefer the simplest useful format: not every LinkedIn post needs an image, and a generic stock image can be worse than a clear text post. Carousel/video remain recommendations until their complete review and provider-specific delivery contracts exist.

## Release gates

1. Existing auth, tenant isolation, generation, editing, approval, email campaigns and text-only publishing remain correct.
2. Planner is grounded in the authorized active brand, explicit goal and evidence; no fabrication, unbounded prompts, automatic publication or provider charges.
3. Image ingest validates actual format/size/dimensions and rejects unsafe or unsupported media. No external URL fetching or cross-tenant image access. Preview and approved job reference identical canonical media and alt text; edits require reapproval.
4. Scheduled jobs cannot silently fall back to text-only or swap the image; retries and cancellation remain idempotent. Provider-specific restrictions are a later reviewed adapter.
5. Test static checks, unit tests, full disposable DB migration chain and authenticated desktop/mobile paths. Test against synthetic accounts only. Record any unverified gates explicitly.

## Future real AI and posting

Use the existing metered LLM provider abstraction for production planning (bounded structured output, brand retrieval, evidence provenance, budgets/kill switch and mock fallback). Visual generation requires a separately authorized provider with cost controls, usage metering, rights and privacy checks. Store media privately with retention controls; do not reuse temporary upload URLs or trust client MIME metadata. Only then connect one sandbox/test social account using minimal OAuth scopes, encrypted per-tenant credentials, explicit account/schedule approval and provider-specific receipt reconciliation. No launch until Joshua approves the integrated release.
