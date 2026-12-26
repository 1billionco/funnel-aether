/** Netlify secrets stay in the Functions scope. Do not log or return this object. */
export function founderPreviewEnv(context: string | undefined): Record<string, string | undefined> {
  const keys = [
    "AETHER_FOUNDER_PREVIEW",
    "AETHER_FOUNDER_PREVIEW_USER",
    "AETHER_FOUNDER_PREVIEW_ORG",
    "AETHER_FOUNDER_PREVIEW_DB_HOST",
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "NEXT_PUBLIC_SITE_URL",
    "BACKGROUND_FN_SECRET",
    "AETHER_IMAGE_PILOT_PROVIDER",
    "AETHER_IMAGE_PILOT_CF_FREE_ONLY",
    "AETHER_IMAGE_PILOT_CF_ACCOUNT_ID",
    "AETHER_IMAGE_PILOT_CF_TOKEN",
  ] as const;
  return { ...Object.fromEntries(keys.map((k) => [k, Netlify.env.get(k)])), CONTEXT: context };
}
