/** Run locally with explicitly configured disposable DB and AETHER_MOCK_PUBLISHING=1.
 * No credentials are read from remote services and no real content can be sent.
 * Default repeat interval = 5 seconds; --once runs one bounded batch for tests.
 */
import { createSupabaseServiceClient } from "../lib/db/service";
import { mockPublishingEnabled } from "../lib/publishing/mock-mode";
import { dispatchMockDeliveries } from "../lib/publishing/mock-worker";
import { setTimeout } from "node:timers/promises";

async function main() {
  if (!mockPublishingEnabled())
    throw new Error("Mock publishing requires an explicitly enabled local database.");
  const db = createSupabaseServiceClient();
  if (!db) throw new Error("Local database not configured.");
  const once = process.argv.includes("--once");
  let stopping = false;
  process.once("SIGINT", () => {
    stopping = true;
  });
  process.once("SIGTERM", () => {
    stopping = true;
  });
  do {
    try {
      const count = await dispatchMockDeliveries(db);
      if (count) console.info("Mock publishing jobs resolved:", count);
    } catch {
      console.error("Mock dispatch failed; no external posting occurred.");
      if (once) {
        process.exitCode = 1;
        return;
      }
    }
    if (!once && !stopping) await setTimeout(5_000);
  } while (!once && !stopping);
}

void main().catch(() => {
  console.error("Mock publishing worker could not start; check local configuration.");
  process.exitCode = 1;
});
