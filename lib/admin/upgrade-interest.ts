import "server-only";

import type { ServiceSupabase } from "@/lib/db/service";

export interface UpgradeInterest {
  clicks: number;
  businesses: number;
  byPlan: { plan: string; UK: number; NG: number }[];
}

/**
 * Willingness to pay before anyone is charged (D-075): every "Choose a plan" click
 * is an `upgrade_clicked` event, even while payments are off. Counts distinct
 * businesses per plan and country over 90 days; demo businesses are left out.
 */
export async function loadUpgradeInterest(db: ServiceSupabase, now = new Date()) {
  const since = new Date(now.getTime() - 90 * 86_400_000).toISOString();
  const { data: events } = await db
    .from("events")
    .select("org_id, props")
    .eq("name", "upgrade_clicked")
    .gte("at", since)
    .not("org_id", "is", null)
    .limit(5000);
  const ids = [...new Set((events ?? []).map((e) => e.org_id!))];
  const { data: orgs } = ids.length
    ? await db.from("organizations").select("id, market, is_demo").in("id", ids)
    : { data: [] };
  const orgInfo = new Map((orgs ?? []).map((o) => [o.id, o]));
  const seen = new Map<string, Set<string>>(); // plan|market → businesses
  let clicks = 0;
  for (const e of events ?? []) {
    const org = orgInfo.get(e.org_id!);
    if (!org || org.is_demo) continue;
    clicks++;
    const plan = String((e.props as { plan?: string } | null)?.plan ?? "unknown");
    const key = `${plan}|${org.market}`;
    if (!seen.has(key)) seen.set(key, new Set());
    seen.get(key)!.add(org.id);
  }
  const plans = ["growth", "advanced"];
  const businesses = new Set([...seen.values()].flatMap((s) => [...s])).size;
  return {
    clicks,
    businesses,
    byPlan: plans.map((plan) => ({
      plan,
      UK: seen.get(`${plan}|UK`)?.size ?? 0,
      NG: seen.get(`${plan}|NG`)?.size ?? 0,
    })),
  } satisfies UpgradeInterest;
}
