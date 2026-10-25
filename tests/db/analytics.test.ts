import { beforeAll, describe, expect, it } from "vitest";

import { weekStart } from "@/lib/analytics/guardrails";
import { writeWeeklySummary } from "@/lib/analytics/weekly-job";
import type { ServiceSupabase } from "@/lib/db/service";
import { captureLead } from "@/lib/leads/capture";

import { anonClient, createUserWithOrg, serviceClient } from "../support/supabase";

type Tenant = Awaited<ReturnType<typeof createUserWithOrg>>;
let db: ServiceSupabase;
let a: Tenant;
let b: Tenant;
const DAY = 86_400_000;

beforeAll(async () => {
  db = serviceClient() as unknown as ServiceSupabase;
  a = await createUserWithOrg("anA", "UK");
  b = await createUserWithOrg("anB", "NG");
});

async function addLead(
  t: Tenant,
  email: string,
  daysAgo: number,
  source: "form" | "manual" = "form",
) {
  const r = await captureLead(db, {
    org: { id: t.org.id, plan: "free", market: t.org.market },
    source,
    email,
    name: "X",
  });
  if (!r.ok) throw new Error("capture failed");
  const at = new Date(Date.now() - daysAgo * DAY).toISOString();
  await db
    .from("leads")
    .update({ created_at: at, utm: { utm_source: "instagram" } })
    .eq("id", r.leadId);
  return r.leadId;
}

describe("org analytics", () => {
  it("counts this period's numbers for members only", async () => {
    const id = await addLead(a, `m1-${Date.now()}@example.com`, 1);
    await addLead(a, `m2-${Date.now()}@example.com`, 2, "manual");
    await addLead(a, `old-${Date.now()}@example.com`, 20);
    await db.from("lead_events").insert({
      org_id: a.org.id,
      lead_id: id,
      type: "status_change",
      payload: { from: "new", to: "customer" },
    });
    await db.from("leads").update({ status: "customer" }).eq("id", id);
    const from = new Date(Date.now() - 7 * DAY).toISOString();
    const to = new Date().toISOString();

    const { data } = await a.client.rpc("org_metrics", { p_org: a.org.id, p_from: from, p_to: to });
    expect(data).toMatchObject({ leads: 2, customers: 1 });

    // Another business sees zeros (RLS), and signed-out callers can't run it.
    const { data: other } = await b.client.rpc("org_metrics", {
      p_org: a.org.id,
      p_from: from,
      p_to: to,
    });
    expect(other).toMatchObject({ leads: 0, customers: 0 });
    const anon = await anonClient().rpc("org_metrics", { p_org: a.org.id, p_from: from, p_to: to });
    expect(anon.error?.message).toMatch(/permission denied/);

    const { data: breakdown } = await a.client.rpc("org_lead_breakdown", {
      p_org: a.org.id,
      p_from: from,
    });
    const bd = breakdown as {
      daily: { source: string; n: number }[];
      attribution: { origin: string; leads: number; customers: number }[];
    };
    expect(bd.daily.reduce((s, d) => s + Number(d.n), 0)).toBe(2);
    expect(bd.attribution).toEqual([{ origin: "instagram", leads: 2, customers: 1 }]);
    const bands = (breakdown as { bands: Record<string, number> }).bands;
    expect(bands.hot + bands.warm + bands.cold).toBe(2);
  });
});

describe("weekly summary job", () => {
  it("writes one plain-English summary per business per week, with anomalies", async () => {
    const now = new Date();
    const lastWeek = weekStart(now).getTime() - 7 * DAY;
    // 2 leads last week, 6 the week before → a 67% drop.
    for (let i = 0; i < 6; i++) {
      const id = await addLead(b, `prev${i}-${Date.now()}@example.com`, 0);
      await db
        .from("leads")
        .update({ created_at: new Date(lastWeek - 3 * DAY).toISOString() })
        .eq("id", id);
    }
    for (let i = 0; i < 2; i++) {
      const id = await addLead(b, `cur${i}-${Date.now()}@example.com`, 0);
      await db
        .from("leads")
        .update({ created_at: new Date(lastWeek + 2 * DAY).toISOString() })
        .eq("id", id);
    }
    const row = await writeWeeklySummary(db, b.org.id, now);
    expect(row.headline).toMatch(/^This week you captured 2 leads/);
    expect((row.anomalies as { metric: string }[]).map((x) => x.metric)).toContain("leads");
    await writeWeeklySummary(db, b.org.id, now); // idempotent
    const { data } = await db.from("weekly_summaries").select("week_start").eq("org_id", b.org.id);
    expect(data).toHaveLength(1);
    // Members read their own summaries only.
    expect(
      (await a.client.from("weekly_summaries").select("id").eq("org_id", b.org.id)).data,
    ).toEqual([]);
    expect(
      (await b.client.from("weekly_summaries").select("id").eq("org_id", b.org.id)).data,
    ).toHaveLength(1);
  });
});

describe("founder admin rollup", () => {
  it("is service-role only", async () => {
    const res = await a.client.rpc("admin_rollup", { p_since: new Date(0).toISOString() });
    expect(res.error?.message).toMatch(/permission denied/);
    const { data } = await db.rpc("admin_rollup", {
      p_since: new Date(Date.now() - 90 * DAY).toISOString(),
    });
    const r = data as { events: { org_id: string; name: string }[] };
    expect(r.events.some((e) => e.org_id === a.org.id && e.name === "lead_captured")).toBe(true);
  });
});
