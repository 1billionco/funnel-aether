import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { dispatchDueSends } from "@/lib/email/dispatch";
import { parseEnv } from "@/lib/env";
import { reembedBrand } from "@/lib/brand-voice/process";
import { onRequestError } from "@/instrumentation";
import scheduled from "../../netlify/functions/dispatch-campaigns.mjs";
import background from "../../netlify/functions/dispatch-campaigns-background.mjs";
import { BACKGROUND_SECRET_HEADER } from "@/lib/jobs/secret";

const config = {
  CONTEXT: "production",
  NEXT_PUBLIC_APP_ENV: "production",
  NEXT_PUBLIC_SUPABASE_URL: "https://db.example.test",
  SUPABASE_SERVICE_ROLE_KEY: "test-only",
  NEXT_PUBLIC_SITE_URL: "https://app.example.test",
  RESEND_API_KEY: "test-only",
  EMAIL_FROM_DOMAIN: "mail.example.test",
  RESEND_WEBHOOK_SECRET: "test-only",
  BACKGROUND_FN_SECRET: "worker-test",
};
const env = parseEnv(config);
const opts = { senderEnv: env, origin: config.NEXT_PUBLIC_SITE_URL };
const lease = "2026-12-01T12:00:00Z";
const row = {
  id: "send-1",
  org_id: "tenant",
  lead_id: "recipient",
  campaign_id: "campaign",
  campaign_step_id: "step",
  lease_until: lease,
};
const transport = vi.fn<typeof fetch>();
const attempts: string[] = [];
const statuses: string[] = [];
let approvals: (boolean | null)[] = [];
let responses: number[] = [];
let failWrite = false;
let batches = 0;
let claimed = 0;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("Netlify", { env: { get: (key: keyof typeof config) => config[key] } });
  vi.stubGlobal("fetch", transport);
  attempts.length = 0;
  statuses.length = 0;
  claimed = 0;
  batches = 0;
  failWrite = false;
  approvals = [true];
  responses = [200];
  transport.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").at(-1);
    if (url.host === "api.resend.com") {
      attempts.push(new Headers(init?.headers).get("idempotency-key")!);
      return Response.json({ id: "provider-id" }, { status: responses.shift() ?? 500 });
    }
    if (url.host === "api.voyageai.com")
      return Response.json({ data: [{ index: 0, embedding: Array(1024).fill(0.1) }] });
    if (url.host !== "db.example.test") throw new Error("Unexpected host");
    switch (table) {
      case "claim_delivery_batch":
        return Response.json(claimed++ ? [] : [row]);
      case "organizations":
        return Response.json({ name: "Test", business_address: "Test address", is_demo: false });
      case "campaigns":
        return Response.json({ ai_footer: false });
      case "campaign_steps":
        return Response.json({ drafts: { status: "approved", title: "Demo", body: "Hello" } });
      case "leads":
        return Response.json({
          name: "Test",
          email: "recipient@example.test",
          unsubscribe_token: "token",
        });
      case "memberships":
        return Response.json([]);
      case "send_allowed":
        return Response.json(approvals.shift() ?? null);
      case "sends": {
        if (
          url.searchParams.get("org_id") !== "eq.tenant" ||
          url.searchParams.get("lease_until") !== "eq." + lease
        )
          throw new Error("Missing tenant or lease");
        statuses.push(JSON.parse(String(init?.body)).status);
        if (failWrite) return Response.json({ message: "write failed" }, { status: 400 });
        return Response.json({ id: row.id });
      }
      case "brand_chunks":
        if (url.searchParams.get("org_id") !== "eq.tenant") throw new Error("Missing tenant");
        if (init?.method === "PATCH") return Response.json({ id: "chunk" });
        return Response.json(batches++ ? [] : [{ id: "chunk", content: "Example text" }]);
      default:
        return new Response(null, { status: 204 });
    }
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  transport.mockReset();
});

it("rechecks consent after a provider timeout before another attempt", async () => {
  approvals = [true, false];
  responses = [408];
  await dispatchDueSends(createSupabaseServiceClient(env)!, opts);
  expect(attempts).toEqual([row.id]);
  expect(statuses).toEqual(["skipped"]);
});
it("leaves a temporary pause queued for recovery", async () => {
  approvals = [null];
  await dispatchDueSends(createSupabaseServiceClient(env)!, opts);
  expect(claimed).toBe(1);
  expect(attempts).toEqual([]);
  expect(statuses).toEqual([]);
});
it("retries with a stable provider key", async () => {
  approvals = [true, true, true];
  responses = [429, 503, 200];
  expect((await dispatchDueSends(createSupabaseServiceClient(env)!, opts)).sent).toBe(1);
  expect(attempts).toEqual([row.id, row.id, row.id]);
  expect(statuses).toEqual(["sent"]);
});
it("cannot mark a provider-accepted message failed on a database outage", async () => {
  failWrite = true;
  await dispatchDueSends(createSupabaseServiceClient(env)!, opts);
  expect(statuses).toEqual(["sent"]);
  expect(console.error).toHaveBeenCalledWith("Delivery requires reconciliation", row.id);
});
it("records permanent rejection once", async () => {
  responses = [422];
  await dispatchDueSends(createSupabaseServiceClient(env)!, opts);
  expect(attempts).toEqual([row.id]);
  expect(statuses).toEqual(["failed"]);
});
it("authenticates background workers before claiming any rows", async () => {
  const url = "https://app.example.test/worker";
  await background(new Request(url));
  expect(transport).not.toHaveBeenCalled();
  await background(
    new Request(url, { headers: { [BACKGROUND_SECRET_HEADER]: config.BACKGROUND_FN_SECRET } }),
  );
  expect(statuses).toEqual(["sent"]);
});
it("blocks deployment previews even with full credentials", async () => {
  vi.stubGlobal("Netlify", {
    env: {
      get: (key: keyof typeof config) => (key === "CONTEXT" ? "deploy-preview" : config[key]),
    },
  });
  await scheduled();
  await background(new Request("https://app.example.test"));
  expect(transport).not.toHaveBeenCalled();
});
it("runs the scheduled worker in production", async () => {
  await scheduled();
  expect(statuses).toEqual(["sent"]);
});
it("re-indexes only stale rows and checks for additional batches", async () => {
  vi.stubEnv("VOYAGE_API_KEY", "test");
  vi.stubEnv("EMBEDDING_DIM", "1024");
  const result = await reembedBrand(createSupabaseServiceClient(env)!, "tenant", "brand");
  expect(result.reembedded).toBe(1);
  expect(batches).toBe(2);
});
it("omits raw URLs, headers and exception messages from request telemetry", async () => {
  await onRequestError(
    Object.assign(new Error("private message"), { digest: "abc" }),
    {
      path: "/u/private-token",
      method: "GET",
      headers: { cookie: "private-cookie" },
    } as Parameters<typeof onRequestError>[1],
    { routePath: "/u/[token]", routeType: "render" } as Parameters<typeof onRequestError>[2],
  );
  expect(console.error).toHaveBeenCalledWith(
    JSON.stringify({
      event: "server_request_error",
      digest: "abc",
      route: "/u/[token]",
      method: "GET",
      type: "render",
    }),
  );
});
