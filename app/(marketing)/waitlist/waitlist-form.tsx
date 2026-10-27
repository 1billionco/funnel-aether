"use client";

import { useActionState } from "react";
import { CircleCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WAITLIST_CONSENT } from "@/lib/waitlist";

import { joinWaitlist, type WaitlistState } from "./actions";

export function WaitlistForm({ defaultMarket }: { defaultMarket: "UK" | "NG" }) {
  const [state, action] = useActionState<WaitlistState, FormData>(joinWaitlist, {});
  if (state.done)
    return (
      <p
        role="status"
        className="flex items-start gap-2 rounded-card border border-approve/30 bg-approve/10 p-4"
      >
        <CircleCheck className="mt-0.5 size-5 shrink-0 text-approve-fg" aria-hidden />
        Thanks, you&apos;re on the list. We&apos;ll email you when there&apos;s a place.
      </p>
    );
  const err = state.errors ?? {};
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="wl-email">Email</Label>
        <Input
          id="wl-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={state.values?.email}
          aria-invalid={err.email ? true : undefined}
          aria-describedby={err.email ? "wl-email-error" : undefined}
        />
        {err.email ? (
          <p id="wl-email-error" className="text-sm text-danger-fg">
            {err.email}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="wl-business">Business name (optional)</Label>
        <Input
          id="wl-business"
          name="businessName"
          autoComplete="organization"
          defaultValue={state.values?.businessName}
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">Where is your business based?</legend>
        <div className="flex gap-2">
          {(["UK", "NG"] as const).map((m) => (
            <label
              key={m}
              className="flex h-11 flex-1 cursor-pointer items-center gap-2 rounded-input border border-line bg-surface px-3 has-[:checked]:border-primary has-[:checked]:bg-primary-tint"
            >
              <input
                type="radio"
                name="market"
                value={m}
                defaultChecked={(state.values?.market || defaultMarket) === m}
                className="accent-[var(--primary)]"
              />
              {m === "UK" ? "United Kingdom" : "Nigeria"}
            </label>
          ))}
        </div>
        {err.market ? <p className="text-sm text-danger-fg">{err.market}</p> : null}
      </fieldset>
      {/* Honeypot: hidden from people, filled by bots. */}
      <div aria-hidden className="absolute -left-[9999px]">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <div className="flex flex-col gap-1">
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            name="consent"
            value="yes"
            className="mt-1 size-5 shrink-0 accent-[var(--primary)]"
            aria-describedby={err.consent ? "wl-consent-error" : undefined}
          />
          {WAITLIST_CONSENT}
        </label>
        {err.consent ? (
          <p id="wl-consent-error" className="text-sm text-danger-fg">
            {err.consent}
          </p>
        ) : null}
      </div>
      {state.message ? (
        <p role="alert" className="text-sm text-danger-fg">
          {state.message}
        </p>
      ) : null}
      <Button type="submit" size="lg">
        Join the waitlist
      </Button>
    </form>
  );
}
