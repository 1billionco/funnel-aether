import { Skeleton } from "@/components/ui/misc";

/**
 * Shown instantly while a page loads on the server (loading.tsx). The shape
 * roughly matches the page so nothing jumps when the content arrives.
 */
export function PageSkeleton({
  variant = "cards",
}: {
  variant?: "cards" | "list" | "split" | "tiles";
}) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="flex flex-col gap-6">
      <span className="sr-only">Loading…</span>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-full max-w-md" />
      </div>
      {variant === "tiles" ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : null}
      {variant === "split" ? (
        <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
          <div className="flex flex-col gap-3">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
          <Skeleton className="hidden h-[28rem] lg:block" />
        </div>
      ) : variant === "list" ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-11" />
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
          <div className="flex flex-col gap-6">
            <Skeleton className="h-40" />
            <Skeleton className="h-56" />
          </div>
          <div className="flex flex-col gap-6">
            <Skeleton className="h-36" />
            <Skeleton className="h-48" />
          </div>
        </div>
      )}
    </div>
  );
}
