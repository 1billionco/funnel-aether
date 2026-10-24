import type { ServiceSupabase } from "../db/service";
import { hasEvent, track } from "./events";

/**
 * first_value_reached (spec §10) = first approved draft AND (first lead OR
 * first campaign send). Called after each of those happens; records the event
 * once per org, with the time since sign-up for the time-to-value guardrail.
 */
export async function maybeFirstValue(db: ServiceSupabase, orgId: string) {
  if (await hasEvent(db, orgId, "first_value_reached")) return false;
  const [approved, leads, sends] = await Promise.all([
    hasEvent(db, orgId, "draft_approved"),
    hasEvent(db, orgId, "lead_captured"),
    hasEvent(db, orgId, "email_sent"),
  ]);
  if (!approved || !(leads || sends)) return false;
  const { data: org } = await db
    .from("organizations")
    .select("created_at")
    .eq("id", orgId)
    .maybeSingle();
  const hours = org ? (Date.now() - new Date(org.created_at).getTime()) / 3_600_000 : null;
  await track(
    {
      name: "first_value_reached",
      orgId,
      props: {
        via: leads ? "lead" : "campaign",
        hours_since_signup: hours ? Math.round(hours) : null,
      },
    },
    db,
  );
  return true;
}
