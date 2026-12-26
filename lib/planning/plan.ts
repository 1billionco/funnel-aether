import { z } from "zod";

import type { ToneSliders } from "@/lib/brand-voice/tone";
import { CHANNEL_LABELS } from "@/lib/ai/output-types";
import { briefSchema } from "@/lib/validation/generate";

export const PLAN_CHANNELS = ["linkedin", "facebook", "instagram", "tiktok", "x"] as const;
export const PLAN_GOALS = ["awareness", "engagement", "enquiries", "loyalty"] as const;
export const GOAL_LABELS = {
  awareness: "Reach and awareness",
  engagement: "Useful conversations",
  enquiries: "Qualified enquiries",
  loyalty: "Retention and loyalty",
} as const;
export const PLAN_FORMATS = ["text", "image", "carousel", "video"] as const;

export type PlanChannel = (typeof PLAN_CHANNELS)[number];
export type PlanGoal = (typeof PLAN_GOALS)[number];
export type PlanFormat = (typeof PLAN_FORMATS)[number];

export const planInputSchema = z
  .object({
    goal: z.enum(PLAN_GOALS),
    objective: z.string().trim().min(3, "Describe your objective.").max(180),
    audience: z.string().trim().min(3, "Describe your audience.").max(300),
    offer: z.string().trim().min(3, "Describe what you offer.").max(300),
    pillars: z
      .array(z.string().trim().min(2).max(80))
      .min(1, "Choose at least one content pillar.")
      .max(5),
    channels: z.array(z.enum(PLAN_CHANNELS)).min(1, "Select at least one platform.").max(5),
    cadence: z.number().int().min(1).max(7),
    start: z.iso.date(),
  })
  .strict()
  .refine((s) => new Set(s.channels).size === s.channels.length, {
    path: ["channels"],
    message: "Choose each platform only once.",
  })
  .refine((s) => new Set(s.pillars.map((p) => p.toLowerCase())).size === s.pillars.length, {
    path: ["pillars"],
    message: "Give each pillar a different name.",
  })
  .refine((s) => s.channels.length <= s.cadence, {
    path: ["cadence"],
    message: "Choose at least as many weekly posts as platforms so each platform receives one.",
  });

export type PlanInput = z.infer<typeof planInputSchema>;

const signalsSchema = z.object({
  leads: z.number().int().nonnegative().safe(),
  posted: z.number().int().nonnegative().safe(),
  approved: z.number().int().nonnegative().safe(),
});

export type PlannerSignals =
  | { kind: "unavailable"; from: string; to: string }
  | {
      kind: "recorded";
      from: string;
      to: string;
      leads: number;
      posted: number;
      approved: number;
    };

/** This does not infer platform engagement from organisation-wide counts. */
export function parseSignals(data: unknown, from: string, to: string): PlannerSignals {
  const result = signalsSchema.safeParse(data);
  return result.success
    ? { kind: "recorded", ...result.data, from, to }
    : { kind: "unavailable", from, to };
}

export type PlannerContext = {
  brandName: string;
  industry: string;
  defaults: { offer: string; audience: string };
  tone: ToneSliders;
  timezone: string;
  earliestStart: string;
  latestStart: string;
  signals: PlannerSignals;
  isDemo: boolean;
};

export type PlannedPost = {
  channel: PlanChannel;
  format: PlanFormat;
  topic: string;
  intent: string;
  callToAction: string;
  rationale: string;
  assetDirection: string;
  localTime: string;
  brief: {
    goal: string;
    audience: string;
    offer: string;
    details: string;
  };
};

export type PlanDay = { date: string; post: PlannedPost | null };

export function isPlannerTimezone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return zone.length > 0 && zone.length <= 80;
  } catch {
    return false;
  }
}

/** Add calendar days, not 24-hour periods in a potentially DST-changing timezone. */
export function addCalendarDays(date: string, offset: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}

export function organisationDate(at: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const part = (kind: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === kind)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const FORMATS: Record<PlanChannel, readonly PlanFormat[]> = {
  linkedin: ["text", "image", "carousel", "video"],
  facebook: ["text", "image", "video"],
  instagram: ["image", "carousel", "video"],
  tiktok: ["video"],
  x: ["text", "image", "video"],
};

const BY_GOAL: Record<PlanGoal, readonly PlanFormat[]> = {
  awareness: ["image", "video", "carousel", "text"],
  engagement: ["text", "image", "carousel", "video"],
  enquiries: ["image", "text", "carousel", "video"],
  loyalty: ["carousel", "image", "text", "video"],
};

const INTENTS = [
  { label: "Educate", topic: "Practical tip", cta: "Save this tip for later." },
  {
    label: "Build trust",
    topic: "Behind the process",
    cta: "Ask us a question about our process.",
  },
  {
    label: "Start a conversation",
    topic: "Common question",
    cta: "What would you like us to clarify?",
  },
  {
    label: "Explain the offer",
    topic: "Who this is for",
    cta: "Contact us to see whether this is a good fit.",
  },
  {
    label: "Remove uncertainty",
    topic: "Frequently asked question",
    cta: "Send us your next question.",
  },
  {
    label: "Build trust",
    topic: "Verified example",
    cta: "Ask how this approach might work for you.",
  },
  {
    label: "Encourage action",
    topic: "Next step",
    cta: "Get in touch if you would like to discuss your options.",
  },
] as const;

const ASSET_DIRECTIONS: Record<PlanFormat, string> = {
  text: "No visual necessary. Use a clear opening line and short paragraphs.",
  image:
    "Choose a client-approved brand image or create a single branded tip/checklist graphic. Check spelling, contrast and write descriptive alt text.",
  carousel:
    "Prepare a multi-slide concept: cover, practical points, and one final call to action. Client-approved assets and verified facts only. Carousel delivery is not implemented.",
  video:
    "Plan a short storyboard with a hook, one demonstration or explanation, captions and a closing action. Film or supply approved clips separately. Video delivery is not implemented.",
};

const FORMAT_REASON: Record<PlanFormat, string> = {
  text: "A short text post makes a single point easy to read and respond to.",
  image: "A relevant single graphic gives the reader a quick, visually clear takeaway.",
  carousel: "Several slides can explain a process or checklist in manageable steps.",
  video: "A short demonstration or explanation gives the viewer a clearer sense of the process.",
};

export function isFormatFor(channel: PlanChannel, format: PlanFormat): boolean {
  return FORMATS[channel].includes(format);
}

export function formatAvailability(channel: PlanChannel, format: PlanFormat): string {
  if (format === "carousel" || format === "video")
    return "Concept only — prepare the asset separately; publishing is not supported here.";
  if (channel !== "linkedin" && channel !== "facebook")
    return "Draft here; this destination requires a manual publishing workflow.";
  if (format === "image")
    return "Visual recommendation — explicitly attach and approve the image in the review workflow.";
  return "Text draft — human review and explicit scheduling required.";
}

export function preferredFormat(
  channel: PlanChannel,
  goal: PlanGoal,
  channelIndex: number,
  signals: PlannerSignals,
): PlanFormat {
  const supported = BY_GOAL[goal].filter((format) => isFormatFor(channel, format));
  // With no recorded posting history or inaccessible signals, start with a
  // simpler format where possible, rather than pretending to optimise reach.
  const lowEvidence = signals.kind === "unavailable" || signals.posted === 0;
  const simple = supported.filter((format) => format === "text" || format === "image");
  if (lowEvidence && channelIndex === 0 && simple.length) return simple[0]!;
  return supported[channelIndex % supported.length]!;
}

export function toneDescription(tone: ToneSliders): string {
  const label = (n: number, first: string, last: string) =>
    n < 35 ? first : n > 65 ? last : "balanced";
  return [
    label(tone.formal_casual, "formal", "conversational"),
    label(tone.playful_serious, "playful", "serious"),
    label(tone.concise_detailed, "concise", "detailed"),
    label(tone.bold_reassuring, "bold", "reassuring"),
  ].join(", ");
}

function signalReason(signals: PlannerSignals): string {
  if (signals.kind === "unavailable")
    return "Recent aggregate counts are unavailable; this is a starting hypothesis, not a performance prediction.";
  if (signals.posted === 0)
    return "There are no recorded posts in the last seven days. Start with a manageable cadence; channel reach is unknown.";
  return `There are ${signals.posted} recorded posts and ${signals.leads} leads across the organisation in the last seven days. These counts do not establish which format or platform works best.`;
}

export function makeContentPlan(input: unknown, context: PlannerContext): PlanDay[] {
  const s = planInputSchema.parse(input);
  if (!isPlannerTimezone(context.timezone)) throw Error("Choose a valid organisation timezone.");
  if (s.start < context.earliestStart || s.start > context.latestStart)
    throw Error("Choose a start date within the next 90 days.");
  const offsets = Array.from({ length: s.cadence }, (_, i) =>
    s.cadence === 1 ? 0 : Math.round((i * 6) / (s.cadence - 1)),
  );
  const channelCounts = new Map<PlanChannel, number>();
  return Array.from({ length: 7 }, (_, offset) => {
    const date = addCalendarDays(s.start, offset);
    const index = offsets.indexOf(offset);
    if (index === -1) return { date, post: null };
    const channel = s.channels[index % s.channels.length]!;
    const channelIndex = channelCounts.get(channel) ?? 0;
    channelCounts.set(channel, channelIndex + 1);
    const format = preferredFormat(channel, s.goal, channelIndex, context.signals);
    const intentIndex = s.goal === "enquiries" && index === s.cadence - 1 ? 6 : index;
    const intent = INTENTS[intentIndex]!;
    const pillar = s.pillars[index % s.pillars.length]!;
    const topic = `${intent.topic}: ${pillar}`;
    const localTime = ["09:00", "12:30", "16:00"][index % 3]!;
    const assetDirection = ASSET_DIRECTIONS[format];
    const callToAction = intent.cta;
    const rationale = `${FORMAT_REASON[format]} ${signalReason(context.signals)} The suggested time is illustrative, not a measured best time.`;
    const brief = {
      goal: `${s.objective} — ${intent.label}: ${topic}`,
      audience: s.audience,
      offer: s.offer,
      details: [
        `Content pillar: ${pillar}. Proposed format: ${format} on ${CHANNEL_LABELS[channel]}.`,
        `Suggested call to action: ${callToAction}`,
        `Asset direction: ${assetDirection}`,
        "Write only the draft copy (or script if relevant); do not claim that an asset has been produced or that it will be published.",
        "Use verified brand facts only. Do not invent testimonials, examples, prices, dates, scarcity, outcomes, or legal/financial claims. If a fact is needed, ask the human to verify it before approval.",
      ].join("\n"),
    };
    // Generated briefs must also fit the existing Create API contract.
    briefSchema.parse(brief);
    return {
      date,
      post: {
        channel,
        format,
        topic,
        intent: intent.label,
        callToAction,
        rationale,
        assetDirection,
        localTime,
        brief,
      },
    };
  });
}
