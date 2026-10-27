import { NextResponse, type NextRequest } from "next/server";

import { track } from "@/lib/analytics/events";
import { createSupabaseServerClient } from "@/lib/db/server";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { buildOrgExport } from "@/lib/privacy/export";
import { rateLimit } from "@/lib/security/rate-limit";

/** Owner-only download of everything held for the organisation (spec §9 data rights). */
export async function GET(request: NextRequest) {
  const slug = request.nextUrl.searchParams.get("org") ?? "";
  if (!/^[a-z0-9-]{3,48}$/.test(slug)) return new NextResponse(null, { status: 404 });
  const db = await createSupabaseServerClient();
  if (!db) return new NextResponse(null, { status: 503 });
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return new NextResponse(null, { status: 401 });
  const { data: org } = await db
    .from("organizations")
    .select("*, memberships!inner(role, user_id)")
    .eq("slug", slug)
    .is("deleted_at", null)
    .eq("memberships.user_id", auth.user.id)
    .maybeSingle();
  if (!org) return new NextResponse(null, { status: 404 });
  const { memberships, ...orgRow } = org as typeof org & { memberships: { role: string }[] };
  if (memberships[0]?.role !== "owner")
    return NextResponse.json(
      { error: "Only the account owner can export all data." },
      { status: 403 },
    );

  const svc = createSupabaseServiceClient();
  if (!(await rateLimit("exportByUser", auth.user.id, svc)))
    return NextResponse.json(
      { error: "You've just exported. Try again in a few minutes." },
      { status: 429 },
    );
  let zip: Uint8Array;
  try {
    zip = await buildOrgExport(db, svc, orgRow);
  } catch (e) {
    console.error("[export]", e instanceof Error ? e.message : e);
    return NextResponse.json(
      { error: "We couldn't put your export together. Please try again in a minute." },
      { status: 500 },
    );
  }
  await track({ name: "data_exported", orgId: orgRow.id, userId: auth.user.id }, svc);
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(Buffer.from(zip), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="funnel-aether-${slug}-${date}.zip"`,
      "cache-control": "no-store",
    },
  });
}
