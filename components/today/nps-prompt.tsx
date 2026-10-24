"use client";

import { useActionState, useState, useTransition } from "react";

import { dismissNps, submitFeedback, type FeedbackState } from "@/app/(app)/[org]/_actions/account";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** In-app NPS (spec §10), shown on Today at day 7 and day 30. */
export function NpsPrompt({ slug }: { slug: string }) {
  const [score, setScore] = useState<number | null>(null);
  const [hidden, setHidden] = useState(false);
  const [pending, start] = useTransition();
  const [state, action, sending] = useActionState<FeedbackState, FormData>(
    submitFeedback.bind(null, slug),
    {},
  );
  if (hidden) return null;
  if (state.ok)
    return (
      <p role="status" className="rounded-card border border-line bg-surface p-5 text-sm">
        Thank you. It really helps us decide what to build next.
      </p>
    );
  return (
    <form
      action={action}
      className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5"
    >
      <input type="hidden" name="kind" value="nps" />
      <input type="hidden" name="score" value={score ?? ""} />
      <fieldset>
        <legend className="font-medium">
          How likely are you to recommend Funnel Aether to another business owner?
        </legend>
        <div
          className="mt-3 grid grid-cols-6 gap-1.5 sm:grid-cols-11"
          role="radiogroup"
          aria-label="0 is not at all likely, 10 is extremely likely"
        >
          {Array.from({ length: 11 }, (_, n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={score === n}
              onClick={() => setScore(n)}
              className={cn(
                "h-11 rounded-input border text-sm font-medium",
                score === n
                  ? "border-primary bg-primary text-on-primary"
                  : "border-line bg-surface hover:bg-paper",
              )}
            >
              {n}
            </button>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-xs text-muted">
          <span>Not at all likely</span>
          <span>Extremely likely</span>
        </div>
      </fieldset>
      {score !== null ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="nps-text" className="text-sm font-medium">
            What&apos;s the main reason for your score? (optional)
          </label>
          <Textarea id="nps-text" name="text" rows={2} />
        </div>
      ) : null}
      {state.message && !state.ok ? (
        <p role="alert" className="text-sm text-danger-fg">
          {state.message}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={score === null || sending}>
          Send
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setHidden(true);
              await dismissNps(slug);
            })
          }
        >
          Not now
        </Button>
      </div>
    </form>
  );
}
