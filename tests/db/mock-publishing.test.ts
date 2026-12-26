import { beforeAll, describe, expect, it } from "vitest";
import { createUserWithOrg, serviceClient, anonClient, type TestClient } from "../support/supabase";
import { localSupabaseEnv } from "../support/local-env";
import type { Database } from "@/lib/db/types";

type Tenant = Awaited<ReturnType<typeof createUserWithOrg>>;
type Draft = Database["public"]["Tables"]["drafts"]["Row"];
let db: TestClient;
let a: Tenant;
let b: Tenant;

beforeAll(async () => {
  // Never allow this suite to operate on a remote project, even if the
  // pre-existing general test support accepts ALLOW_REMOTE_TEST_DB.
  const url = new URL(localSupabaseEnv().url);
  if (!["127.0.0.1", "localhost"].includes(url.hostname))
    throw new Error("Local mock DB required.");
  db = serviceClient();
  [a, b] = await Promise.all([
    createUserWithOrg("mock-publishing-a"),
    createUserWithOrg("mock-publishing-b"),
  ]);
  const { error } = await db
    .from("organizations")
    .update({ plan: "growth" })
    .in("id", [a.org.id, b.org.id]);
  if (error) throw error;
});

async function draft(
  t: Tenant,
  status: Draft["status"] = "approved",
  channel = "linkedin",
): Promise<Draft> {
  const { data, error } = await db
    .from("drafts")
    .insert({
      org_id: t.org.id,
      brand_id: t.brand.id,
      type: "social_post",
      channel,
      body: "Approved mock copy.",
      title: "Demo",
      metadata: { hashtags: ["#demo"] },
      status,
      approved_at: status === "approved" ? new Date().toISOString() : null,
      approved_by: status === "approved" ? t.id : null,
      is_mock: true,
    })
    .select()
    .single();
  if (!data || error) throw error ?? new Error("Draft insert failed");
  if (status === "approved") {
    const event = await db
      .from("approval_events")
      .insert({ org_id: t.org.id, draft_id: data.id, actor: t.id, action: "approve" });
    if (event.error) throw event.error;
  }
  return data;
}

function args(t: Tenant, d: Draft, when = new Date(Date.now() + 30_000).toISOString()) {
  return {
    p_org: t.org.id,
    p_draft: d.id,
    p_actor: t.id,
    p_when: when,
    p_expected_updated_at: d.updated_at,
    p_channel: d.channel,
    p_title: d.title,
    p_body: d.body,
    p_metadata: d.metadata,
  };
}

async function job(id: string) {
  const { data, error } = await db.from("mock_publish_jobs").select().eq("id", id).single();
  if (!data || error) throw error ?? new Error("Job unavailable");
  return data;
}

async function waitUntilDue(when: string) {
  await new Promise((r) => setTimeout(r, Math.max(Date.parse(when) - Date.now() + 300, 0)));
}

describe("mock publishing integration", () => {
  it("rejects pending, unsupported, stale, forged cross-org, past, and client RPC attempts", async () => {
    const pending = await draft(a, "pending");
    const unsupported = await draft(a, "approved", "instagram");
    const approved = await draft(a);
    for (const request of [
      args(a, pending),
      args(a, unsupported),
      args(b, approved),
      { ...args(a, approved), p_actor: b.id },
      { ...args(a, approved), p_body: "Different text" },
      { ...args(a, approved), p_metadata: {} },
      args(a, approved, new Date(Date.now() - 1000).toISOString()),
    ])
      expect((await db.rpc("schedule_mock_publish", request)).error).not.toBeNull();
    expect((await a.client.rpc("schedule_mock_publish", args(a, approved))).error).not.toBeNull();
    expect((await anonClient().rpc("dispatch_due_mock_publishes", {})).error).not.toBeNull();
  });
  it("isolates jobs across tenants and issues exactly one simulated receipt under competing workers", async () => {
    const d = await draft(a);
    const when = new Date(Date.now() + 4000).toISOString();
    const requests = await Promise.all([
      db.rpc("schedule_mock_publish", args(a, d, when)),
      db.rpc("schedule_mock_publish", args(a, d, when)),
    ]);
    expect(requests.filter((r) => !r.error)).toHaveLength(1);
    const id = requests.find((r) => !r.error)!.data!;
    expect((await job(id)).destination).toBe("mock:linkedin");
    expect((await job(id)).draft_label).toBe("Demo");
    expect((await a.client.from("mock_publish_jobs").select("id").eq("id", id)).data).toEqual([
      { id },
    ]);
    expect((await b.client.from("mock_publish_jobs").select("id").eq("id", id)).data).toEqual([]);
    expect((await b.client.from("mock_publish_jobs").delete().eq("id", id)).error).not.toBeNull();
    expect(
      (await db.rpc("cancel_mock_publish", { p_org: b.org.id, p_job: id, p_actor: b.id })).data,
    ).toBe(false);
    await db.rpc("dispatch_due_mock_publishes", { p_limit: 100 });
    expect((await job(id)).status).toBe("queued");
    await waitUntilDue(when);
    await Promise.all([
      db.rpc("dispatch_due_mock_publishes", { p_limit: 100 }),
      db.rpc("dispatch_due_mock_publishes", { p_limit: 100 }),
    ]);
    const delivered = await job(id);
    expect(delivered.status).toBe("delivered_mock");
    expect(delivered.receipt).toBe("mock:" + id);
    expect(delivered.delivered_at).not.toBeNull();
    expect(
      (await db.from("drafts").select("status,posted_at").eq("id", d.id).single()).data,
    ).toEqual({ status: "approved", posted_at: null });
    expect((await db.rpc("schedule_mock_publish", args(a, d))).error).not.toBeNull();
    expect(
      (
        await db
          .from("events")
          .select("id")
          .eq("org_id", a.org.id)
          .eq("name", "mock_publish_delivered")
      ).data,
    ).toHaveLength(1);
  });
  it("cancellation is terminal and a changed draft is blocked at dispatch", async () => {
    const d1 = await draft(a);
    const d2 = await draft(a);
    const when = new Date(Date.now() + 4000).toISOString();
    const [r1, r2] = await Promise.all([
      db.rpc("schedule_mock_publish", args(a, d1, when)),
      db.rpc("schedule_mock_publish", args(a, d2, when)),
    ]);
    expect(r1.error).toBeNull();
    expect(r2.error).toBeNull();
    expect(
      (await db.rpc("cancel_mock_publish", { p_org: a.org.id, p_job: r1.data!, p_actor: a.id }))
        .data,
    ).toBe(true);
    expect(
      (await db.rpc("cancel_mock_publish", { p_org: a.org.id, p_job: r1.data!, p_actor: a.id }))
        .data,
    ).toBe(false);
    const edit = await db
      .from("drafts")
      .update({ body: "New content" })
      .eq("org_id", a.org.id)
      .eq("id", d2.id);
    expect(edit.error).toBeNull();
    await waitUntilDue(when);
    await db.rpc("dispatch_due_mock_publishes", { p_limit: 100 });
    expect((await job(r1.data!)).status).toBe("cancelled");
    expect(await job(r2.data!)).toMatchObject({
      status: "blocked",
      blocked_reason: "approval_changed",
      receipt: null,
    });
  });
  it("fails closed when an approved brand is deleted after scheduling", async () => {
    const d = await draft(b);
    const when = new Date(Date.now() + 4000).toISOString();
    const r = await db.rpc("schedule_mock_publish", args(b, d, when));
    expect(r.error).toBeNull();
    const result = await db
      .from("brands")
      .update({ deleted_at: new Date().toISOString() })
      .eq("org_id", b.org.id)
      .eq("id", b.brand.id);
    expect(result.error).toBeNull();
    expect((await db.rpc("schedule_mock_publish", args(b, await draft(b)))).error).not.toBeNull();
    await waitUntilDue(when);
    await db.rpc("dispatch_due_mock_publishes", { p_limit: 100 });
    expect(await job(r.data!)).toMatchObject({
      status: "blocked",
      blocked_reason: "brand_inactive",
      receipt: null,
    });
  });
});

describe("mock media integration", () => {
  it("stores a private image, invalidates approval, refuses cross-tenant reads and blocks stale scheduled media", async () => {
    const sharp = (await import("sharp")).default;
    const png = await sharp({
      create: { width: 12, height: 8, channels: 3, background: "#193B55" },
    })
      .png()
      .toBuffer();
    const d = await draft(a);
    const attachment = {
      p_org: a.org.id,
      p_draft: d.id,
      p_actor: a.id,
      p_expected_updated_at: d.updated_at,
      p_png: png.toString("base64"),
      p_width: 12,
      p_height: 8,
      p_alt: "Fictional reminder",
    };
    expect((await a.client.rpc("set_mock_media", attachment)).error).not.toBeNull();
    expect((await db.rpc("set_mock_media", { ...attachment, p_actor: b.id })).data).toBe(false);
    const results = await Promise.all([
      db.rpc("set_mock_media", attachment),
      db.rpc("set_mock_media", attachment),
    ]);
    expect(results.filter((r) => r.data === true)).toHaveLength(1);
    const current = (await db.from("drafts").select().eq("id", d.id).single()).data!;
    expect(current.status).toBe("pending");
    expect(current.approved_by).toBeNull();
    expect((await db.rpc("schedule_mock_publish", args(a, current))).error).not.toBeNull();
    const ref = (current.metadata as { mock_media: { id: string; digest: string; alt: string } })
      .mock_media;
    expect(ref.alt).toBe("Fictional reminder");
    const read = {
      p_org: a.org.id,
      p_actor: a.id,
      p_draft: d.id,
      p_asset: ref.id,
      p_digest: ref.digest,
    };
    expect(Buffer.from((await db.rpc("read_mock_media", read)).data!, "base64")).toEqual(png);
    expect((await db.rpc("read_mock_media", { ...read, p_actor: b.id })).data).toBeNull();
    expect(
      (await db.rpc("read_mock_media", { ...read, p_org: b.org.id, p_actor: b.id })).data,
    ).toBeNull();
    expect((await a.client.rpc("read_mock_media", read)).error).not.toBeNull();
    expect(
      (
        await db
          .from("drafts")
          .update({ status: "approved", approved_at: new Date().toISOString(), approved_by: a.id })
          .eq("id", d.id)
      ).error,
    ).not.toBeNull();
    expect((await db.from("drafts").update({ metadata: {} }).eq("id", d.id)).error).not.toBeNull();
    expect(
      (
        await db
          .from("drafts")
          .update({ metadata: { mock_media: { ...ref, alt: "Forged" } } })
          .eq("id", d.id)
      ).error,
    ).not.toBeNull();
    expect(
      (
        await db
          .from("drafts")
          .update({ metadata: { mock_media: { ...ref, digest: "0".repeat(64) } } })
          .eq("id", d.id)
      ).error,
    ).not.toBeNull();
    const approval = {
      p_org: a.org.id,
      p_actor: a.id,
      p_draft: d.id,
      p_expected_updated_at: current.updated_at,
      p_title: current.title,
      p_body: current.body,
      p_metadata: current.metadata,
    };
    expect(
      (await db.rpc("approve_mock_media", { ...approval, p_expected_updated_at: d.updated_at }))
        .data,
    ).toBe(false);
    expect((await db.rpc("approve_mock_media", { ...approval, p_actor: b.id })).data).toBe(false);
    expect(
      (await db.from("memberships").insert({ org_id: a.org.id, user_id: b.id, role: "reviewer" }))
        .error,
    ).toBeNull();
    expect(
      (
        await db.rpc("set_mock_media", {
          ...attachment,
          p_actor: b.id,
          p_expected_updated_at: current.updated_at,
        })
      ).data,
    ).toBe(false);
    expect((await db.rpc("approve_mock_media", { ...approval, p_actor: b.id })).data).toBe(true);
    const approved = (await db.from("drafts").select().eq("id", d.id).single()).data!;
    expect(
      (await db.rpc("schedule_mock_publish", { ...args(a, approved), p_metadata: {} })).error,
    ).not.toBeNull();
    const when = new Date(Date.now() + 4000).toISOString();
    const scheduled = await db.rpc("schedule_mock_publish", args(a, approved, when));
    expect(scheduled.error).toBeNull();
    expect(
      (
        await db.rpc("set_mock_media", {
          ...attachment,
          p_expected_updated_at: approved.updated_at,
          p_png: null,
          p_alt: null,
          p_width: null,
          p_height: null,
        })
      ).data,
    ).toBe(true);
    expect((await db.rpc("read_mock_media", read)).data).toBeNull();
    await waitUntilDue(when);
    await db.rpc("dispatch_due_mock_publishes", { p_limit: 100 });
    expect(await job(scheduled.data!)).toMatchObject({
      status: "blocked",
      blocked_reason: "approval_changed",
      receipt: null,
    });
    const pending = (await db.from("drafts").select().eq("id", d.id).single()).data!;
    expect(
      (await db.rpc("set_mock_media", { ...attachment, p_expected_updated_at: pending.updated_at }))
        .data,
    ).toBe(true);
    const attached = (await db.from("drafts").select().eq("id", d.id).single()).data!;
    expect(
      (
        await db.rpc("approve_mock_media", {
          ...approval,
          p_actor: b.id,
          p_expected_updated_at: attached.updated_at,
          p_metadata: attached.metadata,
        })
      ).data,
    ).toBe(true);
    const reviewed = (await db.from("drafts").select().eq("id", d.id).single()).data!;
    expect(
      (await db.from("drafts").update({ approved_by: a.id }).eq("id", d.id)).error,
    ).not.toBeNull();
    const due = new Date(Date.now() + 4000).toISOString();
    const successful = await db.rpc("schedule_mock_publish", args(a, reviewed, due));
    expect(successful.error).toBeNull();
    await waitUntilDue(due);
    await db.rpc("dispatch_due_mock_publishes", { p_limit: 100 });
    expect(await job(successful.data!)).toMatchObject({
      status: "delivered_mock",
      receipt: `mock:${successful.data}`,
    });
  }, 20000);
});
