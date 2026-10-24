import { NextResponse, type NextRequest } from "next/server";

import { createSupabaseServerClient } from "@/lib/db/server";
import { EXPORT_HEADERS, toCsv } from "@/lib/leads/csv";

/**
 * CSV export of an org's leads (members only, via RLS), including consent
 * records. Cells are neutralised against spreadsheet formula injection.
 */
export async function GET(request: NextRequest) {
  const slug = request.nextUrl.searchParams.get("org") ?? "";
  if (!/^[a-z0-9-]{3,48}$/.test(slug)) return new NextResponse(null, { status: 404 });
  const db = await createSupabaseServerClient();
  if (!db) return new NextResponse(null, { status: 503 });
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return new NextResponse(null, { status: 401 });
  const { data: org } = await db
    .from("organizations")
    .select("id, slug")
    .eq("slug", slug)
    .is("deleted_at", null)
    .maybeSingle();
  if (!org) return new NextResponse(null, { status: 404 });

  const rows: unknown[][] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await db
      .from("leads")
      .select("*")
      .eq("org_id", org.id)
      .order("created_at")
      .range(from, from + 999);
    for (const l of data ?? []) {
      const utm = (l.utm ?? {}) as Record<string, string>;
      rows.push([
        l.name,
        l.email,
        l.phone,
        l.company,
        l.status,
        l.score,
        l.score_band,
        l.source,
        l.email_marketing_consent && !l.unsubscribed_at ? "yes" : "no",
        l.consent_at,
        l.consent_text,
        l.whatsapp_opt_in ? "yes" : "no",
        l.unsubscribed_at,
        utm.utm_source,
        utm.utm_medium,
        utm.utm_campaign,
        l.created_at,
        l.message,
        l.notes,
      ]);
    }
    if (!data || data.length < 1000) break;
  }
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(`﻿${toCsv([...EXPORT_HEADERS], rows)}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${org.slug}-leads-${date}.csv"`,
      "cache-control": "no-store",
    },
  });
}
