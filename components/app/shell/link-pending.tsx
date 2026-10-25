"use client";

import { useLinkStatus } from "next/link";

/** Fixed-size dot inside a nav link that pulses while its page loads (no layout shift). */
export function LinkPending({ className = "" }: { className?: string }) {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden
      data-pending={pending || undefined}
      className={`size-1.5 shrink-0 rounded-full bg-primary opacity-0 transition-opacity data-[pending]:opacity-100 data-[pending]:motion-safe:animate-pulse ${className}`}
    />
  );
}
