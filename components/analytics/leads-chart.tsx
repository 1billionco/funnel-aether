/**
 * Daily new leads stacked by source (server-rendered, no chart library).
 * Colours: fixed categorical order --chart-1..3 (validated for colour-blind
 * separation in light and dark). Identity never relies on colour alone: a
 * legend, per-bar tooltips with numbers, and a table view.
 */
const SERIES = [
  { key: "form", label: "Forms", color: "var(--color-chart-1)" },
  { key: "manual", label: "Added by you", color: "var(--color-chart-2)" },
  { key: "import", label: "Imported", color: "var(--color-chart-3)" },
] as const;

export interface DayPoint {
  day: string; // YYYY-MM-DD
  form: number;
  manual: number;
  import: number;
}

const dayLabel = (d: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${d}T00:00:00Z`),
  );

export function LeadsChart({ days }: { days: DayPoint[] }) {
  const totals = days.map((d) => d.form + d.manual + d.import);
  const max = Math.max(1, ...totals);
  const step = max <= 5 ? 1 : Math.ceil(max / 4);
  const top = Math.ceil(max / step) * step;
  const present = SERIES.filter((s) => days.some((d) => d[s.key] > 0));

  return (
    <figure className="flex flex-col gap-3">
      {present.length > 1 ? (
        <ul className="flex flex-wrap gap-4 text-sm text-muted" aria-label="Legend">
          {present.map((s) => (
            <li key={s.key} className="flex items-center gap-2">
              <span
                aria-hidden
                className="size-2.5 rounded-full"
                style={{ backgroundColor: s.color }}
              />
              {s.label}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="relative flex h-44 items-end gap-[2px] border-b border-line pt-4" aria-hidden>
        {/* Recessive gridline at the top value */}
        <span className="absolute top-4 right-0 left-0 border-t border-dashed border-line" />
        <span className="absolute -top-1 right-0 font-mono text-xs text-muted">{top}</span>
        {days.map((d, i) => (
          <div
            key={d.day}
            className="group relative flex h-full flex-1 flex-col justify-end"
            tabIndex={-1}
          >
            <div
              className="flex flex-col-reverse gap-[2px]"
              style={{ height: `${(totals[i]! / top) * 100}%` }}
            >
              {SERIES.map((s) =>
                d[s.key] > 0 ? (
                  <span
                    key={s.key}
                    className="block w-full first:rounded-b-none last:rounded-t-[4px]"
                    style={{ flexGrow: d[s.key], backgroundColor: s.color, minHeight: 2 }}
                  />
                ) : null,
              )}
            </div>
            <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded-input bg-ink px-2 py-1 text-xs whitespace-nowrap text-paper group-hover:block">
              {dayLabel(d.day)}: {totals[i]} {totals[i] === 1 ? "lead" : "leads"}
              {present.length > 1
                ? ` (${present.map((s) => `${d[s.key]} ${s.label.toLowerCase()}`).join(", ")})`
                : ""}
            </div>
          </div>
        ))}
      </div>
      <div className="flex justify-between font-mono text-xs text-muted" aria-hidden>
        <span>{days[0] ? dayLabel(days[0].day) : ""}</span>
        <span>{days.at(-1) ? dayLabel(days.at(-1)!.day) : ""}</span>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted">Show as a table</summary>
        <table className="mt-2 w-full text-left">
          <caption className="sr-only">New leads per day by source</caption>
          <thead className="text-muted">
            <tr>
              <th scope="col" className="py-1 font-medium">
                Day
              </th>
              {SERIES.map((s) => (
                <th key={s.key} scope="col" className="py-1 font-medium">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day} className="border-t border-line">
                <td className="py-1">{dayLabel(d.day)}</td>
                {SERIES.map((s) => (
                  <td key={s.key} className="py-1 font-mono">
                    {d[s.key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <figcaption className="sr-only">
        New leads per day: {totals.reduce((a, b) => a + b, 0)} in total over {days.length} days.
      </figcaption>
    </figure>
  );
}

/** Fills missing days with zeros so the axis is continuous. */
export function toDaySeries(
  rows: { day: string; source: "form" | "manual" | "import"; n: number }[],
  from: Date,
  days: number,
): DayPoint[] {
  const map = new Map<string, DayPoint>();
  for (let i = 0; i < days; i++) {
    const d = new Date(from.getTime() + i * 86_400_000).toISOString().slice(0, 10);
    map.set(d, { day: d, form: 0, manual: 0, import: 0 });
  }
  for (const r of rows) {
    const p = map.get(r.day);
    if (p) p[r.source] += Number(r.n);
  }
  return [...map.values()];
}
