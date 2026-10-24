import { NextResponse, type NextRequest } from "next/server";
import QRCode from "qrcode";

import { createSupabaseServerClient } from "@/lib/db/server";
import { publicFormUrl } from "@/lib/leads/forms";
import { siteOrigin } from "@/lib/site-url";

/** QR code for a form (members only, via RLS). Scans carry ref=qr for attribution. */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/forms/[id]/qr">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse(null, { status: 404 });
  const db = await createSupabaseServerClient();
  if (!db) return new NextResponse(null, { status: 503 });
  const { data: form } = await db.from("forms").select("slug").eq("id", id).maybeSingle();
  if (!form) return new NextResponse(null, { status: 404 });

  const url = `${publicFormUrl(siteOrigin(request.headers), form.slug)}?ref=qr`;
  const format = request.nextUrl.searchParams.get("format") === "png" ? "png" : "svg";
  const download = request.nextUrl.searchParams.get("download") === "1";
  const headers: Record<string, string> = {
    "cache-control": "private, max-age=3600",
    ...(download
      ? { "content-disposition": `attachment; filename="form-${form.slug}-qr.${format}"` }
      : {}),
  };
  if (format === "png") {
    const png = await QRCode.toBuffer(url, { width: 1024, margin: 2, errorCorrectionLevel: "M" });
    return new NextResponse(new Uint8Array(png), {
      headers: { ...headers, "content-type": "image/png" },
    });
  }
  const svg = await QRCode.toString(url, { type: "svg", margin: 2, errorCorrectionLevel: "M" });
  return new NextResponse(svg, { headers: { ...headers, "content-type": "image/svg+xml" } });
}
