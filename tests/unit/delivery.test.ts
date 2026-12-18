import { afterEach, expect, it, vi } from "vitest";
import type { ServiceSupabase } from "@/lib/db/service";
import { dispatchDueSends } from "@/lib/email/dispatch";
import { parseEnv } from "@/lib/env";
import { reembedBrand } from "@/lib/brand-voice/process";

afterEach(() => {
  vi.unstubAllEnvs();
});
it("does not automatically claim campaigns with missing email configuration", async () => {
  const rpc = vi.fn();
  const db = { rpc } as unknown as ServiceSupabase;
  for (const env of [{}, { RESEND_API_KEY: "test" }, { EMAIL_FROM_DOMAIN: "example.test" }]) {
    await expect(
      dispatchDueSends(db, { origin: "https://example.test", senderEnv: parseEnv(env) }),
    ).rejects.toThrow("explicit test provider");
  }
  expect(rpc).not.toHaveBeenCalled();
});
it("never replaces real document vectors with mock vectors", async () => {
  vi.stubEnv("VOYAGE_API_KEY", "");
  const from = vi.fn();
  await expect(
    reembedBrand({ from } as unknown as ServiceSupabase, "org", "brand"),
  ).rejects.toThrow("live embedding provider");
  expect(from).not.toHaveBeenCalled();
});
