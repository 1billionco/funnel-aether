import { beforeAll, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { createUserWithOrg, serviceClient, anonClient } from "../support/supabase";
import { localSupabaseEnv } from "../support/local-env";
import { queueHostedImage, runHostedImage } from "@/lib/publishing/hosted-image";
import type { Database } from "@/lib/db/types";
type Tenant = Awaited<ReturnType<typeof createUserWithOrg>>;
type Draft = Database["public"]["Tables"]["drafts"]["Row"];
const db = () => serviceClient();
let a: Tenant, b: Tenant;
beforeAll(async () => {
  const url = new URL(localSupabaseEnv().url);
  if (
    url.protocol !== "http:" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.port !== "54321"
  )
    throw Error("Disposable local database required");
  [a, b] = await Promise.all([
    createUserWithOrg("founder-preview-a"),
    createUserWithOrg("founder-preview-b"),
  ]);
  const { error } = await db()
    .from("organizations")
    .update({ is_demo: true, plan: "growth" })
    .in("id", [a.org.id, b.org.id]);
  if (error) throw error;
  const p = await db()
    .from("profiles")
    .update({ is_founder_admin: true })
    .in("user_id", [a.id, b.id]);
  if (p.error) throw p.error;
});
function env(t: Tenant) {
  return {
    AETHER_FOUNDER_PREVIEW: "1",
    AETHER_FOUNDER_PREVIEW_USER: t.id,
    AETHER_FOUNDER_PREVIEW_ORG: t.org.id,
    AETHER_FOUNDER_PREVIEW_DB_HOST: "example.supabase.co",
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "fake",
    CONTEXT: "production",
    AETHER_IMAGE_PILOT_PROVIDER: "cloudflare",
    AETHER_IMAGE_PILOT_CF_FREE_ONLY: "1",
    AETHER_IMAGE_PILOT_CF_ACCOUNT_ID: "0".repeat(32),
    AETHER_IMAGE_PILOT_CF_TOKEN: "fake",
    BACKGROUND_FN_SECRET: "fake",
    NEXT_PUBLIC_SITE_URL: "https://example.netlify.app",
  };
}
async function draft(t: Tenant, status: "approved" | "pending"): Promise<Draft> {
  const { data, error } = await db()
    .from("drafts")
    .insert({
      org_id: t.org.id,
      brand_id: t.brand.id,
      type: "social_post",
      channel: "linkedin",
      title: "Founder preview demo",
      body: "Approved exact copy",
      status,
      approved_by: status === "approved" ? t.id : null,
      approved_at: status === "approved" ? new Date().toISOString() : null,
      is_mock: true,
    })
    .select()
    .single();
  if (error || !data) throw error;
  if (status === "approved") {
    const r = await db()
      .from("approval_events")
      .insert({ org_id: t.org.id, draft_id: data.id, actor: t.id, action: "approve" });
    if (r.error) throw r.error;
  }
  return data;
}
describe("founder hosted preview database enforcement", () => {
  it("reserves one image before dispatch, claims exactly once, binds image, and denies client access", async () => {
    const d = await draft(a, "pending");
    const input = {
      orgId: a.org.id,
      actor: a.id,
      draftId: d.id,
      brandId: d.brand_id,
      updated: d.updated_at,
      direction: "A clean blue editorial graphic",
      alt: "A blue editorial graphic",
    };
    const request = vi.fn(async () => new Response(null, { status: 202 }));
    expect((await queueHostedImage(db(), { ...input, orgId: b.org.id }, env(a), request)).ok).toBe(
      false,
    );
    expect(request).not.toHaveBeenCalled();
    const results = await Promise.all([
      queueHostedImage(db(), input, env(a), request),
      queueHostedImage(db(), input, env(a), request),
    ]);
    expect(results.filter((x) => x.ok)).toHaveLength(1);
    expect(request).toHaveBeenCalledTimes(1);
    const { data: job, error } = await db()
      .from("founder_image_trials")
      .select("*")
      .eq("org_id", a.org.id)
      .single();
    expect(error).toBeNull();
    expect(job?.state).toBe("pending");
    expect((await a.client.from("founder_image_trials").select("id")).error).not.toBeNull();
    expect((await b.client.from("founder_image_trials").select("id")).error).not.toBeNull();
    const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: "blue" } })
      .png()
      .toBuffer();
    const generate = vi.fn(async () => ({ png: png.toString("base64"), width: 32, height: 32 }));
    await Promise.all([
      runHostedImage(db(), job!.id, env(a), generate),
      runHostedImage(db(), job!.id, env(a), generate),
      runHostedImage(db(), job!.id, env(b), generate),
    ]);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(
      (
        await db()
          .from("usage_events")
          .select("provider,feature,est_cost_usd")
          .eq("org_id", a.org.id)
          .eq("ref_id", job!.id)
      ).data,
    ).toEqual([{ provider: "cloudflare", feature: "founder_image_preview", est_cost_usd: 0 }]);
    expect(
      (await db().from("founder_image_trials").select("state").eq("id", job!.id).single()).data,
    ).toEqual({ state: "attached" });
    const read = await db()
      .from("drafts")
      .select("metadata,status,posted_at")
      .eq("id", d.id)
      .single();
    expect(read.data).toMatchObject({
      status: "pending",
      posted_at: null,
      metadata: { mock_media: { alt: input.alt } },
    });
    expect(
      (await db().from("founder_image_trials").update({ state: "pending" }).eq("id", job!.id))
        .error,
    ).not.toBeNull();
    await runHostedImage(db(), job!.id, env(a), generate);
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("consumes a stale trial with no provider call, even if the worker is retried", async () => {
    const d = await draft(b, "pending");
    const input = {
      orgId: b.org.id,
      actor: b.id,
      draftId: d.id,
      brandId: d.brand_id,
      updated: d.updated_at,
      direction: "Simple graphic",
      alt: "Simple alt",
    };
    const request = vi.fn(async () => new Response(null, { status: 202 }));
    expect((await queueHostedImage(db(), input, env(b), request)).ok).toBe(true);
    const { data: job } = await db()
      .from("founder_image_trials")
      .select("id")
      .eq("org_id", b.org.id)
      .single();
    await db().from("drafts").update({ body: "Edited after approval" }).eq("id", d.id);
    const generate = vi.fn();
    await runHostedImage(db(), job!.id, env(b), generate);
    await runHostedImage(db(), job!.id, env(b), generate);
    expect(generate).not.toHaveBeenCalled();
    expect(
      (await db().from("founder_image_trials").select("state").eq("id", job!.id).single()).data,
    ).toEqual({ state: "stale" });
  });
  it("scoped scheduler cannot deliver another org's job and never marks a real post", async () => {
    const [d1, d2] = await Promise.all([draft(a, "approved"), draft(b, "approved")]);
    const when = new Date(Date.now() + 3000).toISOString();
    const args = (t: Tenant, d: Draft) => ({
      p_org: t.org.id,
      p_draft: d.id,
      p_actor: t.id,
      p_when: when,
      p_expected_updated_at: d.updated_at,
      p_channel: d.channel,
      p_title: d.title,
      p_body: d.body,
      p_metadata: d.metadata,
    });
    const [j1, j2] = await Promise.all([
      db().rpc("schedule_mock_publish", args(a, d1)),
      db().rpc("schedule_mock_publish", args(b, d2)),
    ]);
    expect(j1.error).toBeNull();
    expect(j2.error).toBeNull();
    expect(
      (await anonClient().rpc("dispatch_due_founder_preview_publishes", { p_org: a.org.id })).error,
    ).not.toBeNull();
    expect(
      (await a.client.rpc("dispatch_due_founder_preview_publishes", { p_org: a.org.id })).error,
    ).not.toBeNull();
    await new Promise((r) => setTimeout(r, Math.max(Date.parse(when) - Date.now() + 300, 0)));
    const dispatch = await db().rpc("dispatch_due_founder_preview_publishes", {
      p_org: a.org.id,
      p_limit: 25,
    });
    expect(dispatch.error).toBeNull();
    expect(dispatch.data).toBe(1);
    expect(
      (await db().from("mock_publish_jobs").select("status,receipt").eq("id", j1.data!).single())
        .data,
    ).toEqual({ status: "delivered_mock", receipt: "mock:" + j1.data });
    expect(
      (await db().from("mock_publish_jobs").select("status,receipt").eq("id", j2.data!).single())
        .data,
    ).toEqual({ status: "queued", receipt: null });
    expect((await db().from("drafts").select("posted_at").eq("id", d1.id).single()).data).toEqual({
      posted_at: null,
    });
    await db().rpc("cancel_mock_publish", { p_org: b.org.id, p_job: j2.data!, p_actor: b.id });
  });
});
