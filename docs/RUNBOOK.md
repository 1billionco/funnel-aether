# Runbook

Operational procedures. Sections are filled in as the features they cover ship (M1–M9).

## Local development

1. `pnpm install`
2. `pnpm db:start` (needs Docker), then copy the URL and keys from `pnpm exec supabase status` into `.env.local`.
3. `pnpm dev`, then open http://localhost:3000/dev/ui.
   With no keys at all the app still runs: every integration is a labelled mock.

## Rotating keys

_To do (M9)._ For each secret in `docs/ENV.md`: create a new key, update Netlify env, redeploy, then revoke the old key.

## Disabling AI (kill-switch)

`/admin` → "AI spend and kill switch" → AI generation: **Paused** → Save. Every new generation then returns "AI drafting is paused for today…"; in-flight ones finish. In an emergency, run `update app_settings set ai_kill_switch = true;` in the Supabase SQL editor. The daily budget (`ai_daily_budget_usd`) pauses generation automatically for the rest of the UTC day once reached.

Stuck drafts: the `sweep-drafts` scheduled function marks drafts stuck in "generating" for over 2 minutes as failed or partial and refunds them. To run it by hand: `select sweep_stuck_drafts();`.

## Restoring a deleted organisation within the grace period

When an owner deletes a business (Settings → Data & privacy), it disappears at once: its pages 404, public forms close, and the campaign sender skips it. It is erased by the daily `purge-deleted-orgs` job once `purge_after` (30 days later) has passed. To undo it before then, go to `/admin` → Businesses, find the row marked "Deleted · erased on …" and press **Restore**. This is logged in `admin_audit`. Campaigns and forms come back exactly as they were. After `purge_after`, the data is gone and can't be restored.

## Handling a data-subject request (export / erasure)

- **A business owner asks for their data:** they can download it themselves (Settings → Data & privacy → Download all data: a zip with `data.json` and `leads.csv`). If they can't sign in, verify who they are, then sign in as founder and run the same export for them.
- **A business owner asks for erasure:** they can delete the business themselves; it's erased after 30 days. Their user account (email and sign-in) remains, because people can belong to more than one business. To remove the account too, delete the user in Supabase → Authentication after their businesses are gone.
- **A lead asks (we're the processor):** pass the request to the business that collected their details, as the privacy notice says, and help them. To find which business: `select o.name from leads l join organizations o on o.id = l.org_id where lower(l.email) = lower('<email>');`. A lead can always unsubscribe themselves from any email.
