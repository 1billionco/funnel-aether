import { track } from "../analytics/events";
import type { ServiceSupabase } from "../db/service";
import { rescoreLead } from "../leads/capture";

const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Honours an unsubscribe immediately (spec §8). Returns the business name for the confirmation. */
export async function unsubscribeByToken(db: ServiceSupabase, token: string) {
  if (!TOKEN.test(token)) return null;
  const { data } = await db.rpc("unsubscribe_lead", { p_token: token });
  const r = data as { ok: boolean; org_name?: string; org_id?: string; lead_id?: string } | null;
  if (!r?.ok) return null;
  await rescoreLead(db, r.org_id!, r.lead_id!);
  await track({ name: "email_unsubscribed", orgId: r.org_id }, db);
  return { orgName: r.org_name ?? "this business" };
}

export async function lookupUnsubscribe(db: ServiceSupabase, token: string) {
  if (!TOKEN.test(token)) return null;
  const { data } = await db
    .from("leads")
    .select("unsubscribed_at, organizations!inner(name)")
    .eq("unsubscribe_token", token)
    .maybeSingle();
  if (!data) return null;
  return {
    orgName: (data.organizations as unknown as { name: string }).name,
    unsubscribed: !!data.unsubscribed_at,
  };
}
