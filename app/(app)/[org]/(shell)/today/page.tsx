import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Inbox, Sparkles, Users } from "lucide-react";

import { CreditsRing } from "@/components/app/credits-meter";
import { CoreLoopChecklist } from "@/components/today/checklist";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StateBlock } from "@/components/ui/misc";
import { requireOrg } from "@/lib/auth/session";
import { getPrimaryBrand } from "@/lib/brands";
import { coreLoop } from "@/lib/core-loop";
import { limit } from "@/lib/credits/plans";
import { greeting, longDate } from "@/lib/format";
import { getCoreLoopInput } from "@/lib/today-data";
import { npsDue } from "@/lib/analytics/nps";
import { createSupabaseServiceClient, type ServiceSupabase } from "@/lib/db/service";
import { NpsPrompt } from "@/components/today/nps-prompt";
import { recentHotLeads } from "@/lib/leads/queries";
import { relativeTime } from "@/lib/format";
import { BandChip } from "@/components/leads/band-chip";

export const metadata: Metadata = { title: "Today" };

export default async function TodayPage({ params }: PageProps<"/[org]/today">) {
  const { org: slug } = await params;
  const { org, db, user } = await requireOrg(slug);
  void db.rpc("touch_org_activity", { p_org: org.id });

  const brand = await getPrimaryBrand(db, org.id);
  const input = await getCoreLoopInput(db, org.id, brand);
  const loop = coreLoop(input);
  const hot = await recentHotLeads(db, org.id);
  const svc = createSupabaseServiceClient();
  const npsMilestone = svc ? npsDue(user.created_at, await npsResponses(svc, user.id)) : null;
  const firstName = ((user.user_metadata?.full_name as string | undefined) ?? "").split(" ")[0];

  return (
    <div className="flex flex-col gap-8">
      <header>
        <p className="text-sm text-muted">{longDate(org.timezone)}</p>
        <h1 className="mt-1 font-display text-2xl md:text-3xl">
          {greeting(org.timezone)}
          {firstName ? `, ${firstName}` : ""}
        </h1>
      </header>

      {npsMilestone ? <NpsPrompt slug={slug} /> : null}

      {loop.next ? (
        <Card className="border-primary/30">
          <CardHeader>
            <CardDescription>Next best step</CardDescription>
            <CardTitle className="font-display text-xl font-normal">{loop.next.cta}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted">
              {loop.next.id === "approve"
                ? "Nothing goes out until you approve it."
                : loop.next.id === "brand" || loop.next.id === "train"
                  ? "The better we know your brand, the less you'll need to edit."
                  : "It takes about a minute. You'll review it before anything is used."}
            </p>
            <Button asChild>
              <Link href={`/${slug}/${loop.next.href}`}>
                {loop.next.cta} <ArrowRight />
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-6">
          <section aria-labelledby="waiting-title">
            <h2 id="waiting-title" className="mb-3 font-medium">
              Waiting for you
            </h2>
            {input.pendingDrafts > 0 ? (
              <Link
                href={`/${slug}/review`}
                className="flex items-center gap-4 rounded-card border border-amber/40 bg-amber-tint p-4"
              >
                <span className="font-display text-3xl">{input.pendingDrafts}</span>
                <span className="flex-1">
                  {input.pendingDrafts === 1 ? "draft needs" : "drafts need"} your decision
                </span>
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            ) : (
              <StateBlock
                icon={<Inbox />}
                title="Nothing waiting for you"
                action={
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/${slug}/create`}>
                      <Sparkles /> Create a draft
                    </Link>
                  </Button>
                }
              >
                New AI drafts land in Review for your approval.
              </StateBlock>
            )}
          </section>

          <section aria-labelledby="leads-title">
            <h2 id="leads-title" className="mb-3 font-medium">
              New hot leads
            </h2>
            {hot.length ? (
              <ul className="flex flex-col gap-2">
                {hot.map((l) => (
                  <li key={l.id}>
                    <Link
                      href={`/${slug}/leads/${l.id}`}
                      className="flex items-center justify-between gap-3 rounded-card border border-line bg-surface p-4 hover:border-primary/40"
                    >
                      <span>
                        <span className="font-medium">{l.name || l.email || l.phone}</span>
                        <span className="block text-sm text-muted">
                          {relativeTime(l.created_at)}
                        </span>
                      </span>
                      <BandChip band={l.score_band} score={l.score} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <StateBlock
                icon={<Users />}
                title={input.leads ? "No hot leads this week" : "No leads yet"}
                action={
                  input.leads ? null : (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/${slug}/leads/forms/new`}>Create a lead form</Link>
                    </Button>
                  )
                }
              >
                {input.leads
                  ? "New people who are ready to talk show up here."
                  : "Once your lead form is live, people who fill it in show up here with a score."}
              </StateBlock>
            )}
          </section>

          <section
            aria-labelledby="week-title"
            className="rounded-card border border-line bg-surface p-5"
          >
            <h2 id="week-title" className="font-medium">
              This week
            </h2>
            <p className="mt-2 text-muted">{weekSentence(input)}</p>
          </section>
        </div>

        <aside className="flex flex-col gap-6">
          <section aria-label="Credits" className="rounded-card border border-line bg-surface p-5">
            <CreditsRing
              balance={org.credit_balance_milli}
              allowance={limit(org, "monthly_credits_milli")}
            />
          </section>
          {!loop.complete ? (
            <CoreLoopChecklist slug={slug} steps={loop.steps} done={loop.done} total={loop.total} />
          ) : null}
        </aside>
      </div>
    </div>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "You approved 4 drafts, posted 2 and captured 7 leads; 2 are hot." (spec §7.4 #1) */
function weekSentence(i: {
  approvedThisWeek: number;
  postedThisWeek: number;
  leadsThisWeek: number;
  hotThisWeek: number;
}) {
  const parts = [
    i.approvedThisWeek ? `approved ${plural(i.approvedThisWeek, "draft")}` : null,
    i.postedThisWeek ? `posted ${i.postedThisWeek}` : null,
    i.leadsThisWeek ? `captured ${plural(i.leadsThisWeek, "lead")}` : null,
  ].filter(Boolean) as string[];
  if (!parts.length)
    return "Nothing yet this week. Your approved drafts and new leads will show here.";
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  const hot =
    i.leadsThisWeek && i.hotThisWeek
      ? `; ${i.hotThisWeek} ${i.hotThisWeek === 1 ? "is" : "are"} hot`
      : "";
  return `This week you ${list}${hot}.`;
}

/** When this user last answered or dismissed the NPS prompt. */
async function npsResponses(db: ServiceSupabase, userId: string) {
  const [{ data: answers }, { data: dismissals }] = await Promise.all([
    db.from("feedback").select("created_at").eq("user_id", userId).eq("kind", "nps"),
    db.from("events").select("at").eq("user_id", userId).eq("name", "nps_dismissed"),
  ]);
  return [...(answers ?? []).map((a) => a.created_at), ...(dismissals ?? []).map((d) => d.at)];
}
