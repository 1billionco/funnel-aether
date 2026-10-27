import { limit, type PlanId, type PlanSubject } from "./plans";

/** What each plan includes, in plain words, from the one plans config (billing page and /pricing). */
export function planLines(plan: PlanId, market: PlanSubject["market"]) {
  const s: PlanSubject = { plan, market };
  const n = (v: number) => (Number.isFinite(v) ? v.toLocaleString("en-GB") : "Unlimited");
  const one = (v: number, word: string, plural = `${word}s`) =>
    `${n(v)} ${v === 1 ? word : plural}`;
  return [
    `${n(limit(s, "monthly_credits_milli") / 1000)} AI credits a month${plan === "free" ? " (fast model)" : ""}`,
    `${n(limit(s, "contacts"))} contacts`,
    one(limit(s, "brands"), "brand"),
    one(limit(s, "active_sequences"), "active email sequence"),
    limit(s, "analytics_days") >= 365 ? "12 months of analytics" : "7 days of analytics",
    one(limit(s, "seats"), "seat"),
  ];
}
