import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  requireOrg: vi.fn(),
  createService: vi.fn(),
  enabled: vi.fn(),
  revalidatePath: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({ requireOrg: mocks.requireOrg }));
vi.mock("@/lib/db/service", () => ({ createSupabaseServiceClient: mocks.createService }));
vi.mock("@/lib/publishing/mock-mode", () => ({ mockPublishingEnabled: mocks.enabled }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
import {
  approveAndScheduleMock,
  cancelMockDelivery,
} from "@/app/(app)/[org]/_actions/mock-publishing";

const org = { id: "org-a", slug: "business", plan: "growth", market: "UK" };
const user = { id: "human-a" };
const req = {
  draftId: "a0000000-0000-4000-8000-000000000003",
  confirmed: true,
  channel: "linkedin",
  title: null,
  body: "Text",
  metadata: {},
  expectedUpdatedAt: "2026-12-24T00:00:00Z",
  scheduledFor: "2026-12-26T10:00:00Z",
};
describe("publishing server actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabled.mockReturnValue(true);
    mocks.requireOrg.mockResolvedValue({ org, user, role: "owner" });
    mocks.createService.mockReturnValue({ rpc: mocks.rpc });
    mocks.rpc.mockResolvedValue({ data: req.draftId, error: null });
  });
  it("short-circuits the disabled flag before authentication or data access", async () => {
    mocks.enabled.mockReturnValue(false);
    expect((await approveAndScheduleMock(org.slug, req)).ok).toBe(false);
    expect((await cancelMockDelivery(org.slug, req.draftId)).ok).toBe(false);
    expect(mocks.requireOrg).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("does not trust caller tenant or actor or accept malformed payload", async () => {
    expect(
      (await approveAndScheduleMock(org.slug, { ...req, orgId: "org-b", actor: "other" })).ok,
    ).toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("derives tenant and actor from the verified session", async () => {
    expect((await approveAndScheduleMock(org.slug, req)).ok).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith("schedule_mock_publish", {
      p_org: org.id,
      p_draft: req.draftId,
      p_actor: user.id,
      p_when: req.scheduledFor,
      p_expected_updated_at: req.expectedUpdatedAt,
      p_channel: req.channel,
      p_title: req.title,
      p_body: req.body,
      p_metadata: req.metadata,
    });
  });
  it("prevents scheduling when the org plan does not allow social assets", async () => {
    mocks.requireOrg.mockResolvedValue({ org: { ...org, plan: "free" }, user });
    expect((await approveAndScheduleMock(org.slug, req)).ok).toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("uses an authenticated org for cancellation; returns false for a terminal or unknown job", async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    expect((await cancelMockDelivery(org.slug, req.draftId)).ok).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith("cancel_mock_publish", {
      p_org: org.id,
      p_actor: user.id,
      p_job: req.draftId,
    });
  });
  it("fails closed if the schedule RPC returns no valid job id", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect((await approveAndScheduleMock(org.slug, req)).ok).toBe(false);
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
  it("does not leak raw database errors or claim a duplicate was queued", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "23505", message: "PRIVATE" } });
    const r = await approveAndScheduleMock(org.slug, req);
    expect(r.ok).toBe(false);
    expect(r.message).not.toContain("PRIVATE");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});
