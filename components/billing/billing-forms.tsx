"use client";

import { useActionState } from "react";

import type { BillingState } from "@/app/(app)/[org]/_actions/billing";
import { Button } from "@/components/ui/button";

type Action = (prev: BillingState, formData: FormData) => Promise<BillingState>;

/** A single-button form for a billing action, with its own pending state and error line. */
export function BillingButton({
  action,
  name,
  value,
  children,
  variant = "primary",
  className,
}: {
  action: Action;
  name?: string;
  value?: string;
  children: React.ReactNode;
  variant?: "primary" | "outline" | "subtle";
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className={className}>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      {/* Busy while the provider opens checkout: a double click can't start two. */}
      <Button type="submit" variant={variant} className="w-full" loading={pending}>
        {children}
      </Button>
      {state.message ? (
        <p role="alert" className="mt-2 text-sm text-danger-fg">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
