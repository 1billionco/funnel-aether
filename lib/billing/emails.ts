import type { ServiceSupabase } from "../db/service";
import { getEmailProvider, fromAddress } from "../email/provider";
import { escapeHtml } from "../email/render";
import { parseEnv, type Env } from "../env";

type Kind = "payment_failed" | "plan_ended" | "beta_ended";

/**
 * Billing emails to the organisation's owners (dunning, spec §12 M7). These are
 * service messages about an account they pay for, not marketing, so no
 * consent is needed; they never go to the business's leads. Never throws: a
 * failed email must not fail the webhook (the provider would retry it).
 */
export async function sendBillingEmail(
  db: ServiceSupabase,
  org: { id: string; name: string },
  kind: Kind,
  idempotencyKey: string,
  ctx: { invoiceUrl?: string | null; nextAttempt?: Date | null },
  env: Env = parseEnv(),
) {
  try {
    const { data: owners } = await db
      .from("memberships")
      .select("user_id")
      .eq("org_id", org.id)
      .eq("role", "owner");
    const { data: slugRow } = await db
      .from("organizations")
      .select("slug")
      .eq("id", org.id)
      .single();
    const origin = (env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
    const billingUrl = `${origin}/${slugRow?.slug ?? ""}/billing`;
    const provider = getEmailProvider(env);
    for (const o of owners ?? []) {
      const { data } = await db.auth.admin.getUserById(o.user_id);
      const to = data.user?.email;
      if (!to) continue;
      const msg = compose(kind, org.name, billingUrl, ctx);
      await provider.send({
        from: fromAddress("Funnel Aether", env),
        to,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        tags: [{ name: "kind", value: kind }],
        idempotencyKey: `${idempotencyKey}-${o.user_id}`.slice(0, 250),
      });
    }
  } catch (e) {
    console.error("[billing] email failed", kind, e instanceof Error ? e.message : e);
  }
}

export function compose(
  kind: Kind,
  orgName: string,
  billingUrl: string,
  ctx: { invoiceUrl?: string | null; nextAttempt?: Date | null },
) {
  const when = ctx.nextAttempt
    ? ctx.nextAttempt.toLocaleDateString("en-GB", { day: "numeric", month: "long" })
    : null;
  const lines =
    kind === "payment_failed"
      ? {
          subject: `Your Funnel Aether payment didn't go through`,
          body: [
            `We couldn't take the payment for ${orgName}'s Funnel Aether plan.`,
            when
              ? `We'll try again on ${when}. Your plan and credits keep working in the meantime.`
              : `Your plan and credits keep working while we try again.`,
            `To fix it, update your card in Plan & credits: ${ctx.invoiceUrl ?? billingUrl}`,
            `If nothing changes, your plan ends after the final retry and you move to the Free plan. You won't lose your leads, drafts or brand.`,
          ],
        }
      : kind === "beta_ended"
        ? {
            subject: `Your free beta access for ${orgName} has ended`,
            body: [
              `Thank you for testing Funnel Aether. Your free beta access for ${orgName} has ended, so you're on the Free plan now.`,
              `Your leads, drafts and brand are all still there. Free plan limits apply from today.`,
              `If you'd like to keep the features you've been using, you can choose a plan here: ${billingUrl}`,
            ],
          }
        : {
            subject: `${orgName} is now on the Free plan`,
            body: [
              `Your paid Funnel Aether plan for ${orgName} has ended, so you're on the Free plan now.`,
              `Your leads, drafts and brand are all still there. Free plan limits apply from today.`,
              `You can choose a plan again any time: ${billingUrl}`,
            ],
          };
  const text = [...lines.body, "", "Funnel Aether"].join("\n\n");
  const html = `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.55;color:#15171F">${lines.body
    .map((p) => `<p>${escapeHtml(p)}</p>`)
    .join("")}<p>Funnel Aether</p></div>`;
  return { subject: lines.subject, text, html };
}
