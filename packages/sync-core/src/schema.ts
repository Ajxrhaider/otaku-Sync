// Zod schemas for everything that crosses a boundary: offline queue entries
// coming from mobile/desktop/extension, and payloads accepted by the API.
// Runtime validation lives here so all surfaces reject the same bad input
// with the same errors (again: one source of truth, no drift).

import { z } from "zod";
import { PLATFORMS, SURFACES, WATCH_STATUSES } from "./types.ts";
import type { ProgressMutation } from "./types.ts";

/** ISO-8601 instant. Deliberately version-agnostic: any string Date.parse
 *  accepts as a real date is fine (offsets like +01:00 included). */
const isoTimestamp = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: "expected an ISO-8601 timestamp",
  });

const progressFieldsSchema = z.object({
  episode: z.number().int().nonnegative().optional(),
  chapter: z.number().int().nonnegative().optional(),
  volume: z.number().int().nonnegative().optional(),
  status: z.enum(WATCH_STATUSES).optional(),
  score: z.number().min(0).max(10).optional(),
});

export const progressMutationSchema = z.object({
  id: z.string().min(1),
  platform: z.enum(PLATFORMS),
  externalId: z.string().min(1),
  kind: z.enum(["anime", "manga"]),
  surface: z.enum(SURFACES),
  updatedAt: isoTimestamp,
  set: progressFieldsSchema.refine(
    (set) =>
      set.episode !== undefined ||
      set.chapter !== undefined ||
      set.volume !== undefined ||
      set.status !== undefined ||
      set.score !== undefined,
    { message: "set must change at least one field" },
  ),
});

/**
 * Parse and validate an unknown value into a ProgressMutation.
 * Throws z.ZodError on invalid input — callers surface it as a 400.
 */
export function parseMutation(input: unknown): ProgressMutation {
  return progressMutationSchema.parse(input);
}
