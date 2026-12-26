"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Sparkles, Wallet } from "lucide-react";

import { ChannelResult, ReviewCta, type ChannelRunner } from "@/components/create/channel-result";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Metric } from "@/components/ui/misc";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  ALL_CHANNELS,
  CHANNEL_LABELS,
  OUTPUT_TYPES,
  MAX_CHANNELS,
  typeFor,
  type Channel,
  type ContentKind as Kind,
  type OutputType,
} from "@/lib/ai/output-types";
import { formatCredits } from "@/lib/format";
import type { Template } from "@/lib/templates";
import { cn } from "@/lib/utils";

export interface CreateStudioProps {
  slug: string;
  brandName: string;
  defaults: { offer: string; audience: string };
  templates: Template[];
  /** Typical milli-credits per type, indexed by versions − 1. */
  estimates: Record<OutputType, number[]>;
  balance: number;
  /** Drafts the plan allows for the rest of today; null when there's no daily limit. */
  dailyLeft: number | null;
  canGenerate: boolean;
  /** Onboarding: one preset template, compact layout, custom finish. */
  compact?: boolean;
  initialTemplateId?: string;
  /** Explicit handoff from a reviewed internal planning suggestion; never starts generation. */
  initialPlanBrief?: {
    brandId: string;
    channel: Channel;
    goal: string;
    offer: string;
    audience: string;
    details: string;
  };
  onDone?: React.ReactNode;
}

const KIND_OPTIONS: { value: Kind; label: string }[] = [
  { value: "short", label: "Posts and messages" },
  { value: "landing_copy", label: OUTPUT_TYPES.landing_copy.label },
  { value: "seo_brief", label: OUTPUT_TYPES.seo_brief.label },
];

/** Channels you can pick together for posts and messages. */
const SHORT_CHANNELS = ALL_CHANNELS.filter((c) => c !== "web");
const kindOf = (t: OutputType): Kind => (t === "landing_copy" || t === "seo_brief" ? t : "short");

export function CreateStudio(props: CreateStudioProps) {
  const initial = props.templates.find((t) => t.id === props.initialTemplateId);
  const plan = props.initialPlanBrief;
  const [kind, setKind] = React.useState<Kind>(
    plan ? "short" : initial ? kindOf(initial.type) : "short",
  );
  const [channels, setChannels] = React.useState<Channel[]>(
    plan ? [plan.channel] : initial ? (initial.channels ?? [initial.channel]) : ["instagram"],
  );
  const [goal, setGoal] = React.useState(plan?.goal ?? initial?.goal ?? "");
  const [details, setDetails] = React.useState(plan?.details ?? initial?.details ?? "");
  const [offer, setOffer] = React.useState(plan?.offer ?? props.defaults.offer);
  const [audience, setAudience] = React.useState(plan?.audience ?? props.defaults.audience);
  const [variants, setVariants] = React.useState(
    plan
      ? 1
      : initial
        ? defaultVariants(kindOf(initial.type), initial.channels ?? [initial.channel])
        : 2,
  );
  const [running, setRunning] = React.useState(false);
  const [finished, setFinished] = React.useState<{ drafts: number; channels: number } | null>(null);
  const [started, setStarted] = React.useState(false);
  const runners = React.useRef(new Map<Channel, ChannelRunner>());
  const router = useRouter();

  const targets: Channel[] = kind === "short" ? channels : ["web"];
  const jobs = targets.map((c) => {
    const spec = OUTPUT_TYPES[typeFor(kind, c)];
    const v = Math.min(variants, spec.maxVariants);
    return { channel: c, type: spec.type, variants: v };
  });
  const maxVariants = Math.max(...jobs.map((j) => OUTPUT_TYPES[j.type].maxVariants), 1);
  const estimate = jobs.reduce(
    (sum, j) => sum + (props.estimates[j.type][j.variants - 1] ?? props.estimates[j.type][0]!),
    0,
  );
  const notEnough = props.balance < estimate;
  const maxChannels = Math.max(1, Math.min(MAX_CHANNELS, props.dailyLeft ?? MAX_CHANNELS));
  const overDaily = props.dailyLeft !== null && jobs.length > props.dailyLeft;

  function applyTemplate(t: Template) {
    const k = kindOf(t.type);
    const cs = t.channels ?? [t.channel];
    setKind(k);
    setChannels(k === "short" ? cs : ["instagram"]);
    setGoal(t.goal);
    setDetails(t.details ?? "");
    setVariants(defaultVariants(k, cs));
    resetAll();
  }

  function changeKind(k: Kind) {
    setKind(k);
    setVariants(defaultVariants(k, channels));
  }

  function toggleChannel(c: Channel) {
    const next = channels.includes(c) ? channels.filter((x) => x !== c) : [...channels, c];
    if (!next.length || next.length > maxChannels) return;
    // Several channels: start at one version each so credits don't multiply unexpectedly.
    if (next.length > 1 && channels.length === 1) setVariants(1);
    if (next.length === 1) setVariants(defaultVariants(kind, next));
    setChannels(next);
  }

  function resetAll() {
    for (const r of runners.current.values()) r.reset();
    setStarted(false);
    setFinished(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setStarted(true);
    setFinished(null);
    setRunning(true);
    const brief = {
      goal,
      offer: offer || undefined,
      audience: audience || undefined,
      details: details || undefined,
    };
    // One request per channel, all at once: each reserves its own credits, is
    // routed and logged on its own, and lands in Review as its own draft.
    const results = await Promise.all(
      jobs.map(
        (j) =>
          runners.current.get(j.channel)?.run({
            ...(plan ? { brandId: plan.brandId, fromContentPlan: true as const } : {}),
            type: j.type,
            channel: j.channel,
            variants: j.variants,
            brief,
          }) ?? null,
      ),
    );
    setRunning(false);
    setFinished({
      drafts: results.filter((r) => r && r.phase !== "error" && r.draftId).length,
      channels: jobs.length,
    });
    // Shell chrome (Review badge, credits meter) lives in a persistent layout: refresh it.
    router.refresh();
  }

  const multi = jobs.length > 1;

  return (
    <div className={cn("grid gap-6", !props.compact && "lg:grid-cols-[minmax(0,26rem)_1fr]")}>
      <div className="flex flex-col gap-6">
        {!props.compact && !plan ? (
          <section aria-labelledby="templates-title">
            <h2 id="templates-title" className="mb-3 text-sm font-medium text-muted">
              Start from a template
            </h2>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              {props.templates.slice(0, 6).map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => applyTemplate(t)}
                    className="flex h-full min-h-11 w-full flex-col items-start rounded-card border border-line bg-surface p-3 text-left text-sm transition-colors hover:border-primary/40"
                  >
                    <span className="font-medium">{t.title}</span>
                    <span className="text-xs text-muted">{t.description}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <form onSubmit={submit} className="flex flex-col gap-4" aria-label="Brief">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="out-type">What are you making?</Label>
            <Select
              id="out-type"
              value={kind}
              onValueChange={(v) => changeKind(v as Kind)}
              disabled={running || !!plan}
              options={KIND_OPTIONS}
            />
          </div>
          {kind === "short" ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1.5 text-sm font-medium text-ink">Where will it go?</legend>
              <p className="-mt-1 text-xs text-muted" id="channels-hint">
                Pick up to {maxChannels}. You get a draft for each, written for that place.
                {props.dailyLeft !== null
                  ? ` Your plan has ${props.dailyLeft} ${props.dailyLeft === 1 ? "draft" : "drafts"} left today.`
                  : ""}
              </p>
              <div className="flex flex-wrap gap-2" aria-describedby="channels-hint">
                {SHORT_CHANNELS.map((c) => {
                  const on = channels.includes(c);
                  const blocked = !on && channels.length >= maxChannels;
                  return (
                    <label
                      key={c}
                      className={cn(
                        "inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary",
                        on
                          ? "border-primary bg-primary-tint text-primary-fg"
                          : "border-line bg-surface text-ink hover:border-primary/40",
                        blocked && "cursor-not-allowed opacity-50",
                      )}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={on}
                        disabled={blocked || running || !!plan}
                        onChange={() => toggleChannel(c)}
                      />
                      {on ? <Check className="size-4" aria-hidden /> : null}
                      {CHANNEL_LABELS[c]}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="brief-goal">What should it achieve?</Label>
            <Textarea
              id="brief-goal"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              className="min-h-20"
              placeholder="e.g. Get people to book a free call this month"
              required
            />
          </div>
          <details
            className="rounded-card border border-line bg-surface p-3 [&_summary]:cursor-pointer"
            open={!props.compact}
          >
            <summary className="text-sm font-medium">Offer, audience and details</summary>
            <div className="mt-3 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="brief-offer">Offer or product</Label>
                <Input id="brief-offer" value={offer} onChange={(e) => setOffer(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="brief-audience">Who is it for?</Label>
                <Input
                  id="brief-audience"
                  value={audience}
                  onChange={(e) => setAudience(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="brief-details">Anything else? (prices, dates, links)</Label>
                <Textarea
                  id="brief-details"
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  className="min-h-16"
                />
              </div>
              {maxVariants > 1 ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="brief-variants">
                    {multi ? "Versions of each to compare" : "Versions to compare"}
                  </Label>
                  <Select
                    id="brief-variants"
                    value={String(variants)}
                    onValueChange={(v) => setVariants(Number(v))}
                    options={Array.from({ length: maxVariants }, (_, i) => ({
                      value: String(i + 1),
                      label: String(i + 1),
                    }))}
                  />
                </div>
              ) : null}
            </div>
          </details>

          <div className="flex flex-col gap-3 rounded-card border border-line bg-surface p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-center gap-2 text-sm text-muted">
              <Wallet className="size-4" aria-hidden />
              About{" "}
              <Metric className="text-ink" data-testid="credit-estimate">
                {formatCredits(estimate)}
              </Metric>{" "}
              credits{multi ? ` for ${jobs.length} drafts` : ""} · You have{" "}
              <Metric className="text-ink">{formatCredits(props.balance)}</Metric>
            </p>
            <Button
              type="submit"
              disabled={!props.canGenerate || !goal.trim() || notEnough || overDaily}
              loading={running}
            >
              {running ? null : <Sparkles />} {running ? "Writing…" : "Generate"}
            </Button>
          </div>
          {notEnough ? (
            <p role="alert" className="text-sm text-danger-fg">
              You don&apos;t have enough credits for this.{" "}
              <Link href={`/${props.slug}/billing`} className="underline underline-offset-4">
                Top up or upgrade
              </Link>
              .
            </p>
          ) : null}
          {overDaily ? (
            <p role="alert" className="text-sm text-danger-fg">
              {props.dailyLeft
                ? `That's ${jobs.length} drafts and your plan has ${props.dailyLeft} left today. Pick fewer places, or `
                : "You've used today's free drafts. Come back tomorrow, or "}
              <Link href={`/${props.slug}/billing`} className="underline underline-offset-4">
                see plans
              </Link>
              .
            </p>
          ) : null}
          {!props.canGenerate ? (
            <p className="text-sm text-muted">Reviewers can approve drafts but not create them.</p>
          ) : null}
        </form>
      </div>

      <section
        aria-labelledby="output-title"
        aria-live="polite"
        className="flex min-w-0 flex-col gap-4"
      >
        <h2 id="output-title" className="sr-only">
          Output
        </h2>
        {!started ? (
          <div className="rounded-card border border-dashed border-line p-8 text-center text-muted">
            <Sparkles className="mx-auto mb-2 size-5 text-primary-fg" aria-hidden />
            {multi
              ? "Your drafts appear here, one for each place. Nothing is published: every draft goes to Review for your approval."
              : "Your draft appears here. Nothing is published: every draft goes to Review for your approval."}
          </div>
        ) : null}

        {targets.map((c) => (
          <ChannelResult
            key={c}
            ref={(r) => {
              if (r) runners.current.set(c, r);
              else runners.current.delete(c);
            }}
            slug={props.slug}
            brandName={props.brandName}
            channel={c}
            heading={multi}
            reviewCta={multi ? null : (props.onDone ?? "default")}
          />
        ))}

        {multi && finished && finished.drafts > 0
          ? (props.onDone ?? <ReviewCta href={`/${props.slug}/review`} count={finished.drafts} />)
          : null}
      </section>
    </div>
  );
}

function defaultVariants(kind: Kind, channels: Channel[]) {
  if (kind !== "short") return OUTPUT_TYPES[kind].defaultVariants;
  return channels.length > 1 ? 1 : OUTPUT_TYPES[typeFor(kind, channels[0]!)].defaultVariants;
}
