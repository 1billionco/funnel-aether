"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * A slim bar at the top while a page is loading after a link click. It's
 * "loading" while we're still on the page the click happened on; once the
 * route changes it disappears by itself (no effect needed to reset it).
 */
export function NavigationProgress() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const here = `${pathname}?${search}`;
  const [from, setFrom] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search)
        return;
      setFrom(`${window.location.pathname}?${window.location.search.replace(/^\?/, "")}`);
      clearTimeout(timer);
      timer = setTimeout(() => setFrom(null), 15_000); // never stick around if something goes wrong
    };
    const onPop = () => setFrom(null);
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPop);
      clearTimeout(timer);
    };
  }, []);

  const loading = from !== null && from === here;
  return (
    <div
      aria-hidden
      data-testid="nav-progress"
      data-loading={loading || undefined}
      className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden opacity-0 transition-opacity data-[loading]:opacity-100"
    >
      <div
        className="h-full w-full origin-left bg-primary motion-safe:animate-[nav-progress_8s_cubic-bezier(0.1,0.7,0.3,1)_forwards]"
        key={loading ? "on" : "off"}
      />
    </div>
  );
}
