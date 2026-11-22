import { track } from "../analytics/events";
import { limit, type Market, type PlanId } from "../credits/plans";
import type { ServiceSupabase } from "../db/service";
import { parseEnv, type Env } from "../env";

import { sendBillingEmail } from "./emails";

/**
 * Free beta access (D-074): when a business was created with an invite code
 * that grants a plan, it gets that plan free until the code's end date.
 * Call right after create_organization. Never throws: sign-up must not fail
 * because of a perk.
 */
export async function applyInviteGrant(
  db: ServiceSupabase,
  org: { id: string; market: Market },
  userId: string,
) {
  try {
    const { data: redemption } = await db
      .from("invite_redemptions")
      .select("beta_invites(grants_plan, grant_until)")
      .eq("org_id", org.id)
      .maybeSingle();
    const invite = (redemption?.beta_invites ?? null) as {
      grants_plan: PlanId | null;
      grant_until: string | null;
    } | null;
    if (!invite?.grants_plan || !invite.grant_until) return null;
    if (Date.parse(invite.grant_until) <= Date.now()) return null;
    const { error } = await db.rpc("grant_beta_plan", {
      p_org: org.id,
      p_plan: invite.grants_plan,
      p_allowance: limit({ plan: invite.grants_plan, market: org.market }, "monthly_credits_milli"),
      p_until: invite.grant_until,
    });
    if (error) throw new Error(error.message);
    await track(
      {
        name: "beta_plan_granted",
        orgId: org.id,
        userId,
        props: { plan: invite.grants_plan, until: invite.grant_until },
      },
      db,
    );
    return invite.grants_plan;
  } catch (e) {
    console.error("[beta] grant failed", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Daily: moves businesses whose free beta plan has run out to Free, and tells the owner. */
export async function endExpiredBetaPlans(
  db: ServiceSupabase,
  now = new Date(),
  max = 50,
  env: Env = parseEnv(),
) {
  const { data: due, error } = await db
    .from("organizations")
    .select("id, name, market, plan")
    .lt("beta_plan_until", now.toISOString())
    .order("beta_plan_until", { ascending: true })
    .limit(max);
  if (error) throw new Error(`find expired beta plans: ${error.message}`);
  let ended = 0;
  for (const org of due ?? []) {
    const { data: moved, error: endError } = await db.rpc("end_beta_plan", {
      p_org: org.id,
      p_free_allowance: limit({ plan: "free", market: org.market }, "monthly_credits_milli"),
    });
    if (endError) {
      console.error(`[beta] ending ${org.id} failed:`, endError.message);
      continue;
    }
    if (!moved) continue;
    ended++;
    await track({ name: "beta_plan_ended", orgId: org.id, props: { plan: org.plan } }, db);
    await sendBillingEmail(db, org, "beta_ended", `beta-ended-${org.id}`, {}, env);
  }
  return ended;
}
