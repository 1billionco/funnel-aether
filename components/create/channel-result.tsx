"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";

import { chooseVariant } from "@/app/(app)/[org]/_actions/review";
import { ChannelPreview } from "@/components/drafts/channel-preview";
import { AiLabel, BrandMatchChip, FlagsList, MatchReasons } from "@/components/drafts/quality";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Metric } from "@/components/ui/misc";
import { CHANNEL_LABELS, type Channel } from "@/lib/ai/output-types";
import { formatCredits } from "@/lib/format";
import { useGeneration, type GenerationState } from "@/lib/hooks/use-generation";
import type { GenerateBody } from "@/lib/validation/generate";
import { cn } from "@/lib/utils";

export interface ChannelRunner {
  run: (body: Omit<GenerateBody, "org">) => Promise<GenerationState>;
  reset: () => void;
}

/** One channel's generation: its own stream, versions, quality and Review link. */
export function ChannelResult({
  ref,
  slug,
  brandName,
  channel,
  heading,
  reviewCta,
}: {
  ref: React.Ref<ChannelRunner>;
  slug: string;
  brandName: string;
  channel: Channel;
  /** Shown when several channels are generated together. */
  heading: boolean;
  /** The "Open in Review" footer (single channel); null hides it. */
  reviewCta: React.ReactNode | "default" | null;
}) {
  const { state, generate, reset } = useGeneration(slug);
  const [chosen, setChosen] = React.useState(0);

  React.useImperativeHandle(
    ref,
    () => ({
      run: (body) => {
        setChosen(0);
        return generate(body);
      },
      reset,
    }),
    [generate, reset],
  );

  if (state.phase === "idle") return null;
  const shownVariants = state.variants.length ? state.variants : state.text ? [state.text] : [];

  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid={`result-${channel}`}>
      {heading ? <h3 className="font-medium">{CHANNEL_LABELS[channel]}</h3> : null}

      {state.phase === "error" ? (
        <div
          role="alert"
          className="rounded-card border border-danger/30 bg-danger/5 p-4 text-sm text-danger-fg"
        >
          {state.message}
          {state.errorCode === "insufficient_credits" || state.errorCode === "daily_cap" ? (
            <Link href={`/${slug}/billing`} className="ml-1 underline underline-offset-4">
              See plans and credits
            </Link>
          ) : null}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <AiLabel isMock={state.isMock} />
            {state.phase === "background" ? (
              <Badge tone="info">Writing in the background…</Badge>
            ) : null}
            {state.escalating ? <Badge tone="info">Trying a stronger model…</Badge> : null}
            {state.phase === "done" ? (
              <BrandMatchChip
                score={state.brandMatch?.score ?? null}
                reasons={state.brandMatch?.reasons ?? []}
              />
            ) : null}
            {state.phase === "done" && state.millicredits !== undefined ? (
              <Badge tone="outline">
                Used <Metric>{formatCredits(state.millicredits)}</Metric> credits
              </Badge>
            ) : null}
            {state.status === "partial" ? (
              <Badge tone="pending">Stopped early: finish it in Review</Badge>
            ) : null}
          </div>
          {state.phase === "done" ? <FlagsList flags={state.flags} /> : null}
          {state.phase === "done" && state.brandMatch ? (
            <MatchReasons reasons={state.brandMatch.reasons} />
          ) : null}

          <div className={cn("grid gap-4", shownVariants.length > 1 && "xl:grid-cols-2")}>
            {(shownVariants.length ? shownVariants : [""]).map((v, i) => (
              <div
                key={i}
                className={cn(
                  "flex flex-col gap-2 rounded-card p-1",
                  state.phase === "done" &&
                    chosen === i &&
                    shownVariants.length > 1 &&
                    "ring-2 ring-primary",
                )}
              >
                {shownVariants.length > 1 ? (
                  <p className="px-1 text-sm font-medium">Version {i + 1}</p>
                ) : null}
                <ChannelPreview
                  draft={{ channel, body: v || "…", metadata: {} }}
                  brandName={brandName}
                />
                {state.phase === "done" && shownVariants.length > 1 && state.draftId ? (
                  <Button
                    variant={chosen === i ? "subtle" : "outline"}
                    size="sm"
                    className="self-start"
                    onClick={async () => {
                      setChosen(i);
                      await chooseVariant(slug, state.draftId!, i);
                    }}
                  >
                    {chosen === i ? <Check /> : null}{" "}
                    {chosen === i ? "Using this version" : "Use this version"}
                  </Button>
                ) : null}
              </div>
            ))}
          </div>

          {state.phase === "done" && state.draftId && reviewCta ? (
            reviewCta === "default" ? (
              <ReviewCta href={`/${slug}/review?d=${state.draftId}`} />
            ) : (
              reviewCta
            )
          ) : null}
        </>
      )}
    </div>
  );
}

export function ReviewCta({ href, count = 1 }: { href: string; count?: number }) {
  return (
    <div className="flex flex-col gap-2 rounded-card border border-amber/40 bg-amber-tint p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm">
        {count > 1
          ? `Waiting for you: ${count} drafts to review and approve before they're used.`
          : "Waiting for you: review and approve it before it's used."}
      </p>
      <Button asChild>
        <Link href={href}>
          Open in Review <ArrowRight />
        </Link>
      </Button>
    </div>
  );
}
