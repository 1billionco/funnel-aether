export const CAMPAIGN_STATUS = {
  draft: { label: "Draft", tone: "outline" },
  awaiting_approval: { label: "Waiting for approval", tone: "pending" },
  active: { label: "Live", tone: "approve" },
  paused: { label: "Paused", tone: "neutral" },
  completed: { label: "Finished", tone: "info" },
} as const;

/** Delay presets shown in the builder (hours). */
export const DELAY_OPTIONS = [
  { hours: 0, label: "Straight away" },
  { hours: 24, label: "1 day later" },
  { hours: 48, label: "2 days later" },
  { hours: 72, label: "3 days later" },
  { hours: 168, label: "1 week later" },
  { hours: 336, label: "2 weeks later" },
] as const;
