# Local personal-brand image generation pilot

Local-only experiment, not a production release. The demo login accesses a separate personal-brand workspace. Drafting/planning remains simulated. Image generation uses real Cloudflare Workers AI after setup; LinkedIn delivery remains simulated.

## Cloudflare Free (selected pilot)

Create or use a Cloudflare account on the Workers Free plan. Verify its current plan and free Workers AI quota before activating the pilot. Generate a dedicated API token restricted to the intended account with Workers AI Read and Edit permissions, not a global key. Add these settings to local .env.local in a secure editor; never commit the token or paste it into chat:

```
AETHER_IMAGE_PILOT=1
AETHER_IMAGE_PILOT_PROVIDER=cloudflare
AETHER_IMAGE_PILOT_CF_FREE_ONLY=1
AETHER_IMAGE_PILOT_CF_ACCOUNT_ID=<account ID>
AETHER_IMAGE_PILOT_CF_TOKEN=<dedicated Workers AI token>
```

Restart Next after updating its local configuration. One 1024×1024 output from FLUX.2 Klein 4B uses approximately 104.2 of the daily 10,000 free neurons at current list prices. On Workers Free, requests fail once the quota is exhausted; confirm the account is free and do not enable paid billing. The local app allows a single attempt, persisting across restarts and consuming it even if the request fails. No automatic retries, upgrades, or alternate providers. You can deliberately reset the local marker only after checking usage.

- https://developers.cloudflare.com/workers-ai/platform/pricing/
- https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/
- https://developers.cloudflare.com/workers-ai/get-started/rest-api/

## Optional OpenAI provider (disabled in the pilot UI)

The OpenAI adapter is retained for future use. Setting the provider explicitly to openai and adding a separately authorized dedicated project key would enable the server adapter only; the consent UI would also need to select that provider. Never silently substitute it for Cloudflare.

The server accepts only the authenticated pilot owner and current LinkedIn draft, verifies explicit provider-specific consent, sends bounded text only, decodes the returned raster and attaches it atomically. Inspect the image and alt text, and approve the exact draft before simulated scheduling. No production database, real social account or production credential is used. Release requires durable per-tenant spend reservations, independent security review, brand asset/rights workflow, editable alt text, and background jobs.
