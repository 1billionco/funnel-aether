/** A distinct, fail-closed hosted preview, never a relaxation of local mock mode.
 * IDs are configured on the server for exactly one founder-owned demo business. */
import { mockPublishingEnabled } from "./mock-mode";
type Env = Readonly<Record<string, string | undefined>>;
type Scope = {
  org: {
    id: string;
    created_by?: string | null;
    is_demo: boolean;
    status: string;
    deleted_at?: string | null;
  };
  user: { id: string };
  role: string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function hostedPreviewConfig(env: Env = process.env) {
  if (
    env.AETHER_FOUNDER_PREVIEW !== "1" ||
    (env.CONTEXT && env.CONTEXT !== "production") ||
    env.AETHER_MOCK_PUBLISHING === "1" ||
    !env.SUPABASE_SERVICE_ROLE_KEY ||
    !uuid.test(env.AETHER_FOUNDER_PREVIEW_USER ?? "") ||
    !uuid.test(env.AETHER_FOUNDER_PREVIEW_ORG ?? "")
  )
    return null;
  try {
    const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL ?? "");
    if (
      url.protocol !== "https:" ||
      url.hostname !== env.AETHER_FOUNDER_PREVIEW_DB_HOST ||
      !url.hostname.endsWith(".supabase.co") ||
      url.username ||
      url.password ||
      url.port ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      return null;
  } catch {
    return null;
  }
  return { userId: env.AETHER_FOUNDER_PREVIEW_USER!, orgId: env.AETHER_FOUNDER_PREVIEW_ORG! };
}
export function hostedPreviewAllowed(scope: Scope, env: Env = process.env) {
  const config = hostedPreviewConfig(env);
  return (
    !!config &&
    scope.user.id === config.userId &&
    scope.org.id === config.orgId &&
    scope.org.created_by === config.userId &&
    scope.org.is_demo === true &&
    scope.org.status === "active" &&
    !scope.org.deleted_at &&
    scope.role === "owner"
  );
}
export function publishingPreviewConfigured(env: Env = process.env) {
  return mockPublishingEnabled(env) || !!hostedPreviewConfig(env);
}
export function publishingPreviewAllowed(scope: Scope, env: Env = process.env) {
  return mockPublishingEnabled(env) || hostedPreviewAllowed(scope, env);
}
