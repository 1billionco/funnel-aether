const DAY = 86_400_000;
export const NPS_MILESTONES = [7, 30] as const;

/**
 * Which NPS prompt is due (spec §10: day 7 and day 30), if any. A milestone is
 * done once the user answered or dismissed at or after it.
 */
export function npsDue(
  signedUpAt: string | Date,
  responsesAt: (string | Date)[],
  now = new Date(),
): (typeof NPS_MILESTONES)[number] | null {
  const start = new Date(signedUpAt).getTime();
  const age = (now.getTime() - start) / DAY;
  for (const m of [...NPS_MILESTONES].reverse()) {
    if (age < m) continue;
    const from = start + m * DAY;
    const done = responsesAt.some((t) => new Date(t).getTime() >= from);
    return done ? null : m;
  }
  return null;
}
