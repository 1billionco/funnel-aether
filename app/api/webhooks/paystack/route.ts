import { NextResponse, type NextRequest } from "next/server";

import { processBillingEvent } from "@/lib/billing/apply";
import {
  normalisePaystackEvent,
  paystackEventId,
  verifyPaystackSignature,
} from "@/lib/billing/paystack";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { parseEnv } from "@/lib/env";

/**
 * Paystack billing events (NGN). Signature-verified (HMAC-SHA512 of the raw
 * body with the secret key), processed once per event. Plans and credit packs
 * change here and only here (spec §12 M7).
 */
export async function POST(request: NextRequest) {
  const env = parseEnv();
  const raw = await request.text();
  try {
    verifyPaystackSignature(
      raw,
      request.headers.get("x-paystack-signature"),
      env.PAYSTACK_SECRET_KEY,
    );
  } catch {
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  if (typeof payload.event !== "string")
    return NextResponse.json({ error: "invalid event" }, { status: 400 });
  const db = createSupabaseServiceClient();
  if (!db) return NextResponse.json({ error: "not configured" }, { status: 503 });
  try {
    const result = await processBillingEvent(db, {
      provider: "paystack",
      eventId: paystackEventId(raw),
      type: payload.event,
      event: normalisePaystackEvent(env, payload),
    });
    return NextResponse.json(result, { status: result.status === "busy" ? 409 : 200 });
  } catch (e) {
    console.error("[billing] paystack webhook failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "temporary failure" }, { status: 500 });
  }
}
