import type { Metadata } from "next";
import Link from "next/link";
import { Megaphone, Plus } from "lucide-react";

import { PageHeader } from "@/components/app/coming-soon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Metric, StateBlock } from "@/components/ui/misc";
import { canEdit, requireOrg } from "@/lib/auth/session";
import { campaignStats } from "@/lib/campaigns/queries";
import { CAMPAIGN_STATUS } from "@/lib/campaigns/labels";
import { describeAudience, readAudience } from "@/lib/campaigns/rules";

export const metadata: Metadata = { title: "Campaigns" };

export default async function CampaignsPage({ params }: PageProps<"/[org]/campaigns">) {
  const { org: slug } = await params;
  const { org, db, role } = await requireOrg(slug);
  const { data } = await db
    .from("campaigns")
    .select("id, name, status, audience_filter, activated_at")
    .eq("org_id", org.id)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  const campaigns = data ?? [];
  const stats = await campaignStats(
    db,
    org.id,
    campaigns.map((c) => c.id),
  );
  const editable = canEdit(role);

  return (
    <>
      <PageHeader
        title="Campaigns"
        description="Email sequences you approve step by step. They only go to people who agreed to hear from you."
        actions={
          editable && campaigns.length ? (
            <Button asChild>
              <Link href={`/${slug}/campaigns/new`}>
                <Plus /> New campaign
              </Link>
            </Button>
          ) : null
        }
      />
      {org.email_paused_at ? (
        <div role="alert" className="mb-6 rounded-card border border-amber/40 bg-amber-tint p-4">
          <p className="font-medium">Email sending is paused for your business</p>
          <p className="mt-1 text-sm">
            {org.email_paused_reason} We&apos;ll review it with you; reply to any of our emails or
            use the feedback button.
          </p>
        </div>
      ) : null}
      {campaigns.length === 0 ? (
        <StateBlock
          icon={<Megaphone />}
          title="No campaigns yet"
          action={
            editable ? (
              <Button asChild>
                <Link href={`/${slug}/campaigns/new`}>
                  <Plus /> Start your first campaign
                </Link>
              </Button>
            ) : null
          }
        >
          For example: a welcome email to everyone who fills in your form, then a follow-up three
          days later. You approve every email before anything is sent.
        </StateBlock>
      ) : (
        <ul className="flex flex-col gap-3">
          {campaigns.map((c) => {
            const s = stats.get(c.id)!;
            const st = CAMPAIGN_STATUS[c.status];
            return (
              <li key={c.id}>
                <Link
                  href={`/${slug}/campaigns/${c.id}`}
                  className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 hover:border-primary/40 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{c.name}</span>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </div>
                    <p className="mt-1 text-sm text-muted">
                      {describeAudience(readAudience(c.audience_filter))}
                    </p>
                  </div>
                  <dl className="flex gap-6 text-sm">
                    <div>
                      <dt className="text-muted">People</dt>
                      <dd>
                        <Metric>{s.enrolled}</Metric>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">Sent</dt>
                      <dd>
                        <Metric>{s.sent}</Metric>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">Clicked</dt>
                      <dd>
                        <Metric>{s.clicked}</Metric>
                      </dd>
                    </div>
                  </dl>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
