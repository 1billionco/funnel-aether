export const MOCK_CHANNELS = ["linkedin", "facebook"] as const;
export type MockChannel = (typeof MOCK_CHANNELS)[number];

export function isMockChannel(channel: string): channel is MockChannel {
  return (MOCK_CHANNELS as readonly string[]).includes(channel);
}

/** The schedule field is explicitly UTC (no browser/server timezone guessing). */
export function utcScheduleInput(when: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when)) return null;
  const date = new Date(when + ":00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 16) === when
    ? date.toISOString()
    : null;
}

/** LinkedIn and Facebook previews append metadata hashtags not already in body.
 * Keep the confirmation's visible text in parity with that preview.
 */
export function mockPostText(body: string, hashtags: unknown): string {
  const extra = Array.isArray(hashtags)
    ? hashtags.filter((h): h is string => typeof h === "string" && !body.includes(h))
    : [];
  return extra.length ? body + "\n\n" + extra.join(" ") : body;
}
