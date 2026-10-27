import { beforeAll, describe, expect, it } from "vitest";

import type { ServiceSupabase } from "@/lib/db/service";
import { captureLead } from "@/lib/leads/capture";
import { purgeDeletedOrgs } from "@/lib/privacy/purge";

import { anonClient, createUser, createUserWithOrg, serviceClient } from "../support/supabase";

let db: ServiceSupabase;
beforeAll(() => {
  db = serviceClient() as unknown as ServiceSupabase;
});

describe("deleting a business", () => {
  it("is owner-only, needs the exact name, and waits for a paid plan to be cancelled", async () => {
    const t = await createUserWithOrg("delowner", "UK");
    const editor = await createUser("deleditor");
    await db.from("memberships").insert({ org_id: t.org.id, user_id: editor.id, role: "editor" });

    const asEditor = await editor.client.rpc("request_org_deletion", {
      p_org: t.org.id,
      p_confirm: t.org.name,
    });
    expect(asEditor.error?.message).toMatch(/not_owner/);
    const anon = await anonClient().rpc("request_org_deletion", {
      p_org: t.org.id,
      p_confirm: "x",
    });
    expect(anon.error).toBeTruthy();

    const wrong = await t.client.rpc("request_org_deletion", {
      p_org: t.org.id,
      p_confirm: "nope",
    });
    expect(wrong.data).toMatchObject({ ok: false, reason: "name_mismatch" });

    await db
      .from("subscriptions")
      .insert({ org_id: t.org.id, provider: "stripe", plan: "growth", status: "active" });
    const paying = await t.client.rpc("request_org_deletion", {
      p_org: t.org.id,
      p_confirm: t.org.name,
    });
    expect(paying.data).toMatchObject({ ok: false, reason: "has_subscription" });
    await db.from("subscriptions").update({ status: "cancelled" }).eq("org_id", t.org.id);

    const ok = await t.client.rpc("request_org_deletion", {
      p_org: t.org.id,
      p_confirm: `  ${t.org.name.toUpperCase()} `,
    });
    expect(ok.data).toMatchObject({ ok: true });
    const { data: org } = await db
      .from("organizations")
      .select("deleted_at, purge_after")
      .eq("id", t.org.id)
      .single();
    expect(org?.deleted_at).toBeTruthy();
    const days = (Date.parse(org!.purge_after!) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
  });

  it("the purge erases the business, its data and its files, and nothing else", async () => {
    const gone = await createUserWithOrg("delpurge", "NG");
    const kept = await createUserWithOrg("delkept", "NG");
    for (const t of [gone, kept])
      await captureLead(db, {
        org: { id: t.org.id, plan: "free", market: "NG" },
        source: "manual",
        name: "Ada",
        email: `ada-${t.org.id}@example.com`,
      });
    // A campaign step holds its draft with "on delete restrict": the purge must still work.
    const { data: draft } = await db
      .from("drafts")
      .insert({
        org_id: gone.org.id,
        brand_id: gone.brand.id,
        type: "email",
        channel: "email",
        body: "Hello",
        status: "approved",
        is_mock: true,
      })
      .select("id")
      .single();
    const { data: campaign } = await db
      .from("campaigns")
      .insert({ org_id: gone.org.id, brand_id: gone.brand.id, name: "Welcome" })
      .select("id")
      .single();
    await db.from("campaign_steps").insert({
      org_id: gone.org.id,
      campaign_id: campaign!.id,
      position: 1,
      delay_hours: 0,
      draft_id: draft!.id,
    });
    await db
      .from("events")
      .insert({ org_id: gone.org.id, user_id: gone.id, name: "draft_approved" });
    const { data: usageRow } = await db
      .from("usage_events")
      .insert({
        org_id: gone.org.id,
        user_id: gone.id,
        feature: "generate_email",
        provider: "mock",
        model: "mock",
        is_mock: true,
      })
      .select("id")
      .single();
    const file = `${gone.org.id}/${gone.brand.id}/doc/sample.txt`;
    const up = await db.storage
      .from("brand-docs")
      .upload(file, new Blob(["hello"], { type: "text/plain" }));
    expect(up.error).toBeNull();
    await gone.client.rpc("request_org_deletion", { p_org: gone.org.id, p_confirm: gone.org.name });

    // Not yet due: nothing happens.
    await purgeDeletedOrgs(db);
    expect((await db.from("organizations").select("id").eq("id", gone.org.id)).data).toHaveLength(
      1,
    );

    await purgeDeletedOrgs(db, new Date(Date.now() + 31 * 86_400_000));
    expect((await db.from("organizations").select("id").eq("id", gone.org.id)).data).toEqual([]);
    expect((await db.from("leads").select("id").eq("org_id", gone.org.id)).data).toEqual([]);
    expect((await db.from("drafts").select("id").eq("id", draft!.id)).data).toEqual([]);
    // Product events about the business are erased; AI cost records stay, but anonymous.
    expect(
      (await db.from("events").select("id").eq("user_id", gone.id).eq("name", "draft_approved"))
        .data,
    ).toEqual([]);
    const { data: usage } = await db
      .from("usage_events")
      .select("org_id, user_id")
      .eq("id", usageRow!.id)
      .single();
    expect(usage).toEqual({ org_id: null, user_id: null });
    const { data: files } = await db.storage
      .from("brand-docs")
      .list(`${gone.org.id}/${gone.brand.id}/doc`);
    expect(files ?? []).toEqual([]);
    expect((await db.from("leads").select("id").eq("org_id", kept.org.id)).data).toHaveLength(1);
  });
});
