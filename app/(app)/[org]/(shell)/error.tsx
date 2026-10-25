"use client";

import { useParams } from "next/navigation";

import { ErrorState } from "@/components/app/error-state";

export default function ShellError({ error, retry }: { error: unknown; retry: () => void }) {
  const { org } = useParams<{ org: string }>();
  return <ErrorState error={error} retry={retry} homeHref={org ? `/${org}/today` : undefined} />;
}
