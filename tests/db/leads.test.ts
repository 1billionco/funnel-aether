import { beforeAll, describe, expect, it } from "vitest";

import type { ServiceSupabase } from "@/lib/db/service";
import { captureLead, rescoreLeads } from "@/lib/leads/capture";
import { runLeadImport, IMPORTS_BUCKET } from "@/lib/leads/import";

import { createUserWithOrg, serviceClient } from "../support/supabase";

type Tenant = Awaited<ReturnType<typeof createUserWithOrg>>;
let db: ServiceSupabase;
let a: Tenant;
let b: Tenant;

const subject = (t: Tenant) => ({ id: t.org.id, plan: "free" as const, market: t.org.market });
const CONSENT = "Yes, you can email me about offers. I can unsubscribe at any time.";

beforeAll(async () => {
  db = serviceClient() as unknown as ServiceSupabase;
  a = await createUserWithOrg("leadsa", "UK");
  b = await createUserWithOrg("leadsb", "NG");
});

async function lead(id: string) {
  const { data } = await db.from("leads").select("*").eq("id", id).single();
  return data!;
}

describe("capturing leads", () => {
  it("stores a scored lead with its consent record and timeline", async () => {
    const r = await captureLead(db, {
      org: subject(a),
      source: "form",
      name: "Ada",
      email: "Ada@Example.com",
      phone: "07700 900123",
      message: "Looking for help with my tax return this year",
      emailConsent: true,
      consentText: CONSENT,
      utm: { utm_source: "instagram" },
    });
    expect(r).toMatchObject({ ok: true, created: true });
    if (!r.ok) return;
    const row = await lead(r.leadId);
    expect(row.email).toBe("ada@example.com");
    expect(row.email_marketing_consent).toBe(true);
    expect(row.consent_text).toBe(CONSENT);
    expect(row.consent_at).not.toBeNull();
    expect(row.utm).toEqual({ utm_source: "instagram" });
    expect(row.score).toBeGreaterThanOrEqual(70);
    expect(row.score_band).toBe("hot");
    expect((row.score_reasons as unknown[]).length).toBeGreaterThan(0);
    const { data: events } = await db.from("lead_events").select("type").eq("lead_id", r.leadId);
    expect(events?.map((e) => e.type)).toEqual(["form_submitted"]);
    const { data: tracked } = await db
      .from("events")
      .select("name")
      .eq("org_id", a.org.id)
      .eq("name", "lead_captured");
    expect(tracked?.length).toBeGreaterThan(0);
  });

  it("merges a resubmission by email; consent only moves forwards", async () => {
    const first = await captureLead(db, {
      org: subject(a),
      source: "form",
      name: "Bea",
      email: "bea@example.com",
      emailConsent: true,
      consentText: CONSENT,
    });
    if (!first.ok) throw new Error("capture failed");
    const firstScore = (await lead(first.leadId)).score;
    const again = await captureLead(db, {
      org: subject(a),
      source: "form",
      name: "Bea",
      email: "BEA@example.com",
      phone: "07700 900456",
      emailConsent: false,
    });
    expect(again).toMatchObject({ ok: true, created: false });
    if (!first.ok || !again.ok) return;
    expect(again.leadId).toBe(first.leadId);
    const row = await lead(first.leadId);
    expect(row.phone).toBe("07700 900456");
    expect(row.email_marketing_consent).toBe(true);
    // Phone added (+7) and came back to the form (+6).
    expect(row.score).toBe(firstScore + 13);
  });

  it("refuses consent without the sentence they agreed to", async () => {
    await expect(
      captureLead(db, {
        org: subject(a),
        source: "manual",
        email: "x@example.com",
        emailConsent: true,
      }),
    ).rejects.toThrow(/consent text/);
    const { error } = await db.from("leads").insert({
      org_id: a.org.id,
      source: "manual",
      email: "y@example.com",
      email_marketing_consent: true,
    });
    expect(error?.message).toMatch(/consent_is_recorded/);
  });

  it("enforces the plan's contact limit atomically", async () => {
    const t = await createUserWithOrg("leadlimit", "NG");
    const tiny = { ...subject(t), plan: "free" as const };
    // Fill to the limit cheaply via the SQL function directly.
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        db.rpc("capture_lead", {
          p_org: t.org.id,
          p_contact_limit: 3,
          p_source: "manual",
          p_form: null as unknown as string,
          p_name: `P${i}`,
          p_email: `p${i}@example.com`,
          p_phone: null as unknown as string,
          p_company: null as unknown as string,
          p_message: null as unknown as string,
          p_whatsapp_opt_in: false,
          p_email_consent: false,
          p_consent_text: null as unknown as string,
          p_ip_hash: null as unknown as string,
          p_utm: {},
          p_actor: null as unknown as string,
        }),
      ),
    );
    const oks = results.filter((r) => (r.data as { ok: boolean }).ok).length;
    expect(oks).toBe(3);
    expect(results.map((r) => (r.data as { reason?: string }).reason).filter(Boolean)).toEqual([
      "contact_limit",
    ]);
    // An existing person resubmitting still works when the list is full.
    const again = await captureLead(db, {
      org: tiny,
      source: "form",
      email: "p0@example.com",
      name: "P0",
    });
    expect(again.ok).toBe(true);
  });

  it("rescoring only touches the given org", async () => {
    const r = await captureLead(db, {
      org: subject(b),
      source: "manual",
      phone: "08031234567",
      name: "Chi",
    });
    if (!r.ok) throw new Error("capture failed");
    const before = await lead(r.leadId);
    // Asking org A to rescore org B's lead does nothing.
    const out = await rescoreLeads(db, a.org.id, [r.leadId]);
    expect(out).toHaveLength(0);
    const { data } = await db.rpc("set_lead_scores", {
      p_org: a.org.id,
      p_scores: [{ id: r.leadId, score: 99, band: "hot", reasons: [] }],
    });
    expect(data).toBe(0);
    expect((await lead(r.leadId)).score).toBe(before.score);
  });
});

describe("lead privacy (RLS)", () => {
  it("members read their own leads only, and can't write directly", async () => {
    const r = await captureLead(db, {
      org: subject(b),
      source: "manual",
      phone: "08039990000",
      name: "Secret",
    });
    if (!r.ok) throw new Error("capture failed");
    const { data: seenByA } = await a.client.from("leads").select("id").eq("id", r.leadId);
    expect(seenByA).toEqual([]);
    const { data: seenByB } = await b.client.from("leads").select("id").eq("id", r.leadId);
    expect(seenByB).toHaveLength(1);
    const { data: eventsByA } = await a.client
      .from("lead_events")
      .select("id")
      .eq("lead_id", r.leadId);
    expect(eventsByA).toEqual([]);

    const insert = await b.client
      .from("leads")
      .insert({ org_id: b.org.id, source: "manual", email: "direct@example.com" });
    expect(insert.error).not.toBeNull();
    const update = await b.client.from("leads").update({ score: 100 }).eq("id", r.leadId).select();
    expect(update.data ?? []).toEqual([]);
    const capture = await b.client.rpc("capture_lead", {
      p_org: b.org.id,
      p_contact_limit: 1_000_000,
      p_source: "manual",
      p_form: null as unknown as string,
      p_name: "x",
      p_email: "rpc@example.com",
      p_phone: null as unknown as string,
      p_company: null as unknown as string,
      p_message: null as unknown as string,
      p_whatsapp_opt_in: false,
      p_email_consent: false,
      p_consent_text: null as unknown as string,
      p_ip_hash: null as unknown as string,
      p_utm: {},
      p_actor: null as unknown as string,
    });
    expect(capture.error?.message).toMatch(/permission denied/);
  });

  it("forms are private to their org", async () => {
    const { data: form } = await db
      .from("forms")
      .insert({
        org_id: b.org.id,
        brand_id: b.brand.id,
        slug: `rls-${Date.now()}`,
        title: "Get a quote",
        consent_text: CONSENT,
      })
      .select()
      .single();
    const { data: byA } = await a.client.from("forms").select("id").eq("id", form!.id);
    expect(byA).toEqual([]);
    const { data: byAnon } = await serviceClient().from("forms").select("id").eq("id", form!.id);
    expect(byAnon).toHaveLength(1);
  });
});

describe("CSV import job", () => {
  it("imports, merges, records confirmed consent, rescores and deletes the file", async () => {
    await captureLead(db, {
      org: subject(a),
      source: "form",
      email: "existing@example.com",
      name: "Old",
    });
    const path = `${a.org.id}/test-${Date.now()}.csv`;
    const csv =
      "Name,Email,Phone,Notes\nNew One,new1@example.com,,Met at the expo\nOld,existing@example.com,07700900999,\nNobody,,,\n";
    const up = await db.storage
      .from(IMPORTS_BUCKET)
      .upload(path, new Blob([csv], { type: "text/csv" }), { contentType: "text/csv" });
    expect(up.error).toBeNull();

    const summary = await runLeadImport(db, a.org.id, {
      path,
      actorId: a.id,
      emailConsent: true,
      consentText: "Imported: owner confirmed consent on 2026-10-26",
    });
    expect(summary).toMatchObject({ created: 1, updated: 1, limited: 0, skipped: 1 });

    const { data: created } = await db
      .from("leads")
      .select("*")
      .eq("org_id", a.org.id)
      .eq("email", "new1@example.com")
      .single();
    expect(created?.source).toBe("import");
    expect(created?.notes).toBe("Met at the expo");
    expect(created?.email_marketing_consent).toBe(true);
    expect(created?.score).toBeGreaterThan(0);

    const { data: files } = await db.storage.from(IMPORTS_BUCKET).list(a.org.id);
    expect(files?.find((f) => path.endsWith(f.name))).toBeUndefined();
  });

  it("refuses a file from another org's folder", async () => {
    await expect(
      runLeadImport(db, a.org.id, {
        path: `${b.org.id}/x.csv`,
        actorId: a.id,
        emailConsent: false,
        consentText: null,
      }),
    ).rejects.toThrow(/another org/);
  });
});
