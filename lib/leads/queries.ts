import "server-only";

import type { ServerSupabase } from "@/lib/db/server";
import type { Database } from "@/lib/db/types";

export type Lead = Database["public"]["Tables"]["leads"]["Row"];
export type LeadEvent = Database["public"]["Tables"]["lead_events"]["Row"];
export type LeadForm = Database["public"]["Tables"]["forms"]["Row"];
export type ScoreBand = Database["public"]["Enums"]["score_band"];
export type LeadStatus = Database["public"]["Enums"]["lead_status"];

export interface LeadFilters {
  q?: string;
  band?: ScoreBand;
  status?: LeadStatus;
  source?: Database["public"]["Enums"]["lead_source"];
  page?: number;
  pageSize?: number;
}

/** Lead list under RLS (members only). Search covers name, email, phone and company. */
export async function listLeads(db: ServerSupabase, orgId: string, f: LeadFilters) {
  const pageSize = f.pageSize ?? 25;
  const page = Math.max(1, f.page ?? 1);
  let query = db
    .from("leads")
    .select("*", { count: "exact" })
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1);
  if (f.band) query = query.eq("score_band", f.band);
  if (f.status) query = query.eq("status", f.status);
  if (f.source) query = query.eq("source", f.source);
  // Quoted PostgREST values; characters with filter meaning are stripped first.
  const q = f.q
    ?.trim()
    .replace(/[%,()*"\\]/g, " ")
    .trim()
    .slice(0, 80);
  if (q)
    query = query.or(
      ["name", "email", "phone", "company"].map((c) => `${c}.ilike."%${q}%"`).join(","),
    );
  const { data, count } = await query;
  return { leads: (data ?? []) as Lead[], total: count ?? 0, page, pageSize };
}

export async function getLead(db: ServerSupabase, orgId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [{ data: lead }, { data: events }] = await Promise.all([
    db.from("leads").select("*").eq("org_id", orgId).eq("id", id).maybeSingle(),
    db
      .from("lead_events")
      .select("*")
      .eq("org_id", orgId)
      .eq("lead_id", id)
      .order("at", { ascending: false })
      .limit(100),
  ]);
  if (!lead) return null;
  return { lead: lead as Lead, events: (events ?? []) as LeadEvent[] };
}

export async function listForms(db: ServerSupabase, orgId: string) {
  const { data } = await db
    .from("forms")
    .select("*")
    .eq("org_id", orgId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  return (data ?? []) as LeadForm[];
}

export async function countLeads(db: ServerSupabase, orgId: string) {
  const { count } = await db
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId);
  return count ?? 0;
}

/** Hot leads from the last 7 days, for Today. */
export async function recentHotLeads(db: ServerSupabase, orgId: string, limit = 3) {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data } = await db
    .from("leads")
    .select("id, name, email, phone, score, score_band, score_reasons, created_at, source")
    .eq("org_id", orgId)
    .eq("score_band", "hot")
    .gte("created_at", weekAgo)
    .order("score", { ascending: false })
    .limit(limit);
  return data ?? [];
}
