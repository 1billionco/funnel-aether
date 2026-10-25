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
  // Counted in the database (campaign_stats, RLS applies) rather than in JS.
  const { data } = await db.rpc("campaign_stats", { p_org: orgId, p_ids: campaignIds });
  for (const id of campaignIds) stats.set(id, { sent: 0, clicked: 0, bounced: 0, enrolled: 0 });
  for (const r of data ?? [])
    stats.set(r.campaign_id, {
      sent: Number(r.sent),
      clicked: Number(r.clicked),
      bounced: Number(r.bounced),
      enrolled: Number(r.enrolled),
    });
  return stats;
}
