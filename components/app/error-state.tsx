"use client";

import { useEffect } from "react";
import Link from "next/link";
import { RotateCcw, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";

/** Friendly error screen with "Try again" (spec §7.4: every screen has an error state). */
export function ErrorState({
  error,
  retry,
  homeHref,
}: {
  error: unknown;
  retry: () => void;
  homeHref?: string;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = (error as { digest?: string } | null)?.digest;
  return (
    <div
      role="alert"
      className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-card border border-line bg-surface px-6 py-10 text-center"
    >
      <span className="grid size-10 place-items-center rounded-full bg-danger/10 text-danger-fg">
        <TriangleAlert className="size-5" aria-hidden />
      </span>
      <h1 className="font-display text-xl">This page didn&apos;t load</h1>
      <p className="text-sm text-muted">
        It&apos;s usually a brief connection problem. Your work is saved. Try again, and if it keeps
        happening, tell us with the feedback button.
      </p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <Button onClick={() => retry()}>
          <RotateCcw /> Try again
        </Button>
        {homeHref ? (
          <Button asChild variant="outline">
            <Link href={homeHref}>Go to Today</Link>
          </Button>
        ) : null}
      </div>
      {digest ? <p className="font-mono text-xs text-muted">Reference: {digest}</p> : null}
    </div>
  );
}
