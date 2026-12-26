import { beforeEach, describe, expect, it, vi } from "vitest";

const slug = "joshua-adoghe-personal-brand";
const id = "a0000000-0000-4000-8000-000000000001";
const revision = "2026-12-26T08:00:00.000001+00:00";
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  mode: vi.fn(),
  enabled: vi.fn(),
  reserve: vi.fn(),
  generate: vi.fn(),
  query: vi.fn(),
  rpc: vi.fn(),
  service: vi.fn(),
  refresh: vi.fn(),
  prompt: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({ requireOrg: mocks.auth }));
vi.mock("@/lib/publishing/mock-mode", () => ({ mockPublishingEnabled: mocks.mode }));
vi.mock("@/lib/publishing/image-pilot", () => ({
  PILOT_SLUG: "joshua-adoghe-personal-brand",
  imagePilotProvider: mocks.enabled,
  reservePilotAttempt: mocks.reserve,
  generatePilotImage: mocks.generate,
  buildImagePrompt: mocks.prompt,
}));
vi.mock("@/lib/db/service", () => ({ createSupabaseServiceClient: mocks.service }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));
import { generatePersonalBrandImage } from "@/app/(app)/[org]/_actions/image-pilot";
const request = {
  draft: id,
  updated: revision,
  direction: "Navy editorial layout",
  alt: "Diagram of workflow",
  consent: true,
  provider: "cloudflare",
};
const draft = {
  id,
  brand_id: "brand-a",
  type: "social_post",
  channel: "linkedin",
  status: "pending",
  title: "AI oversight",
  body: "Human approval first",
  updated_at: revision,
  sent_at: null,
  posted_at: null,
};
const brand = { name: "Joshua Adoghe", audience: "Marketers", offer: "Insights" };
function response(data: unknown) {
  const chain = {
    select: vi.fn(),
    eq: vi.fn(),
    is: vi.fn(),
    maybeSingle: vi.fn(async () => ({ data, error: null })),
  };
  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  chain.is.mockReturnValue(chain);
  return chain;
}
function owner(role = "owner") {
  return {
    org: { slug, id: "org-a", is_demo: true, status: "active", plan: "growth", market: "UK" },
    user: { id: "actor" },
    role,
    db: { from: mocks.query },
  };
}
describe("image pilot action security boundary", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.mode.mockReturnValue(true);
    mocks.enabled.mockReturnValue("cloudflare");
    mocks.auth.mockResolvedValue(owner());
    mocks.service.mockReturnValue({ rpc: mocks.rpc });
    mocks.query.mockImplementation((table: string) => response(table === "drafts" ? draft : brand));
    mocks.generate.mockResolvedValue({ png: "test", width: 24, height: 24 });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    mocks.prompt.mockReturnValue("bounded prompt");
  });
  it("blocks non-pilot org, production, missing consent, forged input", async () => {
    expect((await generatePersonalBrandImage("different", request)).ok).toBe(false);
    expect((await generatePersonalBrandImage(slug, { ...request, consent: false })).ok).toBe(false);
    expect((await generatePersonalBrandImage(slug, { ...request, actor: "forged" })).ok).toBe(
      false,
    );
    mocks.mode.mockReturnValue(false);
    expect((await generatePersonalBrandImage(slug, request)).ok).toBe(false);
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("requires owner, active demo, and configured provider", async () => {
    mocks.auth.mockResolvedValue(owner("editor"));
    expect((await generatePersonalBrandImage(slug, request)).ok).toBe(false);
    mocks.auth.mockResolvedValue(owner());
    mocks.enabled.mockReturnValue(null);
    expect((await generatePersonalBrandImage(slug, request)).message).toContain(
      "selected image API is not configured",
    );
    expect(mocks.reserve).not.toHaveBeenCalled();
  });
  it("rejects a stale revision, even microsecond changes, before spending", async () => {
    mocks.query.mockImplementation(() =>
      response({ ...draft, updated_at: "2026-12-26T08:00:00.000002+00:00" }),
    );
    expect((await generatePersonalBrandImage(slug, request)).ok).toBe(false);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("uses current authenticated text and exact attachment RPC, not client-provided ids or prompt", async () => {
    expect((await generatePersonalBrandImage(slug, request)).ok).toBe(true);
    expect(mocks.prompt).toHaveBeenCalledWith({
      brandName: brand.name,
      audience: brand.audience,
      offer: brand.offer,
      title: draft.title,
      body: draft.body,
      direction: request.direction,
    });
    expect(mocks.reserve).toHaveBeenCalledTimes(1);
    expect(mocks.generate).toHaveBeenCalledWith("bounded prompt", "actor", "cloudflare");
    expect(mocks.rpc).toHaveBeenCalledWith("set_mock_media", {
      p_org: "org-a",
      p_actor: "actor",
      p_draft: id,
      p_expected_updated_at: revision,
      p_png: "test",
      p_width: 24,
      p_height: 24,
      p_alt: request.alt,
    });
  });
  it("does not retry when budget exhausted, provider fails or stale attachment is rejected", async () => {
    mocks.reserve.mockRejectedValueOnce(Error("EEXIST"));
    expect((await generatePersonalBrandImage(slug, request)).ok).toBe(false);
    expect(mocks.generate).not.toHaveBeenCalled();
    mocks.generate.mockRejectedValueOnce(Error("provider"));
    expect((await generatePersonalBrandImage(slug, request)).ok).toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValueOnce({ data: false, error: null });
    expect((await generatePersonalBrandImage(slug, request)).ok).toBe(false);
    expect(mocks.generate).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});
