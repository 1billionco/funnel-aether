import { NextResponse, type NextRequest } from "next/server";

import { createSupabaseServiceClient } from "@/lib/db/service";
import { unsubscribeByToken } from "@/lib/email/unsubscribe";

/** RFC 8058 one-click unsubscribe (List-Unsubscribe-Post), used by Gmail, Outlook and others. */
export async function POST(
  _request: NextRequest,
  { params }: RouteContext<"/api/public/unsubscribe/[token]">,
) {
  const { token } = await params;
  const svc = createSupabaseServiceClient();
  if (!svc) return new NextResponse(null, { status: 503 });
  const done = await unsubscribeByToken(svc, token);
  return new NextResponse(null, { status: done ? 200 : 404 });
}
