import type { ServiceSupabase } from "@/lib/db/service";
import { mockPublishingEnabled } from "./mock-mode";

/** Exactly one transaction writes a mock receipt; no provider calls. A failed
 * database transaction may safely be retried by the next worker tick. */
export async function dispatchMockDeliveries(db: ServiceSupabase, limit = 25) {
  if (!mockPublishingEnabled()) throw new Error("Mock publishing is disabled.");
  const { data, error } = await db.rpc("dispatch_due_mock_publishes", { p_limit: limit });
  if (error) throw new Error("Mock publishing dispatch failed.");
  return data ?? 0;
}
