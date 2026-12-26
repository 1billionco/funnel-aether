import { mockPublishingEnabled } from "@/lib/publishing/mock-mode";

/** The strategy experiment never runs in a deployed build or with paid AI keys. */
export function localPlanningEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return (
    mockPublishingEnabled(env) &&
    !["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "VOYAGE_API_KEY"].some((key) => env[key]?.trim())
  );
}
