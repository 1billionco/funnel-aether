import { z } from "zod";
import { MOCK_CHANNELS } from "./mock-shared";

export const scheduleMockSchema = z
  .object({
    draftId: z.string().uuid(),
    confirmed: z.literal(true),
    channel: z.enum(MOCK_CHANNELS),
    title: z.string().max(200).nullable(),
    body: z.string().min(1).max(40_000),
    metadata: z.json(),
    expectedUpdatedAt: z.iso.datetime({ offset: true }),
    scheduledFor: z.iso.datetime({ offset: true }),
  })
  .strict();

export const cancelMockSchema = z.string().uuid();
