import { deliveryMode } from "./readiness";
import { parseEnv, type Env } from "../env";
import { track } from "../analytics/events";
import { maybeFirstValue } from "../analytics/first-value";
import { limit } from "../credits/plans";
import type { ServiceSupabase } from "../db/service";
import type { Database, Json } from "../db/types";
import { withOrg } from "../db/with-org";
import { EmailSendError, fromAddress, getEmailProvider, type EmailProvider } from "./provider";
import { renderCampaignEmail } from "./render";

type Send = Database["public"]["Tables"]["sends"]["Row"];

export interface DispatchResult {
  claimed: number;
  sent: number;
  failed: number;
  isMock: boolean;
}

/** Resolve the current plan under the claim lock, without paginating tenant data. */
function monthlyCaps() {
  const caps: Record<string, number | boolean> = { strict: true };
  for (const plan of ["free", "growth", "advanced"] as const) {
    for (const market of ["UK", "NG"] as const) {
      const cap = limit({ plan, market }, "monthly_email_sends");
      caps[plan + ":" + market] = Number.isFinite(cap) ? cap : 2147483647;
    }
  }
  return caps;
}

/**
 * Sends everything that's due (spec §8). Called by the scheduled dispatcher
 * (every 10 minutes) via a background job, and directly in tests.
 */
export async function dispatchDueSends(
  db: ServiceSupabase,
  opts: { origin: string; limit?: number; provider?: EmailProvider; senderEnv?: Env },
): Promise<DispatchResult> {
  const provider = opts.provider ?? getEmailProvider(opts.senderEnv);
  if (provider.isMock && !opts.provider)
    throw new Error("Mock dispatch requires an explicit test provider");
  if (!provider.isMock) {
    const env = opts.senderEnv ?? parseEnv();
    if (
      deliveryMode(env, env.NEXT_PUBLIC_APP_ENV ?? process.env.NEXT_PUBLIC_APP_ENV) !== "live" ||
      env.NEXT_PUBLIC_SITE_URL !== opts.origin
    )
      throw new Error("Live delivery is unavailable for this origin");
  }
  const { data: claimed, error } = await db.rpc("claim_delivery_batch", {
    p_limit: opts.limit ?? 200,
    p_org_monthly_caps: monthlyCaps() as Json,
  });
  if (error) throw new Error(`claim_due_sends: ${error.message}`);
  const sends = (claimed ?? []) as Send[];
  const result: DispatchResult = {
    claimed: sends.length,
    sent: 0,
    failed: 0,
    isMock: provider.isMock,
  };
  const cache = new Map<string, unknown>();
  const once = async <T>(key: string, load: () => Promise<T>): Promise<T> => {
    if (!cache.has(key)) cache.set(key, await load());
    return cache.get(key) as T;
  };
  const sentOrgs = new Set<string>();
  const base = opts.origin.replace(/\/$/, "");

  delivery: for (const send of sends) {
    if (!send.lease_until) throw new Error("Missing delivery lease. Check database migration.");
    let accepted = false;
    const scoped = withOrg(db, send.org_id);
    if (!send.lead_id) {
      await scoped
        .update("sends", { status: "skipped", error: "Recipient removed" })
        .eq("id", send.id)
        .eq("status", "queued")
        .eq("lease_until", send.lease_until)
        .throwOnError();
      continue;
    }
    try {
      const [org, campaign, step, lead, replyTo] = await Promise.all([
        once(
          `org:${send.org_id}`,
          async () =>
            (
              await db
                .from("organizations")
                .select("name, business_address")
                .eq("id", send.org_id)
                .throwOnError()
                .single()
            ).data,
        ),
        once(
          `campaign:${send.campaign_id}`,
          async () =>
            (
              await scoped
                .select("campaigns", "ai_footer")
                .eq("id", send.campaign_id)
                .throwOnError()
                .single()
            ).data as {
              ai_footer: boolean;
            } | null,
        ),
        once(`step:${send.campaign_step_id}`, async () => {
          const { data } = await scoped
            .select("campaign_steps", "draft_id, drafts!inner(title, body, metadata, status)")
            .eq("id", send.campaign_step_id)
            .throwOnError()
            .single();
          return data as {
            drafts: {
              title: string | null;
              body: string;
              metadata: Record<string, unknown>;
              status: string;
            };
          } | null;
        }),
        scoped
          .select("leads", "name, email, unsubscribe_token")
          .eq("id", send.lead_id)
          .throwOnError()
          .single(),
        once(`reply:${send.org_id}`, () => ownerEmail(db, send.org_id)),
      ]);
      const draft = step?.drafts;
      const leadRow = lead.data as {
        name: string | null;
        email: string | null;
        unsubscribe_token: string;
      } | null;
      // Belt and braces: only approved drafts ever go out (spec §6.5).
      if (
        !org ||
        !campaign ||
        !draft ||
        !leadRow?.email ||
        !["approved", "scheduled", "sent"].includes(draft.status)
      ) {
        await scoped
          .update("sends", { status: "skipped", error: "not sendable" })
          .eq("id", send.id)
          .eq("status", "queued")
          .eq("lease_until", send.lease_until)
          .select("id")
          .throwOnError()
          .single();
        continue;
      }
      const email = renderCampaignEmail({
        body: draft.body,
        subject: String(draft.metadata?.subject ?? draft.title ?? org.name),
        preheader: (draft.metadata?.preheader as string | undefined) ?? null,
        firstName: leadRow.name,
        businessName: org.name,
        businessAddress: org.business_address ?? "",
        unsubscribeUrl: `${base}/u/${leadRow.unsubscribe_token}`,
        oneClickUrl: `${base}/api/public/unsubscribe/${leadRow.unsubscribe_token}`,
        clickUrl: (i) => `${base}/r/${send.id}/${i}`,
        aiFooter: campaign?.ai_footer ?? false,
      });
      let providerId: string | null = null;
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3 && !providerId; attempt++) {
        const { data: allowed, error: checkError } = await db.rpc("send_allowed", {
          p_send: send.id,
          p_lease: send.lease_until,
          p_email: leadRow.email,
        });
        if (checkError) throw checkError;
        if (allowed === null) continue delivery;
        if (!allowed) {
          await scoped
            .update("sends", { status: "skipped", error: "No longer eligible" })
            .eq("id", send.id)
            .eq("lease_until", send.lease_until)
            .eq("status", "queued")
            .throwOnError();
          continue delivery;
        }
        try {
          providerId = (
            await provider.send({
              from: fromAddress(org.name, opts.senderEnv),
              to: leadRow.email,
              replyTo: replyTo ?? undefined,
              subject: email.subject,
              html: email.html,
              text: email.text,
              headers: email.headers,
              tags: [
                { name: "org", value: send.org_id },
                { name: "send", value: send.id },
              ],
              idempotencyKey: send.id,
            })
          ).id;
        } catch (e) {
          lastError = e;
          if (e instanceof EmailSendError && e.permanent) break;
        }
      }
      if (!providerId) throw lastError ?? new Error("send failed");

      accepted = true;
      await scoped
        .update("sends", {
          status: "sent",
          provider_message_id: providerId,
          is_mock: provider.isMock,
          subject: email.subject,
          links: email.links,
          sent_at: new Date().toISOString(),
        })
        .eq("id", send.id)
        .eq("status", "queued")
        .eq("lease_until", send.lease_until)
        .select("id")
        .throwOnError()
        .single();
      result.sent++;
      sentOrgs.add(send.org_id);
      await scoped.insert("lead_events", {
        lead_id: send.lead_id!,
        type: "email_sent",
        payload: { subject: email.subject, campaign_id: send.campaign_id, send_id: send.id },
      });
      await track(
        {
          name: "email_sent",
          orgId: send.org_id,
          props: { campaign_id: send.campaign_id, is_mock: provider.isMock },
        },
        db,
      );
    } catch (e) {
      // Never convert an accepted or ambiguous delivery to a definitive rejection.
      // Unconfirmed rows retain their lease and retry with the same idempotency key.
      if (accepted || !(e instanceof EmailSendError && e.permanent)) {
        console.error("Delivery requires reconciliation", send.id);
        if (!accepted) result.failed++;
        continue;
      }
      result.failed++;
      await scoped
        .update("sends", {
          status: "failed",
          error: (e instanceof Error ? e.message : "send failed").slice(0, 500),
        })
        .eq("id", send.id)
        .eq("status", "queued")
        .eq("lease_until", send.lease_until)
        .select("id")
        .throwOnError()
        .single();
    }
  }
  for (const orgId of sentOrgs) await maybeFirstValue(db, orgId);
  return result;
}

/** Replies go to the business owner (spec §3: reply-to = owner email). */
async function ownerEmail(db: ServiceSupabase, orgId: string): Promise<string | null> {
  const { data } = await db
    .from("memberships")
    .select("user_id")
    .eq("org_id", orgId)
    .eq("role", "owner")
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const { data: user } = await db.auth.admin.getUserById(data.user_id);
  return user.user?.email ?? null;
}
