import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../db/types";
import type { Audience } from "./rules";

type Db = SupabaseClient<Database>;
export type Campaign = Database["public"]["Tables"]["campaigns"]["Row"];

/**
 * Leads matching a campaign audience; with `emailable`, only people we may
 * email (consent, not unsubscribed, bounced or complained). Works with the
 * user client (RLS) and the service client (always scoped by org_id here).
 */
// PostgREST filter builders differ by select shape; only these four methods are used.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FilterFn = (...args: any[]) => any;

export function audienceQuery<
  Q extends { eq: FilterFn; in: FilterFn; is: FilterFn; not: FilterFn },
>(query: Q, orgId: string, a: Audience, emailable: boolean): Q {
  let q = query.eq("org_id", orgId) as Q;
  if (a.bands.length) q = q.in("score_band", a.bands) as Q;
  if (a.statuses.length) q = q.in("status", a.statuses) as Q;
  if (a.sources.length) q = q.in("source", a.sources) as Q;
  if (a.formId) q = q.eq("form_id", a.formId) as Q;
  if (emailable) {
    q = q
      .eq("email_marketing_consent", true)
      .not("email", "is", null)
      .is("unsubscribed_at", null)
      .is("email_bounced_at", null)
      .is("complained_at", null) as Q;
  }
  return q;
}

export async function audienceCounts(db: Db, orgId: string, a: Audience) {
  const [all, emailable] = await Promise.all([
    audienceQuery(db.from("leads").select("id", { count: "exact", head: true }), orgId, a, false),
    audienceQuery(db.from("leads").select("id", { count: "exact", head: true }), orgId, a, true),
  ]);
  return { matching: all.count ?? 0, emailable: emailable.count ?? 0 };
}

export interface StepView {
  id: string;
  position: number;
  delay_hours: number;
  draft: {
    id: string;
    title: string | null;
    status: string;
    type: string;
    body: string;
    metadata: Record<string, unknown>;
  };
}

export async function loadCampaign(db: Db, orgId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [{ data: campaign }, { data: steps }] = await Promise.all([
    db
      .from("campaigns")
      .select("*")
      .eq("org_id", orgId)
      .eq("id", id)
      .is("deleted_at", null)
      .maybeSingle(),
    db
      .from("campaign_steps")
      .select(
        "id, position, delay_hours, draft:drafts!inner(id, title, status, type, body, metadata)",
      )
      .eq("org_id", orgId)
      .eq("campaign_id", id)
      .order("position"),
  ]);
  if (!campaign) return null;
  return { campaign: campaign as Campaign, steps: (steps ?? []) as unknown as StepView[] };
}

/** Per-campaign totals for the list and the builder. */
export async function campaignStats(db: Db, orgId: string, campaignIds: string[]) {
  const stats = new Map<
    string,
    { sent: number; clicked: number; bounced: number; enrolled: number }
  >();
  if (!campaignIds.length) return stats;
  const [{ data: sends }, { data: enrolments }] = await Promise.all([
    db
      .from("sends")
      .select("campaign_id, status, clicked_at")
      .eq("org_id", orgId)
      .in("campaign_id", campaignIds)
      .limit(10_000),
    db
      .from("campaign_enrollments")
      .select("campaign_id")
      .eq("org_id", orgId)
      .in("campaign_id", campaignIds)
      .limit(10_000),
  ]);
  for (const id of campaignIds) stats.set(id, { sent: 0, clicked: 0, bounced: 0, enrolled: 0 });
  for (const s of sends ?? []) {
    const row = stats.get(s.campaign_id)!;
    if (["sent", "delivered", "bounced", "complained"].includes(s.status)) row.sent++;
    if (s.clicked_at) row.clicked++;
    if (s.status === "bounced") row.bounced++;
  }
  for (const e of enrolments ?? []) stats.get(e.campaign_id)!.enrolled++;
  return stats;
}
