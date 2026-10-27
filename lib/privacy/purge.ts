import type { ServiceSupabase } from "../db/service";
import { BRAND_DOCS_BUCKET, IMPORTS_BUCKET } from "../storage/buckets";

/** Buckets whose files live under `<org_id>/…`. */
const BUCKETS = [BRAND_DOCS_BUCKET, IMPORTS_BUCKET];
const LIST_PAGE = 1000;

/** Every object path under a prefix (storage lists one folder level at a time, paged). */
async function listAll(db: ServiceSupabase, bucket: string, prefix: string): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ; offset += LIST_PAGE) {
    const { data, error } = await db.storage
      .from(bucket)
      .list(prefix, { limit: LIST_PAGE, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error(`list ${bucket}/${prefix}: ${error.message}`);
    for (const entry of data ?? []) {
      const path = `${prefix}/${entry.name}`;
      // Folders have no id; files do.
      if (entry.id) out.push(path);
      else out.push(...(await listAll(db, bucket, path)));
    }
    if (!data || data.length < LIST_PAGE) return out;
  }
}

function must(res: { error: { message: string } | null }, what: string) {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
}

async function purgeOne(db: ServiceSupabase, orgId: string) {
  for (const bucket of BUCKETS) {
    const paths = await listAll(db, bucket, orgId);
    for (let i = 0; i < paths.length; i += 100)
      must(await db.storage.from(bucket).remove(paths.slice(i, i + 100)), `remove ${bucket}`);
  }
  // Campaign steps hold their drafts with "on delete restrict"; remove campaigns first.
  must(await db.from("campaigns").delete().eq("org_id", orgId), "delete campaigns");
  // Product events can describe people: erase them. AI cost records are kept for the
  // spend totals but stripped of who made them (org_id is nulled by the cascade below).
  must(await db.from("events").delete().eq("org_id", orgId), "delete events");
  must(
    await db.from("usage_events").update({ user_id: null }).eq("org_id", orgId),
    "anonymise usage",
  );
  // Everything else cascades from the organisation row.
  must(await db.from("organizations").delete().eq("id", orgId), "delete organisation");
  await db
    .from("admin_audit")
    .insert({ actor: null, action: "org_purged", payload: { org_id: orgId } });
}

/**
 * Permanently erases organisations deleted more than 30 days ago (spec §7.4 #9).
 * Each is handled on its own: one failure is logged and retried next run, and
 * never blocks the others. User accounts stay (people can belong to other businesses).
 */
export async function purgeDeletedOrgs(db: ServiceSupabase, now = new Date(), max = 20) {
  const { data: due, error } = await db
    .from("organizations")
    .select("id")
    .not("deleted_at", "is", null)
    .lt("purge_after", now.toISOString())
    .order("purge_after", { ascending: true })
    .limit(max);
  if (error) throw new Error(`find due: ${error.message}`);
  let purged = 0;
  for (const org of due ?? []) {
    try {
      await purgeOne(db, org.id);
      purged++;
    } catch (e) {
      console.error(`[purge] ${org.id} failed, will retry:`, e instanceof Error ? e.message : e);
    }
  }
  return purged;
}
