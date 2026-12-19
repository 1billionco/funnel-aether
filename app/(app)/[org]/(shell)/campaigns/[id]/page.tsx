import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Mail, Users } from "lucide-react";

import { PageHeader } from "@/components/app/coming-soon";
import {
  AddStepForm,
  CampaignActions,
  CampaignDetailsForm,
  StepControls,
} from "@/components/campaigns/campaign-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Metric } from "@/components/ui/misc";
import { canEdit, requireOrg } from "@/lib/auth/session";
import { CAMPAIGN_STATUS } from "@/lib/campaigns/labels";
import { audienceCounts, campaignStats, loadCampaign } from "@/lib/campaigns/queries";
import { activationBlockers, describeAudience, readAudience } from "@/lib/campaigns/rules";
import { limit } from "@/lib/credits/plans";
import { deliveryMode, deliveryUnavailable } from "@/lib/email/readiness";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { listForms } from "@/lib/leads/queries";

export const metadata: Metadata = { title: "Campaign" };

export default async function CampaignPage({ params }: PageProps<"/[org]/campaigns/[id]">) {
  const { org: slug, id } = await params;
  const { org, db, role } = await requireOrg(slug);
  const loaded = await loadCampaign(db, org.id, id);
  if (!loaded) notFound();
  const { campaign, steps } = loaded;
  const audience = readAudience(campaign.audience_filter);
  const [counts, stats, forms, { data: drafts }, { count: otherActive }, { data: settings }] =
    await Promise.all([
      audienceCounts(db, org.id, audience),
      campaignStats(db, org.id, [campaign.id]),
      listForms(db, org.id),
      db
        .from("drafts")
        .select("id, title, status, created_at")
        .eq("org_id", org.id)
        .in("type", ["email", "campaign_step"])
        .in("status", ["approved", "pending", "partial"])
        .order("created_at", { ascending: false })
        .limit(50),
      db
        .from("campaigns")
        .select("id", { count: "exact", head: true })
        .eq("org_id", org.id)
        .eq("status", "active")
        .neq("id", campaign.id),
      createSupabaseServiceClient()
        ?.from("app_settings")
        .select("email_sending_paused")
        .maybeSingle() ?? { data: null },
    ]);
  const editable = canEdit(role) && (campaign.status === "draft" || campaign.status === "paused");
  const st = CAMPAIGN_STATUS[campaign.status];
  const s = stats.get(campaign.id)!;
  const used = new Set(steps.map((x) => x.draft.id));
  const blockers = activationBlockers({
    org,
    steps: steps.map((x) => ({
      draftStatus: x.draft.status,
      draftType: x.draft.type,
      hasSubject: !!(x.draft.metadata?.subject || x.draft.title),
    })),
    eligibleCount: counts.emailable,
    otherActiveCampaigns: otherActive ?? 0,
    globalSendingPaused: !!settings?.email_sending_paused,
  });
  const mode = deliveryMode();
  if (mode === "off") blockers.push(deliveryUnavailable);
  if (!settings) blockers.push("Sending status is unavailable. Refresh and try again.");
  const stepLimit = limit(org, "steps_per_sequence");

  return (
    <>
      <Link
        href={`/${slug}/campaigns`}
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden /> Campaigns
      </Link>
      <PageHeader
        title={campaign.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={st.tone}>{st.label}</Badge> {campaign.goal}
          </span>
        }
      />
      {mode === "test" && (
        <p role="status" className="mb-4 text-sm">
          Test mode. No real emails will be sent.
        </p>
      )}
      {mode === "off" && campaign.status === "active" && (
        <p role="status" className="mb-4 text-sm">
          Email delivery is unavailable. Scheduled emails are on hold.
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Emails</CardTitle>
              <CardDescription>
                Each email is a draft you approve in Review. Approved emails can&apos;t change, so
                what you approved is exactly what&apos;s sent.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {steps.length === 0 ? <p className="text-sm text-muted">No emails yet.</p> : null}
              <ol className="flex flex-col gap-3">
                {steps.map((step) => (
                  <li key={step.id} className="rounded-card border border-line p-4">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex items-start gap-3">
                        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-tint font-mono text-sm text-primary-fg">
                          {step.position}
                        </span>
                        <div>
                          <p className="font-medium">
                            {String(
                              step.draft.metadata?.subject ?? step.draft.title ?? "Untitled email",
                            )}
                          </p>
                          <p className="line-clamp-2 text-sm text-muted">{step.draft.body}</p>
                        </div>
                      </div>
                      {step.draft.status === "approved" ? (
                        <Badge tone="approve">Approved</Badge>
                      ) : (
                        <Link href={`/${slug}/review?d=${step.draft.id}`}>
                          <Badge tone="pending">Needs your approval</Badge>
                        </Link>
                      )}
                    </div>
                    <div className="mt-3 pl-11">
                      <StepControls
                        slug={slug}
                        campaignId={campaign.id}
                        stepId={step.id}
                        position={step.position}
                        delayHours={step.delay_hours}
                        editable={editable}
                      />
                    </div>
                  </li>
                ))}
              </ol>
              {editable && steps.length < stepLimit ? (
                <AddStepForm
                  slug={slug}
                  campaignId={campaign.id}
                  isFirst={steps.length === 0}
                  drafts={(drafts ?? [])
                    .filter((d) => !used.has(d.id))
                    .map((d) => ({
                      id: d.id,
                      title: d.title ?? "Untitled email",
                      status: d.status,
                    }))}
                />
              ) : null}
              {editable && steps.length >= stepLimit ? (
                <p className="text-sm text-muted">
                  Your plan allows {stepLimit} emails per campaign.
                </p>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Details and audience</CardTitle>
              {!editable && campaign.status === "active" ? (
                <CardDescription>Pause the campaign to change these.</CardDescription>
              ) : null}
            </CardHeader>
            <CardContent>
              <CampaignDetailsForm
                slug={slug}
                campaignId={campaign.id}
                disabled={!editable}
                forms={forms.map((f) => ({ id: f.id, title: f.title }))}
                initial={{
                  name: campaign.name,
                  goal: campaign.goal ?? "",
                  aiFooter: campaign.ai_footer,
                  audience,
                }}
              />
            </CardContent>
          </Card>
        </div>

        <aside className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="size-4" aria-hidden /> Audience
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm">
              <p>{describeAudience(audience)}.</p>
              <p>
                <Metric>{counts.matching}</Metric> match; <Metric>{counts.emailable}</Metric> agreed
                to marketing emails. Only they will get these emails.
              </p>
            </CardContent>
          </Card>
          {campaign.status !== "draft" ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Mail className="size-4" aria-hidden /> Results
                </CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-muted">People</dt>
                    <dd className="text-lg">
                      <Metric>{s.enrolled}</Metric>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Emails sent</dt>
                    <dd className="text-lg">
                      <Metric>{s.sent}</Metric>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Clicked a link</dt>
                    <dd className="text-lg">
                      <Metric>{s.clicked}</Metric>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Bounced</dt>
                    <dd className="text-lg">
                      <Metric>{s.bounced}</Metric>
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>
          ) : null}
          {canEdit(role) ? (
            <Card>
              <CardContent className="pt-5">
                <CampaignActions
                  slug={slug}
                  campaignId={campaign.id}
                  status={campaign.status}
                  blockers={blockers}
                />
              </CardContent>
            </Card>
          ) : null}
        </aside>
      </div>
    </>
  );
}
