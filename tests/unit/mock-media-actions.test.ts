import { createHash } from "node:crypto";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  requireOrg: vi.fn(),
  enabled: vi.fn(),
  service: vi.fn(),
  rpc: vi.fn(),
  canonical: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({
  requireOrg: mocks.requireOrg,
  canEdit: (r: string) => ["owner", "editor"].includes(r),
}));
vi.mock("@/lib/db/service", () => ({ createSupabaseServiceClient: mocks.service }));
vi.mock("@/lib/publishing/mock-mode", () => ({ mockPublishingEnabled: mocks.enabled }));
vi.mock("@/lib/publishing/mock-media", () => ({ canonicalMockMedia: mocks.canonical }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));
import { changeMockMedia, approveReviewedMockMedia } from "@/app/(app)/[org]/_actions/mock-media";
import { GET } from "@/app/api/mock-media/[slug]/[draft]/[asset]/[digest]/route";
const draft = "a0000000-0000-4000-8000-000000000001";
const revision = "2026-12-25T00:00:00Z";
const approval = {
  draft,
  updated: revision,
  title: "Approved title",
  body: "Approved text",
  metadata: {
    mock_media: { id: draft, alt: "Demo", digest: "a".repeat(64), width: 12, height: 8 },
  },
  confirmed: true,
};
function upload() {
  const form = new FormData();
  form.set("draft", draft);
  form.set("updated", revision);
  form.set("file", new File(["test data"], "test.png", { type: "image/png" }));
  form.set("alt", "Demo");
  form.set("rights", "yes");
  return form;
}
const route = {
  params: Promise.resolve({ slug: "business", draft, asset: draft, digest: "a".repeat(64) }),
};
describe("mock media server boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabled.mockReturnValue(true);
    mocks.requireOrg.mockResolvedValue({
      org: { id: "org-a", slug: "business", market: "UK", plan: "growth" },
      user: { id: "user-a" },
      role: "owner",
    });
    mocks.service.mockReturnValue({ rpc: mocks.rpc });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    mocks.canonical.mockResolvedValue({ png: "a", width: 12, height: 8 });
  });
  it("rejects all upload, approval, preview actions before auth/decoding when disabled", async () => {
    mocks.enabled.mockReturnValue(false);
    expect((await changeMockMedia("business", upload())).ok).toBe(false);
    expect((await approveReviewedMockMedia("business", approval)).ok).toBe(false);
    expect((await GET(new Request("http://localhost"), route)).status).toBe(404);
    expect(mocks.requireOrg).not.toHaveBeenCalled();
    expect(mocks.canonical).not.toHaveBeenCalled();
  });
  it("requires permission and alt text, and denies reviewer uploads", async () => {
    const form = upload();
    form.delete("rights");
    expect((await changeMockMedia("business", form)).ok).toBe(false);
    mocks.requireOrg.mockResolvedValue({
      org: { id: "org-a", slug: "business", market: "UK", plan: "growth" },
      user: { id: "user-a" },
      role: "reviewer",
    });
    expect((await changeMockMedia("business", upload())).ok).toBe(false);
    expect(mocks.canonical).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("uses only authenticated org and actor for canonical attachment and approval", async () => {
    const form = upload();
    form.set("org", "forged");
    form.set("actor", "forged");
    expect((await changeMockMedia("business", form)).ok).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith("set_mock_media", {
      p_org: "org-a",
      p_actor: "user-a",
      p_draft: draft,
      p_expected_updated_at: revision,
      p_png: "a",
      p_width: 12,
      p_height: 8,
      p_alt: "Demo",
    });
    expect((await approveReviewedMockMedia("business", approval)).ok).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith("approve_mock_media", {
      p_org: "org-a",
      p_actor: "user-a",
      p_draft: draft,
      p_expected_updated_at: revision,
      p_title: approval.title,
      p_body: approval.body,
      p_metadata: approval.metadata,
    });
  });
  it("preview is scoped to session, uses a fixed PNG MIME and no cache", async () => {
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "blue" } })
      .png()
      .toBuffer();
    const digest = createHash("sha256").update(png).digest("hex");
    mocks.rpc.mockResolvedValue({ data: png.toString("base64"), error: null });
    const res = await GET(new Request("http://localhost"), {
      params: Promise.resolve({ slug: "business", draft, asset: draft, digest }),
    });
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.rpc).toHaveBeenCalledWith("read_mock_media", {
      p_org: "org-a",
      p_actor: "user-a",
      p_draft: draft,
      p_asset: draft,
      p_digest: digest,
    });
  });
});
