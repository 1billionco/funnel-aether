import type { ServiceSupabase } from "../db/service";
import type { Json } from "../db/types";
import { weekStart } from "./guardrails";
import { detectAnomalies, weeklyHeadline, type WeekMetrics } from "./weekly";

type JsonDoc = NonNullable<Json>;

const DAY = 86_400_000;

async function metrics(db: ServiceSupabase, orgId: string, from: Date, to: Date) {
  const { data } = await db.rpc("org_metrics", {
    p_org: orgId,
    p_from: from.toISOString(),
    p_to: to.toISOString(),
  });
  return (data ?? {}) as unknown as WeekMetrics;
}

/** Summary for the last full week (Monday to Sunday, UTC) of one business. Idempotent per week. */
export async function writeWeeklySummary(db: ServiceSupabase, orgId: string, now = new Date()) {
  const thisWeek = weekStart(now);
  const from = new Date(thisWeek.getTime() - 7 * DAY);
  const before = new Date(from.getTime() - 7 * DAY);
  const [current, previous] = await Promise.all([
    metrics(db, orgId, from, thisWeek),
    metrics(db, orgId, before, from),
  ]);
  const row = {
    org_id: orgId,
    week_start: from.toISOString().slice(0, 10),
    headline: weeklyHeadline(current),
    metrics: current as unknown as JsonDoc,
    previous: previous as unknown as JsonDoc,
    anomalies: detectAnomalies(current, previous) as unknown as JsonDoc,
  };
  const { error } = await db
    .from("weekly_summaries")
    .upsert(row, { onConflict: "org_id,week_start" });
  if (error) throw new Error(`weekly summary for ${orgId}: ${error.message}`);
  return row;
}

/** All live businesses active in the last 60 days (dormant ones don't need a summary). */
export async function writeAllWeeklySummaries(db: ServiceSupabase, now = new Date(), limit = 5000) {
  const { data: orgs } = await db
    .from("organizations")
    .select("id")
    .is("deleted_at", null)
    .not("onboarding_completed_at", "is", null)
    .gte("last_active_at", new Date(now.getTime() - 60 * DAY).toISOString())
    .limit(limit);
  let done = 0;
  for (const o of orgs ?? []) {
    try {
      await writeWeeklySummary(db, o.id, now);
      done++;
    } catch (e) {
      console.error(e instanceof Error ? e.message : e);
    }
  }
  return done;
}

/** True at 06:00 Europe/London on a Monday (the cron runs at 05:00 and 06:00 UTC to cover BST). */
export function isMondaySixLondon(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const weekday = parts.find((p) => p.type === "weekday")?.value;
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  return weekday === "Mon" && hour === 6;
}
