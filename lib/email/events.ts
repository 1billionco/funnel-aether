import { track } from "../analytics/events";
import type { ServiceSupabase } from "../db/service";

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
export async function applyEmailEvent(db: ServiceSupabase, event: ResendEvent, eventId?: string) {
  const messageId = event.data?.email_id;
  if (
    !messageId ||
    !["email.delivered", "email.opened", "email.bounced", "email.complained"].includes(event.type)
  )
    return { handled: false };
  const permanent = event.data?.bounce?.type?.toLowerCase() === "permanent";
  const { data, error } = await db.rpc("apply_delivery_event", {
    p_message: messageId,
    p_kind: event.type,
    p_event: eventId ?? [messageId, event.type, permanent].join(":"),
    p_permanent: permanent,
    p_reason: event.data?.bounce?.message?.slice(0, 200) ?? "",
  });
  if (error) throw error;
  const outcome = data as {
    handled: boolean;
    org?: string;
    lead?: string;
    rescore?: boolean;
    paused?: boolean;
  };
  if (outcome.org) {
    if (outcome.paused) await track({ name: "email_sending_paused", orgId: outcome.org }, db);
    if (outcome.rescore && outcome.lead) await rescoreLead(db, outcome.org, outcome.lead);
    if (event.type === "email.bounced" && permanent) await checkBounceRate(db, outcome.org);
  }
  return { handled: outcome.handled };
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
