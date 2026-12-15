import { z } from "zod";

export const challengeActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("run"), opportunityId: z.string().uuid() }),
  z.object({ action: z.literal("acknowledge"), challengeId: z.string().uuid() }),
]);
export type ChallengeAction = z.infer<typeof challengeActionSchema>;
