import { track } from "../analytics/events";
import type { ServiceSupabase } from "../db/service";
import { withOrg } from "../db/with-org";
import { rescoreLead } from "../leads/capture";

/** Bounce rate above this (over the last 30 days, with enough sends to judge) pauses an org. */
export const BOUNCE_PAUSE_RATE = 0.05;
export const BOUNCE_MIN_SAMPLE = 20;

export interface ResendEvent {
  type: string;
  created_at?: string;
  data?: {
    email_id?: string;
    bounce?: { type?: string; subType?: string; message?: string };
    click?: { link?: string };
  };
}

/**
 * Applies a Resend webhook event to our records (spec §8): hard bounces and
 * spam complaints stop all email to that person immediately; any complaint,
 * or a bounce rate over 5%, pauses the business's sending (one bad tenant can
 * hurt deliverability for everyone) and shows in the founder admin.
 */
export async function applyEmailEvent(db: ServiceSupabase, event: ResendEvent) {
  const messageId = event.data?.email_id;
  if (!messageId) return { handled: false };
  const { data: send } = await db
    .from("sends")
    .select("id, org_id, lead_id, status, opened_at, delivered_at")
    .eq("provider_message_id", messageId)
    .maybeSingle();
  if (!send) return { handled: false };
  const scoped = withOrg(db, send.org_id);
  const now = new Date().toISOString();

  switch (event.type) {
    case "email.delivered":
      if (!send.delivered_at)
        await scoped.update("sends", { status: "delivered", delivered_at: now }).eq("id", send.id);
      break;
    case "email.opened":
      // Indicative only (Apple Mail Privacy Protection opens everything).
      if (!send.opened_at && send.lead_id) {
        await scoped.update("sends", { opened_at: now }).eq("id", send.id);
        await scoped.insert("lead_events", {
          lead_id: send.lead_id,
          type: "email_opened",
          payload: { send_id: send.id },
        });
        await rescoreLead(db, send.org_id, send.lead_id);
      }
      break;
    case "email.bounced": {
      const permanent = (event.data?.bounce?.type ?? "").toLowerCase() === "permanent";
      if (send.lead_id) {
        await scoped.insert("lead_events", {
          lead_id: send.lead_id,
          type: "bounced",
          payload: {
            send_id: send.id,
            permanent,
            reason: event.data?.bounce?.message?.slice(0, 200) ?? null,
          },
        });
      }
      if (permanent) {
        await scoped.update("sends", { status: "bounced" }).eq("id", send.id);
        if (send.lead_id) {
          await scoped.update("leads", { email_bounced_at: now }).eq("id", send.lead_id);
          await stopEnrollments(db, send.org_id, send.lead_id, "bounced");
        }
        await checkBounceRate(db, send.org_id);
      }
      break;
    }
    case "email.complained":
      await scoped.update("sends", { status: "complained" }).eq("id", send.id);
      if (send.lead_id) {
        await scoped
          .update("leads", { complained_at: now, unsubscribed_at: now })
          .eq("id", send.lead_id);
        await scoped.insert("lead_events", {
          lead_id: send.lead_id,
          type: "complained",
          payload: { send_id: send.id },
        });
        await stopEnrollments(db, send.org_id, send.lead_id, "complained");
        await rescoreLead(db, send.org_id, send.lead_id);
      }
      await pauseOrgSending(db, send.org_id, "Someone marked one of your emails as spam.");
      break;
    default:
      return { handled: false };
  }
  return { handled: true };
}

async function stopEnrollments(db: ServiceSupabase, orgId: string, leadId: string, reason: string) {
  await withOrg(db, orgId)
    .update("campaign_enrollments", {
      status: "stopped",
      next_send_at: null,
      stopped_reason: reason,
    })
    .eq("lead_id", leadId)
    .eq("status", "active");
}

export function bounceRateTooHigh(sent: number, bounced: number) {
  return sent >= BOUNCE_MIN_SAMPLE && bounced / sent > BOUNCE_PAUSE_RATE;
}

async function checkBounceRate(db: ServiceSupabase, orgId: string) {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const count = (statuses: string[]) =>
    db
      .from("sends")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .gte("created_at", since)
      .in("status", statuses as never);
  const [all, bounced] = await Promise.all([
    count(["sent", "delivered", "bounced", "complained"]),
    count(["bounced"]),
  ]);
  if (bounceRateTooHigh(all.count ?? 0, bounced.count ?? 0)) {
    await pauseOrgSending(
      db,
      orgId,
      `Too many emails bounced (${bounced.count} of ${all.count} in 30 days). Clean your list before sending again.`,
    );
  }
}

export async function pauseOrgSending(db: ServiceSupabase, orgId: string, reason: string) {
  const { data } = await db
    .from("organizations")
    .update({ email_paused_at: new Date().toISOString(), email_paused_reason: reason })
    .eq("id", orgId)
    .is("email_paused_at", null)
    .select("id");
  if (data?.length) await track({ name: "email_sending_paused", orgId, props: { reason } }, db);
}
