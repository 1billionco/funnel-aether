import { describe, it, expect } from "vitest";
import {
  hostedPreviewConfig,
  hostedPreviewAllowed,
  publishingPreviewAllowed,
} from "@/lib/publishing/founder-preview";
import { hostedImageConfigured } from "@/lib/publishing/hosted-image";
const userId = "a0000000-0000-4000-8000-000000000001",
  orgId = "a0000000-0000-4000-8000-000000000002";
const env = {
  AETHER_FOUNDER_PREVIEW: "1",
  AETHER_FOUNDER_PREVIEW_USER: userId,
  AETHER_FOUNDER_PREVIEW_ORG: orgId,
  AETHER_FOUNDER_PREVIEW_DB_HOST: "example.supabase.co",
  NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "synthetic",
  CONTEXT: "production",
  AETHER_IMAGE_PILOT_PROVIDER: "cloudflare",
  AETHER_IMAGE_PILOT_CF_FREE_ONLY: "1",
  AETHER_IMAGE_PILOT_CF_ACCOUNT_ID: "0".repeat(32),
  AETHER_IMAGE_PILOT_CF_TOKEN: "synthetic",
  BACKGROUND_FN_SECRET: "synthetic",
  NEXT_PUBLIC_SITE_URL: "https://example.netlify.app",
};
const scope = {
  org: { id: orgId, created_by: userId, is_demo: true, status: "active", deleted_at: null },
  user: { id: userId },
  role: "owner",
};
describe("hosted founder preview", () => {
  it("allows only exact configured active founder-owned demo; never the actual client workspace", () => {
    expect(hostedPreviewAllowed(scope, env)).toBe(true);
    for (const org of [
      { ...scope.org, is_demo: false },
      { ...scope.org, id: userId },
      { ...scope.org, created_by: orgId },
      { ...scope.org, status: "paused" },
      { ...scope.org, deleted_at: "2026-12-26" },
    ])
      expect(hostedPreviewAllowed({ ...scope, org }, env)).toBe(false);
    expect(publishingPreviewAllowed({ ...scope, user: { id: orgId } }, env)).toBe(false);
    expect(hostedPreviewAllowed({ ...scope, role: "editor" }, env)).toBe(false);
    expect(hostedPreviewAllowed({ ...scope, role: "reviewer" }, env)).toBe(false);
  });
  it("fails closed for missing config, wrong DB, deploy preview, or local flag", () => {
    for (const patch of [
      { AETHER_FOUNDER_PREVIEW: "0" },
      { CONTEXT: "deploy-preview" },
      { AETHER_MOCK_PUBLISHING: "1" },
      { AETHER_FOUNDER_PREVIEW_ORG: "" },
      { SUPABASE_SERVICE_ROLE_KEY: "" },
      { NEXT_PUBLIC_SUPABASE_URL: "https://other.supabase.co" },
      { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" },
      { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co/other" },
      { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co?x=y" },
    ])
      expect(hostedPreviewConfig({ ...env, ...patch })).toBeNull();
  });
  it("does not silently switch provider, allow paid mode, or accept unconfigured image credentials", () => {
    expect(hostedImageConfigured(env)).toBe(true);
    for (const patch of [
      { AETHER_IMAGE_PILOT_PROVIDER: "openai" },
      { AETHER_IMAGE_PILOT_CF_FREE_ONLY: "0" },
      { AETHER_IMAGE_PILOT_CF_TOKEN: "" },
      { BACKGROUND_FN_SECRET: "" },
      { NEXT_PUBLIC_SITE_URL: "http://example.netlify.app" },
      { NEXT_PUBLIC_SITE_URL: "https://example.netlify.app/private" },
    ])
      expect(hostedImageConfigured({ ...env, ...patch })).toBe(false);
  });
});
