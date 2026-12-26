import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/resend/route";
import { signStandardWebhook } from "@/lib/email/webhooks";
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/db/service", () => ({ createSupabaseServiceClient: () => ({ rpc }) }));
const secret = "whsec_dW5pdC10ZXN0";
beforeEach(() => {
  vi.stubEnv("RESEND_WEBHOOK_SECRET", secret);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
function send(body: unknown) {
  const raw = JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000);
  const id = "signed-event-1";
  return POST(
    new NextRequest("https://app.example.test/api/webhooks/resend", {
      method: "POST",
      body: raw,
      headers: {
        "svix-id": id,
        "svix-timestamp": String(ts),
        "svix-signature": signStandardWebhook(raw, id, ts, secret),
      },
    }),
  );
}
it("rejects malformed signed payloads before a database call", async () => {
  expect((await send(null)).status).toBe(400);
  expect((await send({ type: "email.bounced", data: { email_id: 1 } })).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});
it("asks for retry when a signed event arrives before the provider ID is stored", async () => {
  rpc
    .mockResolvedValueOnce({ data: { handled: false } })
    .mockResolvedValueOnce({ data: { handled: true } });
  const event = { type: "email.complained", data: { email_id: "mail-1" } };
  expect((await send(event)).status).toBe(503);
  expect((await send(event)).status).toBe(200);
  for (const args of rpc.mock.calls)
    expect(args).toEqual([
      "apply_delivery_event",
      expect.objectContaining({ p_message: "mail-1", p_event: "signed-event-1" }),
    ]);
});
it("acknowledges unrelated provider notifications without writes", async () => {
  expect((await send({ type: "email.sent", data: { email_id: "mail-1" } })).status).toBe(200);
  expect(rpc).not.toHaveBeenCalled();
});
