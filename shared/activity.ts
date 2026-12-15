import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

// Only durations cross the wire. A phone and either PC need not have the same wall clock.
export const clockSample = z.object({
  elapsed: z.number().nonnegative(),
  remaining: z.number().nonnegative().optional(),
});
export type ClockSample = z.infer<typeof clockSample>;
export const activity = defineSubscription({
  name: "codex.activity",
  input: z.object({ hostId: z.string().min(1).max(256), agent: z.string().min(1).max(256) }),
  event: z.object({ sample: clockSample.nullable() }),
});
