import { describe, expect, it } from "vitest";

import {
  activationFunnel,
  approvalRates,
  costPerActiveUser,
  freeToPaid,
  isActive,
  median,
  monthlyChurn,
  nps,
  rag,
  retentionCohorts,
  routerBlend,
  timeToValue,
  weekStart,
  type OrgFacts,
} from "@/lib/analytics/guardrails";
import { detectAnomalies, weeklyHeadline, type WeekMetrics } from "@/lib/analytics/weekly";

const now = new Date("2026-10-28T12:00:00Z"); // a Wednesday
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();

// Seeded-style data: 10 real orgs (6 UK, 4 NG) plus one demo that must be ignored.
const orgs: OrgFacts[] = [
  {
    id: "u1",
    market: "UK",
    plan: "growth",
    createdAt: daysAgo(30),
    firstValueAt: daysAgo(29),
    lastActiveAt: daysAgo(1),
  },
  {
    id: "u2",
    market: "UK",
    plan: "free",
    createdAt: daysAgo(20),
    firstValueAt: daysAgo(17),
    lastActiveAt: daysAgo(2),
  },
  {
    id: "u3",
    market: "UK",
    plan: "free",
    createdAt: daysAgo(15),
    firstValueAt: daysAgo(5),
    lastActiveAt: daysAgo(40),
  },
  {
    id: "u4",
    market: "UK",
    plan: "free",
    createdAt: daysAgo(10),
    firstValueAt: null,
    lastActiveAt: daysAgo(3),
  },
  {
    id: "u5",
    market: "UK",
    plan: "free",
    createdAt: daysAgo(9),
    firstValueAt: daysAgo(8),
    lastActiveAt: daysAgo(1),
  },
  {
    id: "u6",
    market: "UK",
    plan: "free",
    createdAt: daysAgo(2),
    firstValueAt: null,
    lastActiveAt: daysAgo(0),
  },
  {
    id: "n1",
    market: "NG",
    plan: "free",
    createdAt: daysAgo(25),
    firstValueAt: daysAgo(24),
    lastActiveAt: daysAgo(4),
  },
  {
    id: "n2",
    market: "NG",
    plan: "free",
    createdAt: daysAgo(12),
    firstValueAt: null,
    lastActiveAt: daysAgo(11),
  },
  {
    id: "n3",
    market: "NG",
    plan: "free",
    createdAt: daysAgo(6),
    firstValueAt: null,
    lastActiveAt: daysAgo(6),
  },
  {
    id: "n4",
    market: "NG",
    plan: "growth",
    createdAt: daysAgo(3),
    firstValueAt: daysAgo(3),
    lastActiveAt: daysAgo(0),
  },
  {
    id: "demo",
    market: "UK",
    plan: "growth",
    createdAt: daysAgo(40),
    firstValueAt: daysAgo(40),
    isDemo: true,
    lastActiveAt: daysAgo(0),
  },
];

describe("RAG status", () => {
  it("max targets: green at or under, amber within 20%, red beyond", () => {
    expect(rag(7, 7, "max")).toBe("green");
    expect(rag(8.4, 7, "max")).toBe("amber");
    expect(rag(8.5, 7, "max")).toBe("red");
  });
  it("min targets: green at or over, amber within 20% under, red below", () => {
    expect(rag(0.05, 0.05, "min")).toBe("green");
    expect(rag(0.04, 0.05, "min")).toBe("amber");
    expect(rag(0.039, 0.05, "min")).toBe("red");
  });
  it("no data is 'none', not red", () => {
    expect(rag(null, 7, "max")).toBe("none");
  });
});

describe("guardrail tiles from seeded data", () => {
  it("median time-to-value ignores demos and orgs that haven't got there", () => {
    // Days to value: u1 1, u2 3, u3 10, u5 1, n1 1, n4 0 → sorted 0,1,1,1,3,10 → median 1.
    expect(timeToValue(orgs)).toEqual({ medianDays: 1, reached: 6, total: 10 });
    expect(median([5, 1, 3])).toBe(3);
    expect(median([])).toBeNull();
  });

  it("free-to-paid conversion", () => {
    expect(freeToPaid(orgs)).toEqual({ rate: 0.2, paid: 2, total: 10 });
    expect(freeToPaid([]).rate).toBeNull();
  });

  it("monthly churn", () => {
    expect(monthlyChurn(40, 1)).toBe(0.025);
    expect(monthlyChurn(0, 0)).toBeNull();
  });

  it("AI cost per active free user, in pounds", () => {
    const activeFree = orgs.filter((o) => o.plan === "free" && !o.isDemo && isActive(o, now));
    expect(activeFree.map((o) => o.id)).toEqual(["u2", "u4", "u5", "u6", "n1", "n2", "n3"]);
    expect(costPerActiveUser(2.8, activeFree.length, 0.75)).toBeCloseTo(0.3, 5);
    expect(costPerActiveUser(2.8, activeFree.length, null)).toBeNull();
    expect(costPerActiveUser(2.8, 0, 0.75)).toBeNull();
  });

  it("router blend and approval rates", () => {
    expect(routerBlend(85, 15)).toBe(0.85);
    expect(routerBlend(0, 0)).toBeNull();
    expect(approvalRates(20, 12, 3)).toEqual({ approval: 0.6, editBeforeApprove: 0.25 });
    expect(approvalRates(0, 0, 0)).toEqual({ approval: null, editBeforeApprove: null });
  });

  it("activation funnel by market", () => {
    const reached = new Map<string, Set<string>>([
      [
        "u1",
        new Set([
          "onboarding_completed",
          "draft_generated",
          "draft_approved",
          "lead_captured",
          "email_sent",
        ]),
      ],
      ["u2", new Set(["onboarding_completed", "draft_generated", "draft_approved"])],
      ["n1", new Set(["onboarding_completed", "draft_generated"])],
      ["demo", new Set(["onboarding_completed"])],
    ]);
    const [uk, ng] = activationFunnel(orgs, reached);
    expect(uk!.steps.map((s) => s.count)).toEqual([6, 2, 2, 2, 1, 1]);
    expect(ng!.steps.map((s) => s.count)).toEqual([4, 1, 1, 0, 0, 0]);
  });

  it("weekly retention cohorts", () => {
    expect(weekStart(now).toISOString()).toBe("2026-10-26T00:00:00.000Z");
    const activity = new Map<string, string[]>([
      ["u5", [daysAgo(9), daysAgo(1)]],
      ["n2", [daysAgo(12)]],
      ["n3", [daysAgo(6)]],
    ]);
    const rows = retentionCohorts(orgs, activity, 3, now);
    // Cohorts in the last 3 weeks: week of 12 Oct (n2 is 16 Oct… sorted by week).
    expect(rows.map((r) => r.weekOf)).toEqual(["2026-10-12", "2026-10-19", "2026-10-26"]);
    const w19 = rows.find((r) => r.weekOf === "2026-10-19")!;
    // u5 (19 Oct), n3 (22 Oct) and n4 (Sun 25 Oct): u5 and n3 active in week 0; u5 in week 1.
    expect(w19.size).toBe(3);
    expect(w19.cells[0]).toBeCloseTo(2 / 3);
    expect(w19.cells[1]).toBeCloseTo(1 / 3);
  });

  it("NPS", () => {
    expect(nps([10, 9, 8, 7, 6, 0])).toBe(0);
    expect(nps([10, 10, 9, 5])).toBe(50);
    expect(nps([])).toBeNull();
  });
});

const quiet: WeekMetrics = {
  leads: 0,
  hotLeads: 0,
  customers: 0,
  approved: 0,
  posted: 0,
  emailsSent: 0,
  clicks: 0,
  unsubscribes: 0,
  bounces: 0,
};

describe("weekly summary", () => {
  it("writes a plain headline from the numbers", () => {
    expect(
      weeklyHeadline({
        ...quiet,
        leads: 7,
        hotLeads: 2,
        approved: 4,
        emailsSent: 30,
        clicks: 3,
        customers: 1,
      }),
    ).toBe(
      "This week you captured 7 leads (2 hot), approved 4 drafts and sent 30 emails; 3 people clicked a link. 1 lead became a customer.",
    );
    expect(weeklyHeadline(quiet)).toBe("A quiet week: no new leads, approvals or emails.");
  });

  it("flags a 40% drop in leads, but not on tiny numbers", () => {
    const a = detectAnomalies({ ...quiet, leads: 6 }, { ...quiet, leads: 10 });
    expect(a[0]).toMatchObject({ metric: "leads", kind: "drop" });
    expect(a[0]!.text).toBe("Leads are down 40% on last week (6 vs 10).");
    expect(detectAnomalies({ ...quiet, leads: 1 }, { ...quiet, leads: 3 })).toEqual([]);
  });

  it("flags bounces and unsubscribes once there's enough sent", () => {
    const a = detectAnomalies({ ...quiet, emailsSent: 50, bounces: 2, unsubscribes: 2 }, quiet);
    expect(a.map((x) => x.metric)).toEqual(["bounces", "unsubscribes"]);
    expect(detectAnomalies({ ...quiet, emailsSent: 10, bounces: 5 }, quiet)).toEqual([]);
  });

  it("notices when approvals stop", () => {
    expect(detectAnomalies(quiet, { ...quiet, approved: 4 }).map((x) => x.metric)).toEqual([
      "approved",
    ]);
  });
});

describe("NPS prompt timing", () => {
  it("asks at day 7 and day 30, once each", async () => {
    const { npsDue } = await import("@/lib/analytics/nps");
    const signup = "2026-10-01T00:00:00Z";
    const at = (d: number) => new Date(Date.parse(signup) + d * 86_400_000);
    expect(npsDue(signup, [], at(3))).toBeNull();
    expect(npsDue(signup, [], at(8))).toBe(7);
    expect(npsDue(signup, [at(8)], at(9))).toBeNull();
    expect(npsDue(signup, [at(8)], at(31))).toBe(30);
    expect(npsDue(signup, [at(8), at(31)], at(40))).toBeNull();
    // Missed day 7 entirely: only the latest milestone is asked.
    expect(npsDue(signup, [], at(45))).toBe(30);
  });
});
