import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockPublishingEnabled } from "@/lib/publishing/mock-mode";
import { scheduleMockSchema } from "@/lib/publishing/mock-rules";
import { mockPostText, utcScheduleInput } from "@/lib/publishing/mock-shared";
import { dispatchMockDeliveries } from "@/lib/publishing/mock-worker";
import type { ServiceSupabase } from "@/lib/db/service";

const baseEnv = {
  AETHER_MOCK_PUBLISHING: "1",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  SUPABASE_SERVICE_ROLE_KEY: "disposable-local-test",
  NODE_ENV: "development",
} as const;

describe("mock publishing safety gate", () => {
  it("is default-off and rejects missing secrets", () => {
    expect(mockPublishingEnabled({})).toBe(false);
    expect(mockPublishingEnabled({ ...baseEnv, AETHER_MOCK_PUBLISHING: "0" })).toBe(false);
    expect(mockPublishingEnabled({ ...baseEnv, SUPABASE_SERVICE_ROLE_KEY: "" })).toBe(false);
  });
  it.each([
    "https://example.supabase.co",
    "http://localhost.example.com",
    "https://127.0.0.1",
    "http://127.0.0.1@remote.example",
    "http://127.0.0.1/path",
    "not a url",
    "http://localhost:54322",
    "http://localhost",
    "http://localhost:54321?key=secret",
    "http://localhost#different",
  ])("rejects non-local or malformed URL %s", (url) => {
    expect(mockPublishingEnabled({ ...baseEnv, NEXT_PUBLIC_SUPABASE_URL: url })).toBe(false);
  });
  it("does not run in production or hosted preview", () => {
    expect(mockPublishingEnabled({ ...baseEnv, NODE_ENV: "production" })).toBe(false);
    expect(mockPublishingEnabled({ ...baseEnv, NETLIFY: "true" })).toBe(false);
    expect(mockPublishingEnabled({ ...baseEnv, CONTEXT: "deploy-preview" })).toBe(false);
    expect(mockPublishingEnabled({ ...baseEnv, NEXT_PUBLIC_APP_ENV: "production" })).toBe(false);
    expect(mockPublishingEnabled(baseEnv)).toBe(true);
  });
});
const request = {
  draftId: "a0000000-0000-4000-8000-000000000003",
  confirmed: true,
  channel: "linkedin",
  title: null,
  body: "Approved exact text.",
  metadata: { hashtags: ["#demo"] },
  expectedUpdatedAt: "2026-12-25T11:00:00.123456+00:00",
  scheduledFor: "2026-12-26T09:30:00Z",
};
describe("exact explicit schedule", () => {
  it("accepts real offset-aware timestamps and an explicit confirmation", () => {
    expect(scheduleMockSchema.safeParse(request).success).toBe(true);
    expect(
      scheduleMockSchema.safeParse({ ...request, scheduledFor: "2026-12-26T09:30:00+01:00" })
        .success,
    ).toBe(true);
  });
  it.each([
    { confirmed: false },
    { channel: "instagram" },
    { body: "" },
    { scheduledFor: "2026-12-26T09:30:00" },
    { expectedUpdatedAt: "2026-12-25T11:00:00" },
    { orgId: "forged-org" },
    { actor: "forged-actor" },
  ])("rejects invalid or forged schedule %j", (patch) => {
    expect(scheduleMockSchema.safeParse({ ...request, ...patch }).success).toBe(false);
  });
  it("shows the exact body plus only preview-appended hashtags", () => {
    expect(mockPostText("Copy #existing", ["#existing", "#new", "#second"])).toBe(
      "Copy #existing\n\n#new #second",
    );
    expect(mockPostText("Plain copy", undefined)).toBe("Plain copy");
  });
  it("converts the UTC control exactly, even around daylight savings", () => {
    expect(utcScheduleInput("2027-03-28T01:30")).toBe("2027-03-28T01:30:00.000Z");
    expect(utcScheduleInput("2027-10-31T01:30")).toBe("2027-10-31T01:30:00.000Z");
    expect(utcScheduleInput("2027-02-29T10:00")).toBeNull();
    expect(utcScheduleInput("2027-01-01T25:00")).toBeNull();
    expect(utcScheduleInput("2027-01-01T10:00+02:00")).toBeNull();
  });
});
describe("dispatch", () => {
  beforeEach(() => vi.unstubAllEnvs());
  it("never invokes SQL while disabled", async () => {
    vi.stubEnv("AETHER_MOCK_PUBLISHING", "");
    const rpc = vi.fn();
    await expect(dispatchMockDeliveries({ rpc } as unknown as ServiceSupabase)).rejects.toThrow(
      "disabled",
    );
    expect(rpc).not.toHaveBeenCalled();
  });
  it("only asks the database to resolve bounded mock jobs and hides backend details on failure", async () => {
    for (const [key, value] of Object.entries(baseEnv)) vi.stubEnv(key, value);
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: 2, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "private" } });
    const db = { rpc } as unknown as ServiceSupabase;
    await expect(dispatchMockDeliveries(db, 10)).resolves.toBe(2);
    expect(rpc).toHaveBeenCalledWith("dispatch_due_mock_publishes", { p_limit: 10 });
    await expect(dispatchMockDeliveries(db)).rejects.toThrow("Mock publishing dispatch failed.");
    vi.unstubAllEnvs();
  });
});
