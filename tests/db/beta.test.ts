import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { loadUpgradeInterest } from "@/lib/admin/upgrade-interest";
import { applyInviteGrant, endExpiredBetaPlans } from "@/lib/billing/beta";
import type { ServiceSupabase } from "@/lib/db/service";
import { mockOutbox } from "@/lib/email/provider";

import { createOrgAs, createUser, serviceClient } from "../support/supabase";

let db: ServiceSupabase;
const DAY = 86_400_000;
beforeAll(async () => {
  db = serviceClient() as unknown as ServiceSupabase;
  await db.from("app_settings").update({ max_orgs: 100_000 }).eq("id", true);
});

async function inviteCode(grant?: { plan: "growth" | "advanced"; until: Date }) {
  const code = `B-${randomUUID().slice(0, 8).toUpperCase()}`;
  const { error } = await db.from("beta_invites").insert({
    code,
    max_uses: 5,
    grants_plan: grant?.plan ?? null,
    grant_until: grant?.until.toISOString() ?? null,
  });
  if (error) throw error;
  return code;
}

/** Signs up through the real RPC, then applies the code's free plan as onboarding does. */
async function join(tag: string, market: "UK" | "NG", code: string) {
  const user = await createUser(tag);
  const { data: org, error } = await createOrgAs(user, {
    p_name: `${tag} business`,
    p_market: market,
    p_invite_code: code,
  });
  if (error || !org) throw error ?? new Error("create_organization failed");
  await db.rpc("ensure_credit_grant", {
    p_org: org.id,
    p_allowance: market === "UK" ? 15_000 : 10_000,
  });
  const granted = await applyInviteGrant(db, { id: org.id, market }, user.id);
  return { user, org, granted };
}

async function orgRow(id: string) {
  const { data } = await db
    .from("organizations")
    .select("plan, credit_balance_milli, beta_plan_until, market_locked")
    .eq("id", id)
    .single();
  return data!;
}

describe("free beta access through invite codes", () => {
  it("gives the code's plan free until its date, without locking the country", async () => {
    const until = new Date(Date.now() + 40 * DAY);
    const { org, granted, user } = await join(
      "betagrowth",
      "NG",
      await inviteCode({ plan: "growth", until }),
    );
    expect(granted).toBe("growth");
    const row = await orgRow(org.id);
    expect(row).toMatchObject({
      plan: "growth",
      credit_balance_milli: 250_000,
      market_locked: false,
    });
    expect(Date.parse(row.beta_plan_until!)).toBe(until.getTime());
    const { data: ev } = await db
      .from("events")
      .select("name")
      .eq("org_id", org.id)
      .eq("name", "beta_plan_granted");
    expect(ev).toHaveLength(1);

    // Members can't hand themselves a free plan.
    const self = await user.client.rpc("grant_beta_plan", {
      p_org: org.id,
      p_plan: "advanced",
      p_allowance: 1_000_000,
      p_until: until.toISOString(),
    });
    expect(self.error?.message).toMatch(/permission denied/);
  });

  it("codes without a plan, or whose free period is over, change nothing", async () => {
    const plain = await join("betaplain", "UK", await inviteCode());
    expect(plain.granted).toBeNull();
    expect((await orgRow(plain.org.id)).plan).toBe("free");
    const past = await join(
      "betapast",
      "UK",
      await inviteCode({ plan: "advanced", until: new Date(Date.now() - DAY) }),
    );
    expect(past.granted).toBeNull();
    expect((await orgRow(past.org.id)).plan).toBe("free");
  });

  it("ends automatically on the date, keeps the data, and tells the owner", async () => {
    const { org, user } = await join(
      "betaends",
      "UK",
      await inviteCode({ plan: "growth", until: new Date(Date.now() + 5 * DAY) }),
    );
    // Not yet.
    await endExpiredBetaPlans(db, new Date());
    expect((await orgRow(org.id)).plan).toBe("growth");

    await db
      .from("organizations")
      .update({ beta_plan_until: new Date(Date.now() - 1000).toISOString() })
      .eq("id", org.id);
    const before = mockOutbox.length;
    await endExpiredBetaPlans(db, new Date());
    expect(await orgRow(org.id)).toMatchObject({ plan: "free", beta_plan_until: null });
    const mail = mockOutbox.slice(before).filter((m) => m.to === user.email);
    expect(mail.map((m) => m.subject)).toEqual([
      "Your free beta access for betaends business has ended",
    ]);
  });

  it("a tester who started paying keeps their plan when the beta ends", async () => {
    const { org } = await join(
      "betapaid",
      "UK",
      await inviteCode({ plan: "growth", until: new Date(Date.now() + 5 * DAY) }),
    );
    await db
      .from("subscriptions")
      .insert({ org_id: org.id, provider: "stripe", plan: "growth", status: "active" });
    await db
      .from("organizations")
      .update({ beta_plan_until: new Date(Date.now() - 1000).toISOString() })
      .eq("id", org.id);
    await endExpiredBetaPlans(db, new Date());
    expect(await orgRow(org.id)).toMatchObject({ plan: "growth", beta_plan_until: null });
  });
});

describe("upgrade interest", () => {
  it("counts businesses that pressed Choose a plan, by plan and country", async () => {
    const { org } = await join("interest", "NG", await inviteCode());
    const before = await loadUpgradeInterest(db);
    const ng = (r: Awaited<ReturnType<typeof loadUpgradeInterest>>) =>
      r.byPlan.find((p) => p.plan === "advanced")!.NG;
    await db.from("events").insert([
      { org_id: org.id, name: "upgrade_clicked", props: { plan: "advanced" } },
      { org_id: org.id, name: "upgrade_clicked", props: { plan: "advanced" } },
    ]);
    const after = await loadUpgradeInterest(db);
    expect(ng(after) - ng(before)).toBe(1); // one business, however many clicks
    expect(after.clicks - before.clicks).toBe(2);
  });
});
