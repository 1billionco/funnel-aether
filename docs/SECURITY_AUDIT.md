# Security audit: M0–M3 (24–25 October 2026)

Scope: the whole repository at the end of M3 plus the go-live fixes: database schema and permissions, every Server Action, route handler and Netlify function, auth flows, uploads, URL import, AI cost controls, headers, dependencies and git history.

No system is "hack-proof". The aim is that a mistake in one layer is caught by another, and that the worst realistic outcome is small and visible.

## Fixed in this pass (D-034)

| #   | Severity | Issue                                                                                                                                                                                                                    | Fix                                                                                                                                                                     |
| --- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Medium   | Invite codes could be guessed without limit by calling `check_invite_code` / `create_organization` straight through the Supabase Data API with the public key. Human-chosen codes (e.g. `LTU-BETA`) made this realistic. | Both functions are now service-role only. The server calls them after per-IP and per-user rate limits. DB tests prove anon and signed-in users get "permission denied". |
| 2   | Medium   | Brand-summary generation (not charged as credits) bypassed the AI kill switch and the global daily budget, and its cost wasn't counted.                                                                                  | New `ai_spend_gate` / `record_ai_spend` SQL functions (service-role only); summaries are capped at 10 per business per day.                                             |
| 3   | Low      | `safeNextPath` accepted `/\t/evil.test`, which browsers normalise to `//evil.test` (open redirect after sign-in).                                                                                                        | Control characters and backslashes refused, and the target must resolve to our own origin. Unit tests added.                                                            |
| 4   | Low      | `/api/generate` accepted any content type. SameSite cookies already block CSRF, but a JSON-only check is a second layer.                                                                                                 | Returns 415 unless `content-type: application/json`.                                                                                                                    |
| 5   | Low      | Brand RPCs (`match_brand_chunks`, `brand_centroid`, `brand_document_stats`) were executable by signed-out visitors (RLS still returned nothing).                                                                         | Revoked from `anon`.                                                                                                                                                    |

## Checked and found sound

- **Secrets:** none in the repo or git history; `.env*` ignored; `pnpm audit --prod` reports no known vulnerabilities.
- **Tenant isolation:** RLS on all 22 tables; column-level grants stop users changing server-owned fields (credits, plan, founder flag, scores); cross-tenant tests in `tests/db`.
- **SECURITY DEFINER functions:** all pin `search_path = ''`; money and credit functions are service-role only.
- **Server Actions and routes:** every one checks the session and role (`requireOrg`, `ctx`, `editorContext`, `adminDb`), validates input with zod, and scopes service-role queries with `withOrg`. `/admin` returns 404 to non-founders.
- **Background functions:** shared secret with a constant-time compare; payloads carry IDs only.
- **Uploads:** browser → Storage via signed URL; private bucket with 10 MB and file-type limits; paths are server-generated.
- **URL import:** SSRF guard (public IPs only, checked at connect time, redirects re-validated, size and time caps).
- **XSS:** no user or AI content rendered as HTML; the only inline script is the static theme script.
- **Headers:** HSTS, nosniff, Referrer-Policy, Permissions-Policy, CSP with `frame-ancestors 'none'`.
- **AI cost:** atomic reservation with kill switch, global daily budget, free-plan daily cap and credit balance.

## Accepted for now (documented)

- CSP allows `'unsafe-inline'` scripts because Next.js needs inline bootstrap scripts without per-request nonces (D-006). Revisit before public launch.
- Editors can set `summary_approved_by` to another member's ID through the API (audit accuracy only; they could approve anyway).
- A crafted .docx could expand to a large size in memory during extraction; this runs in a background job with the 10 MB upload cap.

## For Joshua: account and dashboard settings (not code)

1. **Two-factor authentication** on GitHub, Netlify, Supabase, Google (the founder email) and Anthropic. These accounts are the real keys to the system.
2. **Supabase → Authentication → Sign In / Providers → Email:** minimum password length 8 (matches the app). On Pro, turn on leaked-password protection.
3. **Supabase → Authentication → Rate Limits:** keep the defaults; consider CAPTCHA (Turnstile) if spam sign-ups appear.
4. **Anthropic and Voyage:** set monthly spend limits in their dashboards (a backstop outside the app).
5. If a secret key is ever pasted anywhere public, rotate it (RUNBOOK → Rotating keys).
