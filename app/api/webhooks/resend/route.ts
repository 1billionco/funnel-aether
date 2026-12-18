import { NextResponse, type NextRequest } from "next/server";

import { createSupabaseServiceClient } from "@/lib/db/service";
import { parseEnv } from "@/lib/env";
import { applyEmailEvent, type ResendEvent } from "@/lib/email/events";
import { verifyStandardWebhook } from "@/lib/email/webhooks";

/** Resend delivery events (bounces, complaints, deliveries, opens). Signature-verified. */
export async function POST(request: NextRequest) {
  const raw = await request.text();
  const h = request.headers;
  const eventId = h.get("svix-id") ?? h.get("webhook-id");
  const ok = verifyStandardWebhook(
    raw,
    {
      id: eventId,
      timestamp: h.get("svix-timestamp") ?? h.get("webhook-timestamp"),
      signature: h.get("svix-signature") ?? h.get("webhook-signature"),
    },
    parseEnv().RESEND_WEBHOOK_SECRET,
  );
  if (!ok) return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  let event: ResendEvent;
  try {
    event = JSON.parse(raw) as ResendEvent;
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  const svc = createSupabaseServiceClient();
  if (!svc) return NextResponse.json({ error: "not configured" }, { status: 503 });
  // Idempotent: replays find the same send and only ever move it forward.
  const result = await applyEmailEvent(svc, event, eventId ?? undefined);
  return NextResponse.json(result);
}
