import { z } from "zod";

/** Shown next to the checkbox and stored word for word with each sign-up (spec §9). */
export const WAITLIST_CONSENT =
  "Email me about joining the Funnel Aether beta. I can ask you to stop at any time.";

export const waitlistSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(320),
  market: z.enum(["UK", "NG"], { message: "Choose where your business is based." }),
  businessName: z.string().trim().max(120).optional(),
  consent: z.literal("yes", { message: "Tick the box so we can email you when there's a place." }),
});
