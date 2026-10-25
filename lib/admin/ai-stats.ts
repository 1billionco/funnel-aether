import "server-only";

import type { ServiceSupabase } from "@/lib/db/service";

/** Today's global AI spend (founder admin, spec §6.6). The router blend lives in the guardrail tiles. */
export async function aiStats(db: ServiceSupabase, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const { data: spend } = await db
    .from("ai_daily_spend")
    .select("*")
    .eq("day", today)
    .maybeSingle();
  return {
    spentUsd: Number(spend?.actual_usd ?? 0) + Number(spend?.reserved_usd ?? 0),
    breached: !!spend?.breached_at,
  };
}
