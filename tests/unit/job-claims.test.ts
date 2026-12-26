import { afterEach, expect, it, vi } from "vitest";
import { dispatchJob } from "@/lib/jobs/dispatch";
import { JOB_HANDLERS, runJob } from "@/lib/jobs/handlers";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { parseEnv } from "@/lib/env";
const { after } = vi.hoisted(() => ({ after: vi.fn() }));
vi.mock("next/server", () => ({ after }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  after.mockReset();
});
function client() {
  return createSupabaseServiceClient(
    parseEnv({
      NEXT_PUBLIC_SUPABASE_URL: "https://db.example.test",
      SUPABASE_SERVICE_ROLE_KEY: "test",
    }),
  )!;
}
it("only one worker handles the same job when both read queued", async () => {
  const handler = vi.spyOn(JOB_HANDLERS, "process_document").mockResolvedValue({ ok: true });
  let claims = 0;
  const updates: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit) => {
      const url = new URL(input);
      if (init.method === "GET")
        return Response.json([
          {
            id: "j",
            org_id: "org",
            type: "process_document",
            status: "queued",
            attempts: 0,
            payload: { documentId: "d" },
          },
        ]);
      const { status } = JSON.parse(String(init.body));
      if (status === "running") {
        expect(url.searchParams.get("status")).toBe("eq.queued");
        expect(url.searchParams.get("attempts")).toBe("eq.0");
        expect(url.searchParams.get("org_id")).toBe("eq.org");
        return Response.json(claims++ === 0 ? [{ id: "j" }] : []);
      }
      updates.push(status);
      return new Response(null, { status: 204 });
    }),
  );
  const db = client();
  await Promise.all([runJob(db, "j"), runJob(db, "j")]);
  expect(claims).toBe(2);
  expect(handler).toHaveBeenCalledTimes(1);
  expect(updates).toEqual(["succeeded"]);
});
it.each([202, 503, 0])("handles background handoff result %i", async (status) => {
  vi.stubEnv("JOB_RUNNER", "netlify");
  vi.stubEnv("BACKGROUND_FN_SECRET", "secret");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://app.example.test");
  const request = vi.fn(async (input: string) => {
    if (new URL(input).host === "db.example.test") return Response.json({ id: "j" });
    if (!status) throw new Error("network timeout");
    return new Response(null, { status });
  });
  vi.stubGlobal("fetch", request);
  expect(
    await dispatchJob(
      { orgId: "org", type: "process_document", payload: { documentId: "d" } },
      client(),
    ),
  ).toBe("j");
  expect(request).toHaveBeenCalledTimes(2);
  expect(after).toHaveBeenCalledTimes(status === 202 ? 0 : 1);
});
