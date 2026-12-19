# Sprint 1 and 2 rollout

## Database baseline

Production recorded `20261219200646_revoke_client_truncate` before the pending delivery migration. Preserve this entry. It removes TRUNCATE from anon and authenticated on public tables and changes defaults for tables created by postgres. Supabase-managed owners have separate defaults. After every schema change and any restore from a pre-fix backup, check for unexpected privileges. The following query must return zero rows.

```sql
select relname, client
from pg_class cross join (values ('anon'::name), ('authenticated'::name)) roles(client)
where relnamespace = 'public'::regnamespace and relkind in ('r','p')
  and has_table_privilege(client, oid, 'TRUNCATE');
```

The production migration list was empty before this fix. A read-only comparison against a fresh replay through 20261030000100 found matching public column names, types and nullability, routine names and bodies, policy expressions, index definitions and non-nullability-independent constraint definitions. Anonymous and authenticated function execution counts matched (1 and 10). This comparison does not establish full ACL parity or verify private schemas, storage or migration history.

1. Save a backup and test restoration to a disposable project. Compare the schema diff, grants, storage policies and private routines. Confirm the project reference before any management command.
2. If the ten original versions are confirmed present, mark only those versions applied using Supabase migration repair. Check the remote list again. Never replay the initial migrations on the existing project.
3. Pause campaign dispatch and drain old workers. Inspect legacy queued sends against provider records. They deliberately receive no automatic retry. Test migration 20261123000100 on staging first. After reconciling the baseline, use `supabase db push --linked --include-all --dry-run` because the delivery migration predates the permission fix. Stop unless only 20261123000100 is proposed. Apply it before deploying the new dispatcher.
4. Run the integration workflow with mock providers. The SQL fixture requires a clean disposable database. It rolls back its changes. For rollback keep sending paused, restore the previous worker version and inspect pending leases before resuming. Preserve webhook receipts and provider IDs.

## Configuration and acceptance

- In Supabase enable leaked password protection where available. Keep get_signup_mode public for invite gating. Verify Google redirect origins, real sign-in, cancellation, SMTP delivery and account recovery with test identities. Check that owner-only market changes and member actions reject a second tenant.
- Set VOYAGE_API_KEY on the server and the worker, with a 1024-dimensional model. Run `pnpm exec tsx scripts/reembed-brand.ts ORG_UUID BRAND_UUID` in a trusted shell with the correct service environment. Review the count, validate data-processing consent, then repeat with `--apply` for each eligible brand. This sends document text to Voyage and incurs usage. Re-run the preview to confirm zero stale chunks and test retrieval against a known phrase.
- Configure a verified sending domain, SPF, DKIM and DMARC. Set RESEND_API_KEY, EMAIL_FROM_DOMAIN and RESEND_WEBHOOK_SECRET for server functions. Subscribe the signed endpoint /api/webhooks/resend to delivery, open, bounce and complaint events. Keep preview credentials and databases separate from production.
- On staging configure low caps, an approved two-step sequence and controlled test mailboxes. Submit the public form with and without consent. Verify only the opted-in address receives mail. Check click attribution, unsubscribe using the actual message header, confirm suppression at step two and compare sent, click and unsubscribe counts with analytics. Replay a complaint and verify one timeline entry and an organization pause.
- Filter function logs for server_request_error and Delivery requires reconciliation. Set alerts for repeated failures and queued items older than 20 minutes. The request hook emits structured logs only. External monitoring and alert routing require separate setup.
- A worker reuses the send ID on recovery. Review uncertain outcomes with Resend before manual retries, especially if message content changed. Automatic recovery ends after 23 hours. A provider callback arriving before the provider ID is saved requires reconciliation.
