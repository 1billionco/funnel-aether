/**
 * Founder admin guardrails (spec §10). Pure functions over plain data so every
 * tile is unit-tested; the admin page only loads rows and calls these.
 */
export type Rag = "green" | "amber" | "red" | "none";

/** Target direction: "max" = must stay at or below target; "min" = at or above. */
export function rag(
  value: number | null,
  target: number,
  direction: "max" | "min",
  tolerance = 0.2,
): Rag {
  if (value === null || !Number.isFinite(value)) return "none";
  const eps = Math.abs(target) * 1e-9; // so 0.04 counts as "within 20%" of 0.05
  if (direction === "max") {
    if (value <= target + eps) return "green";
    return value <= target * (1 + tolerance) + eps ? "amber" : "red";
  }
  if (value >= target - eps) return "green";
  return value >= target * (1 - tolerance) - eps ? "amber" : "red";
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const DAY = 86_400_000;

export interface OrgFacts {
  id: string;
  market: "UK" | "NG";
  plan: "free" | "growth" | "advanced";
  createdAt: string;
  isDemo?: boolean;
  /** When first_value_reached fired, if it has. */
  firstValueAt?: string | null;
  lastActiveAt?: string | null;
}

/** Median days from sign-up to first value, among orgs that reached it (guardrail ≤ 7). */
export function timeToValue(orgs: OrgFacts[]) {
  const real = orgs.filter((o) => !o.isDemo);
  const days = real
    .filter((o) => o.firstValueAt)
    .map((o) => (new Date(o.firstValueAt!).getTime() - new Date(o.createdAt).getTime()) / DAY);
  return { medianDays: median(days), reached: days.length, total: real.length };
}

/** Share of (non-demo) orgs on a paid plan (hypothesis 5%, band 4–7%). */
export function freeToPaid(orgs: OrgFacts[]) {
  const real = orgs.filter((o) => !o.isDemo);
  if (!real.length) return { rate: null, paid: 0, total: 0 };
  const paid = real.filter((o) => o.plan !== "free").length;
  return { rate: paid / real.length, paid, total: real.length };
}

/** Monthly paid churn: cancellations this month ÷ paying orgs at the start of the month (≤ 3.5%). */
export function monthlyChurn(paidAtStart: number, cancelledThisMonth: number) {
  return paidAtStart > 0 ? cancelledThisMonth / paidAtStart : null;
}

/** Orgs active in the last 30 days. */
export function isActive(o: OrgFacts, now = new Date()) {
  return !!o.lastActiveAt && now.getTime() - new Date(o.lastActiveAt).getTime() <= 30 * DAY;
}

/**
 * AI cost per active user per month in GBP. Infrastructure isn't included
 * (we can't measure it per user), so the tile says "AI only".
 * Returns null when there are no active users or no exchange rate is set.
 */
export function costPerActiveUser(totalUsd: number, activeUsers: number, gbpPerUsd: number | null) {
  if (!activeUsers || !gbpPerUsd) return null;
  return (totalUsd * gbpPerUsd) / activeUsers;
}

/** Fast-model share of routed generations (target ≈ 85%). */
export function routerBlend(fast: number, smart: number) {
  return fast + smart ? fast / (fast + smart) : null;
}

export function approvalRates(generated: number, approved: number, editedBeforeApprove: number) {
  return {
    approval: generated ? approved / generated : null,
    editBeforeApprove: approved ? editedBeforeApprove / approved : null,
  };
}

/** Activation funnel steps, in core-loop order (spec §1). */
export const FUNNEL_STEPS = [
  { event: "signed_up", label: "Signed up" },
  { event: "onboarding_completed", label: "Finished setup" },
  { event: "draft_generated", label: "First AI draft" },
  { event: "draft_approved", label: "Approved a draft" },
  { event: "lead_captured", label: "Captured a lead" },
  { event: "email_sent", label: "Sent a campaign email" },
] as const;

/** Orgs (or users, for sign-up) reaching each step, per market. `reached` maps orgId → event names. */
export function activationFunnel(orgs: OrgFacts[], reached: Map<string, Set<string>>) {
  const markets = ["UK", "NG"] as const;
  return markets.map((market) => {
    const list = orgs.filter((o) => o.market === market && !o.isDemo);
    return {
      market,
      steps: FUNNEL_STEPS.map((s) => ({
        label: s.label,
        count:
          s.event === "signed_up"
            ? list.length
            : list.filter((o) => reached.get(o.id)?.has(s.event)).length,
      })),
    };
  });
}

/** Monday 00:00 UTC of the week containing `d`. */
export function weekStart(d: Date) {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (x.getUTCDay() + 6) % 7;
  return new Date(x.getTime() - dow * DAY);
}

/**
 * Weekly retention cohorts: orgs grouped by sign-up week; for each later week,
 * the share with any activity. `activity` maps orgId → activity timestamps.
 */
export function retentionCohorts(
  orgs: OrgFacts[],
  activity: Map<string, string[]>,
  weeks = 6,
  now = new Date(),
) {
  const thisWeek = weekStart(now).getTime();
  const cohorts = new Map<number, OrgFacts[]>();
  for (const o of orgs.filter((x) => !x.isDemo)) {
    const w = weekStart(new Date(o.createdAt)).getTime();
    if (thisWeek - w > (weeks - 1) * 7 * DAY) continue;
    cohorts.set(w, [...(cohorts.get(w) ?? []), o]);
  }
  return [...cohorts.entries()]
    .sort(([a], [b]) => a - b)
    .map(([w, members]) => {
      const span = Math.round((thisWeek - w) / (7 * DAY));
      const cells = Array.from({ length: span + 1 }, (_, n) => {
        const from = w + n * 7 * DAY;
        const to = from + 7 * DAY;
        const active = members.filter((o) =>
          (activity.get(o.id) ?? []).some((t) => {
            const ms = new Date(t).getTime();
            return ms >= from && ms < to;
          }),
        ).length;
        return active / members.length;
      });
      return { weekOf: new Date(w).toISOString().slice(0, 10), size: members.length, cells };
    });
}

/** NPS = % promoters (9–10) − % detractors (0–6). */
export function nps(scores: number[]) {
  const valid = scores.filter((s) => Number.isInteger(s) && s >= 0 && s <= 10);
  if (!valid.length) return null;
  const promoters = valid.filter((s) => s >= 9).length;
  const detractors = valid.filter((s) => s <= 6).length;
  return Math.round(((promoters - detractors) / valid.length) * 100);
}
