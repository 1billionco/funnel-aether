import "server-only";

import { modelFor } from "@/lib/ai";
import { OUTPUT_TYPES, tokensFor, type OutputType } from "@/lib/ai/output-types";
import { chooseTier } from "@/lib/ai/router";
import { getModelPrices } from "@/lib/ai/telemetry";
import { estimateGeneration } from "@/lib/credits/meter";
import { limit, type PlanSubject } from "@/lib/credits/plans";
import type { ServiceSupabase } from "@/lib/db/service";
import { parseEnv, services } from "@/lib/env";

/** Typical credits per output type and version count (index = versions − 1), shown before generating (spec §5). */
export async function typicalEstimates(
  db: ServiceSupabase | null,
  org: PlanSubject & { is_demo?: boolean },
): Promise<Record<OutputType, number[]>> {
  const env = parseEnv();
  const mock = services(env).llm === "mock" || org.is_demo;
  const prices = db && !mock ? await getModelPrices(db) : new Map();
  const out = {} as Record<OutputType, number[]>;
  for (const type of Object.keys(OUTPUT_TYPES) as OutputType[]) {
    const tier = chooseTier({ org, outputType: type }).tier;
    const spec = OUTPUT_TYPES[type];
    out[type] = Array.from({ length: spec.maxVariants }, (_, i) => {
      const tokens = tokensFor(spec, i + 1);
      return estimateGeneration({
        price: mock ? undefined : prices.get(modelFor(tier, env)),
        inputTokens: 2500, // brand block + samples + brief, typical
        maxOutputTokens: tokens.max,
        typicalOutputTokens: tokens.typical,
        creditValueUsd: env.CREDIT_VALUE_USD,
      }).typicalMillicredits;
    });
  }
  return out;
}

/**
 * Drafts the plan still allows today (null = no daily limit). Counts the same
 * reservations `reserve_generation` enforces against, so the Create screen can
 * warn before you pick more channels than you have left.
 */
export async function draftsLeftToday(
  db: ServiceSupabase | null,
  org: PlanSubject & { id: string },
): Promise<number | null> {
  const cap = limit(org, "daily_generations");
  if (!Number.isFinite(cap)) return null;
  if (!db) return cap;
  const today = new Date().toISOString().slice(0, 10);
  const { count } = await db
    .from("generation_reservations")
    .select("id", { count: "exact", head: true })
    .eq("org_id", org.id)
    .eq("day", today)
    .neq("status", "refunded");
  return Math.max(0, cap - (count ?? 0));
}
