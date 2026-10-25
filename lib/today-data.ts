import "server-only";

import type { ServerSupabase } from "@/lib/db/server";
import { getPrimaryBrand } from "@/lib/brands";
import type { CoreLoopInput } from "@/lib/core-loop";

/** Numbers for Today and the core-loop checklist. */
export async function getCoreLoopInput(
  db: ServerSupabase,
  orgId: string,
): Promise<
  CoreLoopInput & {
    approvedThisWeek: number;
    postedThisWeek: number;
    leadsThisWeek: number;
    hotThisWeek: number;
  }
> {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  // One parallel wave: the brand read and every count go out together.
  const [
    brand,
    generated,
    approved,
    pending,
    approvedWeek,
    postedWeek,
    leads,
    leadsWeek,
    hotWeek,
    sent,
  ] = await Promise.all([
    getPrimaryBrand(db, orgId),
    db
      .from("drafts")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .not("status", "in", "(generating,failed)"),
    db
      .from("drafts")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .in("status", ["approved", "scheduled", "posted", "sent"]),
    db
      .from("drafts")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .in("status", ["pending", "partial"]),
    db
      .from("drafts")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .gte("approved_at", weekAgo),
    db
      .from("drafts")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .gte("posted_at", weekAgo),
    db.from("leads").select("id", { count: "exact", head: true }).eq("org_id", orgId),
    db
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .gte("created_at", weekAgo),
    db
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .eq("score_band", "hot")
      .gte("created_at", weekAgo),
    db
      .from("sends")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .in("status", ["sent", "delivered"]),
  ]);
  return {
    brandProfileDone: !!(brand?.offer && brand?.audience),
    brandTrained: (brand?.document_count ?? 0) > 0 || brand?.summary_status === "approved",
    draftsGenerated: generated.count ?? 0,
    draftsApproved: approved.count ?? 0,
    pendingDrafts: pending.count ?? 0,
    leads: leads.count ?? 0,
    campaignSends: sent.count ?? 0,
    approvedThisWeek: approvedWeek.count ?? 0,
    postedThisWeek: postedWeek.count ?? 0,
    leadsThisWeek: leadsWeek.count ?? 0,
    hotThisWeek: hotWeek.count ?? 0,
  };
}
