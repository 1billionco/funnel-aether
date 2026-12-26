"use server";

import { revalidatePath } from "next/cache";
import { requireOrg } from "@/lib/auth/session";
import { can } from "@/lib/credits/plans";
import { createSupabaseServiceClient } from "@/lib/db/service";
import {
  publishingPreviewConfigured,
  publishingPreviewAllowed,
} from "@/lib/publishing/founder-preview";
import { cancelMockSchema, scheduleMockSchema } from "@/lib/publishing/mock-rules";

const disabled = { ok: false, message: "Mock publishing is unavailable." };

/** Only the verified server session supplies actor and org; SQL rechecks both. */
export async function approveAndScheduleMock(slug: string, raw: unknown) {
  if (!publishingPreviewConfigured()) return disabled;
  const parsed = scheduleMockSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Check the post and confirmation." };
  const session = await requireOrg(slug);
  if (!publishingPreviewAllowed(session)) return disabled;
  const { org, user } = session;
  if (!can(org, "social_assets")) return disabled;
  const svc = createSupabaseServiceClient();
  if (!svc) return disabled;
  const p = parsed.data;
  const { data, error } = await svc.rpc("schedule_mock_publish", {
    p_org: org.id,
    p_draft: p.draftId,
    p_actor: user.id,
    p_when: p.scheduledFor,
    p_expected_updated_at: p.expectedUpdatedAt,
    p_channel: p.channel,
    p_title: p.title,
    p_body: p.body,
    p_metadata: p.metadata,
  });
  if (error || !cancelMockSchema.safeParse(data).success)
    return {
      ok: false,
      message:
        error?.code === "23505"
          ? "This approval already has a mock delivery. Cancel a queued delivery first."
          : "Couldn't schedule this mock delivery. Refresh, review the draft, and check the time.",
    };
  revalidatePath(`/${org.slug}/review`);
  return { ok: true, message: "Mock delivery scheduled. Nothing will be posted externally." };
}

export async function cancelMockDelivery(slug: string, raw: unknown) {
  if (!publishingPreviewConfigured()) return disabled;
  const parsed = cancelMockSchema.safeParse(raw);
  if (!parsed.success) return disabled;
  const session = await requireOrg(slug);
  if (!publishingPreviewAllowed(session)) return disabled;
  const { org, user } = session;
  const svc = createSupabaseServiceClient();
  if (!svc) return disabled;
  const { data, error } = await svc.rpc("cancel_mock_publish", {
    p_org: org.id,
    p_job: parsed.data,
    p_actor: user.id,
  });
  if (error || !data) return { ok: false, message: "This mock delivery is no longer cancellable." };
  revalidatePath(`/${org.slug}/review`);
  return { ok: true, message: "Mock delivery cancelled." };
}
