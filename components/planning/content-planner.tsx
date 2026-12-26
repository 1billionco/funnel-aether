"use client";

import * as React from "react";

import { CHANNEL_LABELS } from "@/lib/ai/output-types";
import { CreateStudio, type CreateStudioProps } from "@/components/create/create-studio";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  formatAvailability,
  GOAL_LABELS,
  makeContentPlan,
  PLAN_CHANNELS,
  PLAN_GOALS,
  planInputSchema,
  toneDescription,
  type PlanChannel,
  type PlanDay,
  type PlanGoal,
  type PlannedPost,
  type PlannerContext,
} from "@/lib/planning/plan";

type Props = {
  context: PlannerContext;
  brandId: string;
  studio: Omit<CreateStudioProps, "initialPlanBrief" | "initialTemplateId" | "onDone">;
};

function dateLabel(date: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "short",
  }).format(new Date(`${date}T00:00:00Z`));
}

export function ContentPlanner({ context, brandId, studio }: Props) {
  const [goal, setGoal] = React.useState<PlanGoal>("enquiries");
  const [objective, setObjective] = React.useState(
    "Encourage suitable enquiries about our services",
  );
  const [audience, setAudience] = React.useState(context.defaults.audience);
  const [offer, setOffer] = React.useState(context.defaults.offer);
  const [pillars, setPillars] = React.useState("Helpful tips\nCommon questions\nHow we help");
  const [channels, setChannels] = React.useState<PlanChannel[]>(["linkedin"]);
  const [cadence, setCadence] = React.useState("3");
  const [start, setStart] = React.useState(context.earliestStart);
  const [plan, setPlan] = React.useState<PlanDay[] | null>(null);
  const [prepared, setPrepared] = React.useState<{ date: string; post: PlannedPost } | null>(null);
  const [error, setError] = React.useState("");
  const [changed, setChanged] = React.useState(false);
  const preparedHeading = React.useRef<HTMLHeadingElement>(null);
  const resultHeading = React.useRef<HTMLHeadingElement>(null);

  function dirty() {
    if (plan) {
      setChanged(true);
      setPrepared(null);
    }
    setError("");
  }

  function makePlan(e: React.FormEvent) {
    e.preventDefault();
    const proposal = {
      goal,
      objective,
      audience,
      offer,
      pillars: pillars
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
      channels,
      cadence: Number(cadence),
      start,
    };
    const result = planInputSchema.safeParse(proposal);
    if (!result.success) {
      setError(result.error.issues[0]?.message ?? "Check your planning brief.");
      return;
    }
    try {
      setPlan(makeContentPlan(result.data, context));
      setPrepared(null);
      setChanged(false);
      setError("");
    } catch {
      setError("Check your starting date is within the suggested range and complete the brief.");
    }
  }

  React.useEffect(() => {
    if (plan) resultHeading.current?.focus();
  }, [plan]);
  React.useEffect(() => {
    if (prepared) preparedHeading.current?.focus();
  }, [prepared]);

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <section
        className="rounded-card border border-line bg-surface p-4 text-sm break-words"
        aria-label="Planning basis"
      >
        <h2 className="mb-2 font-medium">Strategy simulation (not live posting)</h2>
        <p className="text-muted">
          This is a deterministic planning assistant, not a live AI model. No credits or paid
          provider calls are used to create the plan. Your plan stays on this page and is lost on
          refresh.
        </p>
        <p className="mt-3">
          Brand: <strong>{context.brandName}</strong>
          {context.industry ? ` · ${context.industry}` : null}
        </p>
        <p className="text-muted">Brand tone: {toneDescription(context.tone)}.</p>
        <p className="mt-3 font-medium">
          {context.isDemo ? "Fictional demo signals" : "Recorded organisation activity"} (last seven
          days)
        </p>
        <p className="text-muted">
          {context.signals.kind === "recorded"
            ? `${context.signals.posted} posts recorded as published · ${context.signals.approved} drafts approved · ${context.signals.leads} new leads.`
            : "Recent counts are unavailable. The plan will use a conservative starting mix."}
        </p>
        <p className="mt-1 text-xs text-muted">
          These are aggregate in-app records, not social-platform reach, clicks or attribution. They
          do not establish the best platform, time or format. Suggestions are hypotheses to test.
        </p>
      </section>

      <form
        onSubmit={makePlan}
        aria-label="Weekly planning brief"
        className="flex min-w-0 flex-col gap-4 rounded-card border border-line bg-surface p-4"
      >
        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="plan-goal">Main marketing goal</Label>
            <Select
              id="plan-goal"
              value={goal}
              options={PLAN_GOALS.map((g) => ({ value: g, label: GOAL_LABELS[g] }))}
              onValueChange={(g) => {
                setGoal(g as PlanGoal);
                dirty();
              }}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="plan-objective">Specific objective</Label>
            <Input
              id="plan-objective"
              required
              maxLength={180}
              value={objective}
              onChange={(e) => {
                setObjective(e.target.value);
                dirty();
              }}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="plan-audience">Who are you reaching?</Label>
            <Textarea
              id="plan-audience"
              required
              maxLength={300}
              value={audience}
              onChange={(e) => {
                setAudience(e.target.value);
                dirty();
              }}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="plan-offer">What do you offer?</Label>
            <Textarea
              id="plan-offer"
              required
              maxLength={300}
              value={offer}
              onChange={(e) => {
                setOffer(e.target.value);
                dirty();
              }}
            />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="plan-pillars">Content pillars (one per line, up to five)</Label>
          <Textarea
            id="plan-pillars"
            required
            maxLength={404}
            value={pillars}
            onChange={(e) => {
              setPillars(e.target.value);
              dirty();
            }}
          />
          <p className="text-xs text-muted">
            Recurring subjects to explain, educate, build trust or encourage an enquiry.
          </p>
        </div>
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-medium">Platforms</legend>
          <div className="flex flex-wrap gap-2">
            {PLAN_CHANNELS.map((ch) => (
              <label
                key={ch}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-input border border-line px-3 text-sm"
              >
                <input
                  type="checkbox"
                  checked={channels.includes(ch)}
                  onChange={() => {
                    setChannels((prev) =>
                      prev.includes(ch) ? prev.filter((p) => p !== ch) : [...prev, ch],
                    );
                    dirty();
                  }}
                />
                {CHANNEL_LABELS[ch]}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="plan-cadence">Posts across all platforms this week</Label>
            <Select
              id="plan-cadence"
              value={cadence}
              options={Array.from({ length: 7 }, (_, i) => ({
                value: String(i + 1),
                label: String(i + 1),
              }))}
              onValueChange={(v) => {
                setCadence(v);
                dirty();
              }}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="plan-start">First day ({context.timezone})</Label>
            <Input
              id="plan-start"
              type="date"
              required
              min={context.earliestStart}
              max={context.latestStart}
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                dirty();
              }}
            />
          </div>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-danger-fg">
            {error}
          </p>
        ) : null}
        <div>
          <Button type="submit">Build seven-day plan</Button>
        </div>
      </form>

      {plan ? (
        <section aria-labelledby="plan-result" className="min-w-0">
          <h2
            ref={resultHeading}
            tabIndex={-1}
            id="plan-result"
            className="mb-2 font-display text-xl"
          >
            Suggested week
          </h2>
          <p className="mb-3 text-sm text-muted">
            Times are suggestions in {context.timezone}, not appointments. Check the date and
            convert your time to UTC when scheduling in Review. Nothing is queued.
          </p>
          {changed ? (
            <p role="status" className="mb-3 text-sm text-muted">
              Your brief changed. Rebuild the plan before preparing another draft.
            </p>
          ) : null}
          <ol className="grid min-w-0 gap-3 md:grid-cols-2">
            {plan.map((day) => (
              <li
                key={day.date}
                className="min-w-0 rounded-card border border-line bg-surface p-4 text-sm break-words"
                data-testid="plan-day"
              >
                <h3 className="mb-2 font-medium">
                  {dateLabel(day.date)}{" "}
                  <span className="text-xs font-normal text-muted">{day.date}</span>
                </h3>
                {day.post ? (
                  <>
                    <p className="font-medium">
                      {CHANNEL_LABELS[day.post.channel]} · {day.post.localTime} · {day.post.format}
                    </p>
                    <p className="mt-2 font-medium">{day.post.topic}</p>
                    <p className="text-muted">Intent: {day.post.intent}</p>
                    <p className="mt-2">
                      <strong>Why:</strong> {day.post.rationale}
                    </p>
                    <p className="mt-2">
                      <strong>Action:</strong> {day.post.callToAction}
                    </p>
                    <p className="mt-2">
                      <strong>Asset:</strong> {day.post.assetDirection}
                    </p>
                    <p className="mt-2 text-xs text-muted">
                      {formatAvailability(day.post.channel, day.post.format)}
                    </p>
                    <Button
                      className="mt-3"
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={changed}
                      onClick={() => {
                        if (day.post) setPrepared({ date: day.date, post: day.post });
                      }}
                    >
                      Prepare draft
                    </Button>
                  </>
                ) : (
                  <p className="text-muted">
                    No planned post. Use this day to review results or prepare assets.
                  </p>
                )}
              </li>
            ))}
          </ol>
        </section>
      ) : (
        <p className="rounded-card border border-dashed border-line p-5 text-center text-sm text-muted">
          Your suggested week will appear here. Build the plan to get started.
        </p>
      )}

      {prepared ? (
        <section
          className="min-w-0 border-t border-line pt-5"
          aria-labelledby="prepared-draft-title"
        >
          <h2
            ref={preparedHeading}
            tabIndex={-1}
            id="prepared-draft-title"
            className="mb-2 font-display text-xl"
          >
            Prepare selected draft
          </h2>
          <p className="mb-3 text-sm text-muted">
            The existing Content Studio is prefilled for your chosen{" "}
            {CHANNEL_LABELS[prepared.post.channel]} post. Edit it if needed. Only selecting Generate
            creates a draft, and the existing Review approval gate still applies. The planner does
            not create, attach or publish the suggested asset.
          </p>
          <CreateStudio
            key={prepared.date + ":" + prepared.post.channel}
            {...studio}
            initialPlanBrief={{ brandId, channel: prepared.post.channel, ...prepared.post.brief }}
          />
        </section>
      ) : null}
    </div>
  );
}
