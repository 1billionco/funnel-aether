export const CAMPAIGN_STATUS = {
  draft: { label: "Draft", tone: "outline" },
  awaiting_approval: { label: "Waiting for approval", tone: "pending" },
  active: { label: "Live", tone: "approve" },
  paused: { label: "Paused", tone: "neutral" },
  completed: { label: "Finished", tone: "info" },
} as const;
