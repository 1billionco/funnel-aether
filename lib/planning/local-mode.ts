import { hostedPreviewAllowed } from "@/lib/publishing/founder-preview";
import { mockPublishingEnabled } from "@/lib/publishing/mock-mode";

/** The original local strategy experiment remains loopback-only and uses no paid AI keys. */
export function localPlanningEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return (
    mockPublishingEnabled(env) &&
    !["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "VOYAGE_API_KEY"].some((key) => env[key]?.trim())
  );
}

export function planningPreviewAllowed(
  scope: Parameters<typeof hostedPreviewAllowed>[0],
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  return localPlanningEnabled(env) || hostedPreviewAllowed(scope, env);
}
