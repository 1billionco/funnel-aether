import { deliveryMode } from "@/lib/email/readiness";
import { EmailSendError } from "@/lib/email/provider";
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

const live = parseEnv({
  NEXT_PUBLIC_SITE_URL: "https://app.example.test",
  NEXT_PUBLIC_APP_ENV: "production",
  RESEND_API_KEY: "example",
  EMAIL_FROM_DOMAIN: "mail.example.test",
  RESEND_WEBHOOK_SECRET: "example",
});

it("allows configured production delivery only on its canonical HTTPS origin", async () => {
  expect(deliveryMode(live, "production")).toBe("live");
  const rpc = vi.fn();
  const db = { rpc } as unknown as ServiceSupabase;
  await expect(
    dispatchDueSends(db, { origin: "https://preview.example.test", senderEnv: live }),
  ).rejects.toThrow("unavailable");
  await expect(
    dispatchDueSends(db, {
      origin: live.NEXT_PUBLIC_SITE_URL!,
      senderEnv: { ...live, RESEND_WEBHOOK_SECRET: undefined },
    }),
  ).rejects.toThrow("unavailable");
  expect(rpc).not.toHaveBeenCalled();
});

it.each(["branch-deploy", "deploy-preview", "dev", "local", ""])(
  "disables real mail in %s",
  (context) => {
    expect(deliveryMode(live, context)).toBe("off");
  },
);
it.each([
  "http://app.example.test",
  "https://app.example.test/path",
  "https://user@app.example.test",
  "invalid",
  "",
])("rejects invalid site origin %s", (url) => {
  expect(deliveryMode({ ...live, NEXT_PUBLIC_SITE_URL: url }, "production")).toBe("off");
});
it("allows a marked simulation only on a local app with a local database", () => {
  const env = parseEnv({
    NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3100",
    NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
  });
  expect(deliveryMode(env, "local")).toBe("test");
  expect(
    deliveryMode({ ...env, NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" }, "local"),
  ).toBe("off");
  expect(deliveryMode(env, "production")).toBe("off");
});
it.each([408, 409, 429, 500, 503])(
  "retains the idempotency key for uncertain provider status %i",
  (status) => {
    expect(new EmailSendError("test", status).permanent).toBe(false);
  },
);
it("treats an invalid recipient as permanent", () => {
  expect(new EmailSendError("test", 422).permanent).toBe(true);
});
