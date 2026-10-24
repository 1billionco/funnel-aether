import { Flame, Snowflake, Thermometer } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Tooltip } from "@/components/ui/primitives";

export type Band = "hot" | "warm" | "cold";

const LABEL: Record<Band, string> = { hot: "Hot", warm: "Warm", cold: "Cold" };
const TONE = { hot: "primary", warm: "info", cold: "outline" } as const;
const ICON = { hot: Flame, warm: Thermometer, cold: Snowflake };

interface Reason {
  points: number;
  text: string;
}

export function readReasons(value: unknown): Reason[] {
  return Array.isArray(value)
    ? value.filter((r): r is Reason => typeof r?.text === "string" && typeof r?.points === "number")
    : [];
}

/** Score band chip with the "why" in a tooltip (spec §7.4 #5). */
export function BandChip({
  band,
  score,
  reasons,
}: {
  band: Band;
  score: number;
  reasons?: unknown;
}) {
  const list = readReasons(reasons);
  const Icon = ICON[band];
  const chip = (
    <Badge
      tone={TONE[band]}
      tabIndex={list.length ? 0 : undefined}
      aria-label={`${LABEL[band]} lead, score ${score}`}
    >
      <Icon aria-hidden /> {LABEL[band]} · {score}
    </Badge>
  );
  if (!list.length) return chip;
  return (
    <Tooltip
      content={
        <ul className="flex flex-col gap-0.5">
          {list.map((r) => (
            <li key={r.text}>
              {r.points > 0 ? `+${r.points} ` : "• "}
              {r.text}
            </li>
          ))}
        </ul>
      }
    >
      {chip}
    </Tooltip>
  );
}

/** The reasons as a plain list, for the lead page and Lite mode. */
export function ScoreReasons({ reasons }: { reasons: unknown }) {
  const list = readReasons(reasons);
  if (!list.length) return null;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {list.map((r) => (
        <li key={r.text} className="flex gap-2">
          <span className="w-8 shrink-0 text-right font-mono text-muted">
            {r.points > 0 ? `+${r.points}` : "–"}
          </span>
          <span className={r.points > 0 ? "" : "text-muted"}>{r.text}</span>
        </li>
      ))}
    </ul>
  );
}
