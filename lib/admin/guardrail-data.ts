import "server-only";

import {
  activationFunnel,
  approvalRates,
  costPerActiveUser,
  freeToPaid,
  isActive,
  monthlyChurn,
  nps,
  rag,
  retentionCohorts,
  routerBlend,
  timeToValue,
  type OrgFacts,
  type Rag,
} from "@/lib/analytics/guardrails";
import type { ServiceSupabase } from "@/lib/db/service";

const DAY = 86_400_000;

export interface Tile {
  label: string;
  value: string;
  target: string;
  status: Rag;
  note?: string;
}

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 1000) / 10}%`);
const gbp = (v: number | null) => (v === null ? "—" : `£${v.toFixed(2)}`);
const usd = (v: number) => `$${v.toFixed(2)}`;

/** Everything the founder admin shows (spec §10), computed with the unit-tested guardrail functions. */
export async function loadGuardrails(db: ServiceSupabase, now = new Date()) {
  const since30 = new Date(now.getTime() - 30 * DAY).toISOString();
  const since90 = new Date(now.getTime() - 90 * DAY).toISOString();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

  const tierCount = (tier: "fast" | "smart") =>
    db
      .from("drafts")
      .select("id", { count: "exact", head: true })
      .gte("created_at", since30)
      .eq("tier", tier);

  const [
    { data: orgRows },
    { data: rollup },
    { data: settings },
    { count: fastTier },
    { count: smartTier },
    { data: npsRows },
    { data: feedback },
  ] = await Promise.all([
    db
      .from("organizations")
      .select("id, market, plan, created_at, is_demo, last_active_at")
      .is("deleted_at", null)
      .limit(10_000),
    db.rpc("admin_rollup", { p_since: since90 }),
    db.from("app_settings").select("gbp_per_usd").eq("id", true).single(),
    tierCount("fast"),
    tierCount("smart"),
    db.from("feedback").select("score").eq("kind", "nps").gte("created_at", since90).limit(5000),
    db
      .from("feedback")
      .select("id, kind, score, text, page, created_at, org_id")
      .order("created_at", { ascending: false })
      .limit(30),
  ]);

  const r = (rollup ?? { events: [], activity: [], cost: [] }) as {
    events: { org_id: string; name: string; first_at: string; n: number }[];
    activity: { org_id: string; week: string }[];
    cost: { org_id: string; usd: number }[];
  };
  const firstAt = new Map<string, Map<string, string>>();
  const counts = new Map<string, number>();
  for (const e of r.events) {
    if (!firstAt.has(e.org_id)) firstAt.set(e.org_id, new Map());
    firstAt.get(e.org_id)!.set(e.name, e.first_at);
    counts.set(e.name, (counts.get(e.name) ?? 0) + Number(e.n));
  }
  const orgs: OrgFacts[] = (orgRows ?? []).map((o) => ({
    id: o.id,
    market: o.market,
    plan: o.plan,
    createdAt: o.created_at,
    isDemo: o.is_demo,
    lastActiveAt: o.last_active_at,
    firstValueAt: firstAt.get(o.id)?.get("first_value_reached") ?? null,
  }));
  const demoIds = new Set(orgs.filter((o) => o.isDemo).map((o) => o.id));
  const real = orgs.filter((o) => !o.isDemo);
  const costByOrg = new Map(
    r.cost.filter((c) => !demoIds.has(c.org_id)).map((c) => [c.org_id, Number(c.usd)]),
  );
  const rate = settings?.gbp_per_usd ? Number(settings.gbp_per_usd) : null;

  // Cost per active user / month (last 30 days), split by plan and market.
  const costFor = (pred: (o: OrgFacts) => boolean) => {
    const group = real.filter((o) => pred(o) && isActive(o, now));
    const total = group.reduce((s, o) => s + (costByOrg.get(o.id) ?? 0), 0);
    return {
      perUser: costPerActiveUser(total, group.length, rate),
      totalUsd: total,
      users: group.length,
    };
  };
  const freeCost = costFor((o) => o.plan === "free");
  const ukPaid = costFor((o) => o.plan !== "free" && o.market === "UK");
  const ngPaid = costFor((o) => o.plan !== "free" && o.market === "NG");

  const ttv = timeToValue(orgs);
  const conv = freeToPaid(orgs);
  const paidNow = real.filter((o) => o.plan !== "free").length;
  const cancelledThisMonth = r.events.filter(
    (e) =>
      e.name === "subscription_cancelled" && e.first_at >= monthStart && !demoIds.has(e.org_id),
  ).length;
  const churn = monthlyChurn(paidNow + cancelledThisMonth, cancelledThisMonth);
  const blend = routerBlend(fastTier ?? 0, smartTier ?? 0);
  const rates = approvalRates(
    counts.get("draft_generated") ?? 0,
    counts.get("draft_approved") ?? 0,
    counts.get("draft_edited_before_approve") ?? 0,
  );
  const costNote = rate ? "AI only, last 30 days" : "Set the £/$ rate below to see pounds";

  const tiles: Tile[] = [
    {
      label: "Time to value (median)",
      value: ttv.medianDays === null ? "—" : `${ttv.medianDays.toFixed(1)} days`,
      target: "≤ 7 days",
      status: rag(ttv.medianDays, 7, "max"),
      note: `${ttv.reached} of ${ttv.total} businesses reached first value`,
    },
    {
      label: "Free → paid",
      value: pct(conv.rate),
      target: "5% (4–7%)",
      status: rag(conv.rate, 0.05, "min"),
      note: `${conv.paid} paying of ${conv.total}`,
    },
    {
      label: "Paid churn this month",
      value: pct(churn),
      target: "≤ 3.5%",
      status: rag(churn, 0.035, "max"),
      note: churn === null ? "No paying businesses yet" : `${cancelledThisMonth} cancelled`,
    },
    {
      label: "AI support deflection",
      value: "—",
      target: "≥ 70%",
      status: "none",
      note: "Not yet instrumented: there's no support assistant in this build",
    },
    {
      label: "Free cost per active user / month",
      value: rate
        ? gbp(freeCost.perUser)
        : usd(freeCost.users ? freeCost.totalUsd / freeCost.users : 0),
      target: "≤ £0.30",
      status: rag(freeCost.perUser, 0.3, "max"),
      note: `${freeCost.users} active free · ${costNote}`,
    },
    {
      label: "Paying cost per user / month (UK)",
      value: rate ? gbp(ukPaid.perUser) : usd(ukPaid.users ? ukPaid.totalUsd / ukPaid.users : 0),
      target: "≈ £2.85",
      status: rag(ukPaid.perUser, 2.85, "max"),
      note: `${ukPaid.users} active · ${costNote}`,
    },
    {
      label: "Paying cost per user / month (NG)",
      value: rate ? gbp(ngPaid.perUser) : usd(ngPaid.users ? ngPaid.totalUsd / ngPaid.users : 0),
      target: "≈ £1.95",
      status: rag(ngPaid.perUser, 1.95, "max"),
      note: `${ngPaid.users} active · ${costNote}`,
    },
    {
      label: "Router blend (fast share, 30 days)",
      value: pct(blend),
      target: "≈ 85%",
      status: rag(blend, 0.85, "min", 0.1),
    },
    {
      label: "Approval rate",
      value: pct(rates.approval),
      target: "track",
      status: "none",
      note: `Edited before approving: ${pct(rates.editBeforeApprove)}`,
    },
  ];

  const reached = new Map<string, Set<string>>();
  for (const [orgId, names] of firstAt) reached.set(orgId, new Set(names.keys()));
  const activity = new Map<string, string[]>();
  for (const a of r.activity) activity.set(a.org_id, [...(activity.get(a.org_id) ?? []), a.week]);

  return {
    tiles,
    funnel: activationFunnel(orgs, reached),
    cohorts: retentionCohorts(orgs, activity, 8, now),
    nps: nps((npsRows ?? []).map((f) => Number(f.score))),
    npsResponses: (npsRows ?? []).length,
    feedback: feedback ?? [],
    gbpPerUsd: rate,
  };
}
