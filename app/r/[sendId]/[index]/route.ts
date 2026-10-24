import { NextResponse, type NextRequest } from "next/server";

import { track } from "@/lib/analytics/events";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { withOrg } from "@/lib/db/with-org";
import { rescoreLead } from "@/lib/leads/capture";

/**
 * Click tracking (spec §8: clicks are the primary engagement metric). Only
 * redirects to a link that was in that email, so it can't be used as an
 * open redirect.
 */
export async function GET(_request: NextRequest, { params }: RouteContext<"/r/[sendId]/[index]">) {
  const { sendId, index } = await params;
  const i = Number(index);
  if (!/^[0-9a-f-]{36}$/i.test(sendId) || !Number.isInteger(i) || i < 0 || i > 200)
    return new NextResponse("Link not found", { status: 404 });
  const svc = createSupabaseServiceClient();
  if (!svc) return new NextResponse("Link not found", { status: 404 });
  const { data: send } = await svc
    .from("sends")
    .select("id, org_id, lead_id, campaign_id, links, clicked_at")
    .eq("id", sendId)
    .maybeSingle();
  const target = Array.isArray(send?.links) ? send.links[i] : undefined;
  if (!send || typeof target !== "string" || !/^https?:\/\//i.test(target))
    return new NextResponse("Link not found", { status: 404 });

  if (send.lead_id) {
    const scoped = withOrg(svc, send.org_id);
    const now = new Date().toISOString();
    if (!send.clicked_at) await scoped.update("sends", { clicked_at: now }).eq("id", send.id);
    await scoped.insert("lead_events", {
      lead_id: send.lead_id,
      type: "clicked",
      payload: { send_id: send.id, url: target.slice(0, 500) },
    });
    await scoped.update("leads", { last_activity_at: now }).eq("id", send.lead_id);
    await rescoreLead(svc, send.org_id, send.lead_id);
    if (!send.clicked_at)
      await track(
        { name: "email_clicked", orgId: send.org_id, props: { campaign_id: send.campaign_id } },
        svc,
      );
  }
  return NextResponse.redirect(target, 302);
}
