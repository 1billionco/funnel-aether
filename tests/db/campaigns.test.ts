import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ServiceSupabase } from "@/lib/db/service";
import { campaignStats } from "@/lib/campaigns/queries";
import { dispatchDueSends } from "@/lib/email/dispatch";
import { applyEmailEvent } from "@/lib/email/events";
import { MockEmailProvider, mockOutbox } from "@/lib/email/provider";
import { unsubscribeByToken } from "@/lib/email/unsubscribe";
import { captureLead } from "@/lib/leads/capture";

import { createUserWithOrg, serviceClient } from "../support/supabase";

type Tenant = Awaited<ReturnType<typeof createUserWithOrg>>;
let db: ServiceSupabase;
const provider = new MockEmailProvider();
const origin = "https://app.test";
const CONSENT = "Yes, you can email me about offers.";

beforeAll(async () => {
  db = serviceClient() as unknown as ServiceSupabase;
  await db
    .from("app_settings")
    .update({ email_daily_cap: 100_000, email_monthly_cap: 1_000_000, email_sending_paused: false })
    .eq("id", true);
});
afterAll(async () => {
  await db
    .from("app_settings")
    .update({ email_daily_cap: 80, email_monthly_cap: 2500, email_sending_paused: false })
    .eq("id", true);
});

async function emailDraft(t: Tenant, subject: string, status = "approved") {
  const { data } = await db
    .from("drafts")
    .insert({
      org_id: t.org.id,
      brand_id: t.brand.id,
      type: "email",
      channel: "email",
      title: subject,
      body: `Hi {first_name},\n\n${subject} body. More at https://example.com/${encodeURIComponent(subject)}`,
      metadata: { subject },
      status: status as "approved",
      is_mock: true,
    })
    .select("id")
    .single();
  return data!.id;
}

/** A live 2-step campaign: step 1 now, step 2 three days later. */
async function liveCampaign(t: Tenant, leadIds: string[]) {
  await db
    .from("organizations")
    .update({ business_address: "1 High St, Canterbury" })
    .eq("id", t.org.id);
  const { data: c } = await db
    .from("campaigns")
    .insert({ org_id: t.org.id, brand_id: t.brand.id, name: "Welcome", status: "active" })
    .select("id")
    .single();
  const s1 = await emailDraft(t, "Welcome aboard");
  const s2 = await emailDraft(t, "A quick tip");
  await db.from("campaign_steps").insert([
    { org_id: t.org.id, campaign_id: c!.id, position: 1, delay_hours: 0, draft_id: s1 },
    { org_id: t.org.id, campaign_id: c!.id, position: 2, delay_hours: 72, draft_id: s2 },
  ]);
  await db.from("campaign_enrollments").insert(
    leadIds.map((lead_id) => ({
      org_id: t.org.id,
      campaign_id: c!.id,
      lead_id,
      next_position: 1,
      next_send_at: new Date(Date.now() - 1000).toISOString(),
    })),
  );
  return c!.id;
}

async function lead(t: Tenant, email: string, consent: boolean) {
  const r = await captureLead(db, {
    org: { id: t.org.id, plan: "free", market: "UK" },
    source: "form",
    name: "Test Person",
    email,
    emailConsent: consent,
    consentText: consent ? CONSENT : null,
  });
  if (!r.ok) throw new Error("capture failed");
  return r.leadId;
}

async function makeDue(campaignId: string) {
  await db
    .from("campaign_enrollments")
    .update({ next_send_at: new Date(Date.now() - 1000).toISOString() })
    .eq("campaign_id", campaignId)
    .eq("status", "active");
}

describe("campaign dispatch", () => {
  it("sends a 2-step sequence to consented leads only, once each, in order", async () => {
    const t = await createUserWithOrg("seq", "UK");
    const yes = await lead(t, `yes-${Date.now()}@example.com`, true);
    const no = await lead(t, `no-${Date.now()}@example.com`, false);
    const cid = await liveCampaign(t, [yes, no]);

    const before = mockOutbox.length;
    const first = await dispatchDueSends(db, { origin, provider });
    expect(first.sent).toBeGreaterThanOrEqual(1);
    const sentNow = mockOutbox.slice(before);
    const mine = sentNow.filter((m) => m.to.startsWith("yes-") || m.to.startsWith("no-"));
    expect(mine.map((m) => m.subject)).toEqual(["Welcome aboard"]);
    expect(mine[0]!.to).toMatch(/^yes-/);
    expect(mine[0]!.text).toContain("Hi Test,");
    expect(mine[0]!.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(mine[0]!.headers?.["List-Unsubscribe"]).toMatch(
      /\/api\/public\/unsubscribe\/[a-f0-9-]+>$/,
    );
    expect(mine[0]!.from).toContain(t.org.name);

    // The non-consented lead's enrolment was stopped, not left waiting.
    const { data: stopped } = await db
      .from("campaign_enrollments")
      .select("status, stopped_reason")
      .eq("campaign_id", cid)
      .eq("lead_id", no)
      .single();
    expect(stopped).toMatchObject({ status: "stopped", stopped_reason: "no_consent" });

    // Step 2 isn't due for 3 days.
    expect((await dispatchDueSends(db, { origin, provider })).sent).toBe(0);
    await makeDue(cid);
    await dispatchDueSends(db, { origin, provider });
    const { data: sends } = await db
      .from("sends")
      .select("subject, status, lead_id")
      .eq("campaign_id", cid)
      .order("created_at");
    expect(sends?.map((s) => s.subject)).toEqual(["Welcome aboard", "A quick tip"]);
    expect(sends?.every((s) => s.lead_id === yes && s.status === "sent")).toBe(true);

    // Done: the campaign completes and the timeline shows both emails.
    const { data: c } = await db.from("campaigns").select("status").eq("id", cid).single();
    expect(c?.status).toBe("completed");
    const { data: ev } = await db
      .from("lead_events")
      .select("type")
      .eq("lead_id", yes)
      .eq("type", "email_sent");
    expect(ev).toHaveLength(2);
    const { data: fv } = await db
      .from("events")
      .select("name")
      .eq("org_id", t.org.id)
      .eq("name", "email_sent");
    expect(fv?.length).toBe(2);
  });

  it("an unsubscribe stops the next step immediately", async () => {
    const t = await createUserWithOrg("unsub", "UK");
    const id = await lead(t, `u-${Date.now()}@example.com`, true);
    const cid = await liveCampaign(t, [id]);
    await dispatchDueSends(db, { origin, provider });
    const { data: l } = await db.from("leads").select("unsubscribe_token").eq("id", id).single();
    expect(await unsubscribeByToken(db, l!.unsubscribe_token)).toMatchObject({
      orgName: t.org.name,
    });
    // A replay must not inflate first-party campaign analytics.
    await Promise.all([
      unsubscribeByToken(db, l!.unsubscribe_token),
      unsubscribeByToken(db, l!.unsubscribe_token),
    ]);
    const { count: unsubscribes } = await db
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("org_id", t.org.id)
      .eq("name", "email_unsubscribed");
    expect(unsubscribes).toBe(1);
    await makeDue(cid);
    await dispatchDueSends(db, { origin, provider });
    const { count } = await db
      .from("sends")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", cid);
    expect(count).toBe(1);
    const { data: after } = await db
      .from("leads")
      .select("unsubscribed_at, email_marketing_consent")
      .eq("id", id)
      .single();
    expect(after?.unsubscribed_at).not.toBeNull();
    expect(await unsubscribeByToken(db, "not-a-token")).toBeNull();
  });

  it("never sends a draft that isn't approved", async () => {
    const t = await createUserWithOrg("unappr", "UK");
    const id = await lead(t, `p-${Date.now()}@example.com`, true);
    const cid = await liveCampaign(t, [id]);
    const { data: step } = await db
      .from("campaign_steps")
      .select("draft_id")
      .eq("campaign_id", cid)
      .eq("position", 1)
      .single();
    await db.from("drafts").update({ status: "pending" }).eq("id", step!.draft_id);
    await dispatchDueSends(db, { origin, provider });
    const { data: sends } = await db.from("sends").select("status").eq("campaign_id", cid);
    expect(sends?.map((s) => s.status)).toEqual(["skipped"]);
  });

  it("respects the global daily cap and the org's monthly cap", async () => {
    const t = await createUserWithOrg("caps", "UK");
    const ids = [
      await lead(t, `c1-${Date.now()}@example.com`, true),
      await lead(t, `c2-${Date.now()}@example.com`, true),
      await lead(t, `c3-${Date.now()}@example.com`, true),
    ];
    const cid = await liveCampaign(t, ids);
    // Org monthly cap of 0 (via the claim's caps map): nothing goes.
    const { data: none } = await db.rpc("claim_due_sends", {
      p_limit: 10,
      p_org_monthly_caps: { [t.org.id]: 0 },
    });
    expect((none ?? []).filter((s: { campaign_id: string }) => s.campaign_id === cid)).toHaveLength(
      0,
    );

    const { count: today } = await db
      .from("sends")
      .select("id", { count: "exact", head: true })
      .not("status", "in", "(skipped,failed)")
      .gte("created_at", new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString());
    await db
      .from("app_settings")
      .update({ email_daily_cap: (today ?? 0) + 1 })
      .eq("id", true);
    const r = await dispatchDueSends(db, { origin, provider });
    expect(r.claimed).toBe(1);
    await db
      .from("app_settings")
      .update({ email_sending_paused: true, email_daily_cap: 100_000 })
      .eq("id", true);
    expect((await dispatchDueSends(db, { origin, provider })).claimed).toBe(0);
    await db.from("app_settings").update({ email_sending_paused: false }).eq("id", true);
    expect((await dispatchDueSends(db, { origin, provider })).claimed).toBe(2);
  });
});

describe("bounces and complaints", () => {
  it("a hard bounce stops email to that person; a complaint pauses the business", async () => {
    const t = await createUserWithOrg("bounce", "UK");
    const a = await lead(t, `b1-${Date.now()}@example.com`, true);
    const b = await lead(t, `b2-${Date.now()}@example.com`, true);
    const cid = await liveCampaign(t, [a, b]);
    await dispatchDueSends(db, { origin, provider });
    const { data: sends } = await db
      .from("sends")
      .select("provider_message_id, lead_id")
      .eq("campaign_id", cid);
    const idFor = (lead: string) => sends!.find((s) => s.lead_id === lead)!.provider_message_id!;

    await applyEmailEvent(db, {
      type: "email.bounced",
      data: { email_id: idFor(a), bounce: { type: "Permanent" } },
    });
    const { data: la } = await db.from("leads").select("email_bounced_at").eq("id", a).single();
    expect(la?.email_bounced_at).not.toBeNull();
    const { data: ea } = await db
      .from("campaign_enrollments")
      .select("status")
      .eq("lead_id", a)
      .single();
    expect(ea?.status).toBe("stopped");

    await applyEmailEvent(db, { type: "email.complained", data: { email_id: idFor(b) } });
    const { data: lb } = await db
      .from("leads")
      .select("complained_at, unsubscribed_at")
      .eq("id", b)
      .single();
    expect(lb?.complained_at).not.toBeNull();
    expect(lb?.unsubscribed_at).not.toBeNull();
    const { data: org } = await db
      .from("organizations")
      .select("email_paused_at, email_paused_reason")
      .eq("id", t.org.id)
      .single();
    expect(org?.email_paused_at).not.toBeNull();
    expect(org?.email_paused_reason).toMatch(/spam/);

    // A paused org's campaigns don't send.
    const c = await lead(t, `b3-${Date.now()}@example.com`, true);
    await db.from("campaign_enrollments").insert({
      org_id: t.org.id,
      campaign_id: cid,
      lead_id: c,
      next_position: 1,
      next_send_at: new Date(Date.now() - 1000).toISOString(),
    });
    await dispatchDueSends(db, { origin, provider });
    const { count } = await db
      .from("sends")
      .select("id", { count: "exact", head: true })
      .eq("lead_id", c);
    expect(count).toBe(0);
  });

  it("ignores events for unknown emails", async () => {
    expect(
      await applyEmailEvent(db, { type: "email.bounced", data: { email_id: "nope" } }),
    ).toEqual({ handled: false });
  });
});

describe("campaign privacy (RLS)", () => {
  it("other businesses can't see campaigns or sends, and nobody can write directly", async () => {
    const a = await createUserWithOrg("crlsa", "UK");
    const b = await createUserWithOrg("crlsb", "UK");
    const id = await lead(b, `r-${Date.now()}@example.com`, true);
    const cid = await liveCampaign(b, [id]);
    await dispatchDueSends(db, { origin, provider });
    expect((await a.client.from("campaigns").select("id").eq("id", cid)).data).toEqual([]);
    expect((await a.client.from("sends").select("id").eq("campaign_id", cid)).data).toEqual([]);
    expect((await b.client.from("sends").select("id").eq("campaign_id", cid)).data?.length).toBe(1);
    const write = await b.client
      .from("campaigns")
      .update({ status: "active" })
      .eq("id", cid)
      .select();
    expect(write.data ?? []).toEqual([]);
    const claim = await b.client.rpc("claim_due_sends", { p_limit: 1 });
    expect(claim.error?.message).toMatch(/permission denied/);
    const unsub = await b.client.rpc("unsubscribe_lead", { p_token: crypto.randomUUID() });
    expect(unsub.error?.message).toMatch(/permission denied/);

    // Totals are counted in SQL, and RLS still applies: other businesses count zero.
    const stats = await campaignStats(b.client as never, b.org.id, [cid]);
    expect(stats.get(cid)).toEqual({ sent: 1, clicked: 0, bounced: 0, enrolled: 1 });
    const peek = await campaignStats(a.client as never, b.org.id, [cid]);
    expect(peek.get(cid)).toEqual({ sent: 0, clicked: 0, bounced: 0, enrolled: 0 });
  });
});
