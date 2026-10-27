import { NextResponse, type NextRequest } from "next/server";

import { processBillingEvent } from "@/lib/billing/apply";
import { normaliseStripeEvent, verifyStripeSignature } from "@/lib/billing/stripe";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { parseEnv } from "@/lib/env";

/**
 * Stripe billing events. Signature-verified against the raw body, processed
 * once per event id. Plans change here and only here (spec §12 M7).
 */
export async function POST(request: NextRequest) {
  const env = parseEnv();
  const raw = await request.text();
  try {
    verifyStripeSignature(raw, request.headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET);
  } catch {
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  if (typeof payload.id !== "string" || typeof payload.type !== "string")
    return NextResponse.json({ error: "invalid event" }, { status: 400 });
  const db = createSupabaseServiceClient();
  if (!db) return NextResponse.json({ error: "not configured" }, { status: 503 });
  try {
    const result = await processBillingEvent(db, {
      provider: "stripe",
      eventId: payload.id,
      type: payload.type,
      event: normaliseStripeEvent(env, payload),
    });
    // "busy": the same event is being handled by another delivery; ask Stripe to retry later.
    return NextResponse.json(result, { status: result.status === "busy" ? 409 : 200 });
  } catch (e) {
    console.error("[billing] stripe webhook failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "temporary failure" }, { status: 500 });
  }
}
