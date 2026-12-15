import { z } from "zod";

export const dieProviders = ["openai", "anthropic", "google", "xai", "mistral", "groq", "deepseek", "cohere"] as const;
export const dieProviderSchema = z.enum(dieProviders);
export type DieProvider = z.infer<typeof dieProviderSchema>;
export const modelCapabilitySchema = z.enum(["language", "embedding"]);
export type ModelCapability = z.infer<typeof modelCapabilitySchema>;
export function taskCapability(task: string): ModelCapability {
  return task === "retrieval.embedding" ? "embedding" : "language";
}

export const dieTasks = [
  "feedback.analysis",
  "feedback.extraction",
  "delivery.ticket_plan",
  "retrieval.embedding",
  "feedback.matching",
  "feature.match",
  "work_item.match",
  "product_memory.interpretation",
  "feedback_match.verify",
  "opportunity_match.verify",
  "work_item_match.verify",
  "opportunity.synthesis",
  "opportunity.recommendation",
  "decision.reconsideration",
  "decision.challenge",
  "artifact.opportunity_brief",
  "artifact.prd",
  "artifact.user_stories",
  "artifact.acceptance_criteria",
  "artifact.bug_report",
  "artifact.revision",
] as const;

export const dieTaskSchema = z.enum(dieTasks);
export type DieTask = z.infer<typeof dieTaskSchema>;

export const dieTaskGroups = {
  "Feedback Understanding": ["feedback.analysis", "feedback.extraction"],
  "Retrieval & Matching": ["retrieval.embedding", "feedback.matching", "feature.match", "work_item.match"],
  Verification: ["feedback_match.verify", "opportunity_match.verify", "work_item_match.verify"],
  Synthesis: ["opportunity.synthesis", "opportunity.recommendation"],
  Artifacts: ["artifact.opportunity_brief", "artifact.prd", "artifact.user_stories", "artifact.acceptance_criteria", "artifact.bug_report", "artifact.revision", "delivery.ticket_plan"],
  "Product Memory / Decisions": ["product_memory.interpretation", "decision.reconsideration", "decision.challenge"],
} as const satisfies Record<string, readonly DieTask[]>;

export const feedbackAnalysisSchema = z.object({
  productRelevant: z.boolean(),
  feedbackType: z.enum(["issue", "feature_request", "workflow_need", "usability", "praise", "other"]),
  sentiment: z.enum(["negative", "mixed", "neutral", "positive"]),
  severity: z.enum(["low", "medium", "high", "critical"]),
  urgency: z.enum(["low", "medium", "high", "immediate"]),
  underlyingProblem: z.string().min(1),
  requestedOutcome: z.string().min(1),
  productArea: z.string().min(1),
  confidence: z.number().min(0).max(1),
  explanation: z.string().min(1),
});

// Splits a long conversation or transcript into individual pieces of customer feedback.
export const feedbackExtractionSchema = z.object({
  items: z.array(z.object({
    quote: z.string().min(1).describe("The customer's own words for this single problem or request, copied from the conversation."),
    summary: z.string().min(1).describe("One sentence describing the single underlying problem or request."),
    isProductFeedback: z.boolean().describe("False for greetings, billing chatter, or anything that is not product feedback."),
    customerName: z.string().describe("The person who raised this, if the text names them (for example a team member relaying \"Priya from Acme said…\"). Empty string when not stated."),
    company: z.string().describe("The customer company this came from, if the text names it. Empty string when not stated; never guess."),
  })).max(10).describe("One entry per distinct problem or request; empty when the conversation has no product feedback."),
});

// Turns an approved problem or document into delivery tickets: one parent and focused child tickets.
export const deliveryTicketPlanSchema = z.object({
  parent: z.object({
    title: z.string().min(1).describe("Short, specific title for the parent ticket (epic-level), phrased as the outcome for customers."),
    description: z.string().min(1).describe("Markdown: problem, goal, scope, and non-goals, using only the supplied material."),
  }),
  children: z.array(z.object({
    title: z.string().min(1).describe("Imperative, specific title for one deliverable slice of work."),
    description: z.string().describe("Markdown: what to build and why, grounded in the supplied material. May be empty."),
    acceptanceCriteria: z.array(z.string()).describe("Testable acceptance criteria for this ticket; empty when the material has none."),
    kind: z.enum(["story", "task", "bug"]).describe("bug only for broken existing behaviour; story for user-facing capability; task for technical or enabling work."),
  })).max(15).describe("Independent slices of work that together deliver the parent. Empty when the work is too small to split."),
  openQuestions: z.array(z.string()).describe("Decisions or facts the team must resolve before building; empty when none."),
});

export const relevanceSchema = z.object({
  productRelevant: z.boolean(),
  feedbackType: z.enum(["issue", "feature_request", "workflow_need", "usability", "praise", "other"]),
  sentiment: z.enum(["negative", "mixed", "neutral", "positive"]),
  confidence: z.number().min(0).max(1),
  explanation: z.string().min(1),
});

export const problemExtractionSchema = z.object({
  underlyingProblem: z.string().min(1),
  productArea: z.string().min(1),
  confidence: z.number().min(0).max(1),
  explanation: z.string().min(1),
});

export const outcomeExtractionSchema = z.object({
  requestedOutcome: z.string().min(1),
  confidence: z.number().min(0).max(1),
  explanation: z.string().min(1),
});

export const severitySchema = z.object({
  severity: z.enum(["low", "medium", "high", "critical"]),
  confidence: z.number().min(0).max(1),
  explanation: z.string().min(1),
});

export const urgencySchema = z.object({
  urgency: z.enum(["low", "medium", "high", "immediate"]),
  confidence: z.number().min(0).max(1),
  explanation: z.string().min(1),
});

export const matchSchema = z.object({
  candidateId: z.string().uuid().nullable(),
  confidence: z.number().min(0).max(1),
  reason: z.string().min(1),
  alternativeCandidateIds: z.array(z.string().uuid()).max(3),
});

export const feedbackMatchingSchema = z.object({
  candidateType: z.enum(["feedback", "opportunity", "feature", "work_item", "known_bug", "backlog_item", "roadmap_item", "existing_work", "decision"]).nullable(),
  candidateId: z.string().uuid().nullable(),
  // Every field is required: OpenAI strict structured output rejects schemas with optional or defaulted keys.
  outcome: z.enum(["NO_MATCH", "MATCH_EXISTING_FEATURE", "MATCH_EXISTING_WORK", "MATCH_EXISTING_OPPORTUNITY", "REOPEN_PREVIOUS_DECISION", "CREATE_NEW_OPPORTUNITY", "NEEDS_REVIEW"])
    .describe("MATCH_EXISTING_* or REOPEN_PREVIOUS_DECISION when the selected candidate is the same underlying problem; CREATE_NEW_OPPORTUNITY when the selected candidate is related feedback describing the same problem; NEEDS_REVIEW only when a specific candidate is plausible but materially ambiguous; NO_MATCH when no candidate is selected."),
  contextCandidateIds: z.array(z.string().uuid()).max(4).describe("Supporting Product Area or strategy candidate IDs; empty when none apply."),
  confidence: z.number().min(0).max(1).describe("Confidence that the selected candidate is the same underlying customer problem."),
  reason: z.string().min(1),
  alternativeCandidateIds: z.array(z.string().uuid()).max(2),
});

export const memoryInterpretationSchema = z.object({
  relevantDecisionIds: z.array(z.string().uuid()).max(5),
  implication: z.string().min(1),
  confidence: z.number().min(0).max(1),
});

export const verificationSchema = z.object({
  verdict: z.enum(["PASS", "FAIL", "NEEDS_REVIEW"]),
  confidence: z.number().min(0).max(1),
  explanation: z.string().min(1),
  conflictingEvidence: z.array(z.string()).max(5),
});

export const opportunitySynthesisSchema = z.object({
  title: z.string().min(1),
  problemStatement: z.string().min(1),
  summary: z.string().min(1),
  confidence: z.number().min(0).max(1),
});

export const recommendationSchema = z.object({
  recommendedAction: z.enum(["investigate", "accept", "defer", "reject", "collect_more_evidence"]),
  rationale: z.string().min(1),
  confidence: z.number().min(0).max(1),
});

// Challenge before you decide: the strongest honest case against committing, grounded in cited
// evidence keys. The PM reads it before Commit; it never makes or recommends the decision.
export const decisionChallengeSchema = z.object({
  caseAgainst: z.string().min(1).max(600),
  risks: z.array(z.object({
    point: z.string().min(1).max(300),
    citations: z.array(z.string().regex(/^E\d+$/)).max(5),
  })).max(4),
  questions: z.array(z.string().min(1).max(200)).max(3),
  whatWouldChangeIt: z.string().min(1).max(300),
  evidenceIsStrong: z.boolean(),
});
export type DecisionChallengeOutput = z.infer<typeof decisionChallengeSchema>;

export const attentionExplanationSchema = z.object({
  deservesAttention: z.boolean(),
  attentionLevel: z.enum(["low", "medium", "high", "critical"]),
  explanation: z.string().min(1),
  confidence: z.number().min(0).max(1),
});

export const reconsiderationEvaluationSchema = z.object({
  satisfied: z.boolean(),
  explanation: z.string().min(1),
  confidence: z.number().min(0).max(1),
});

export type ReconsiderationEvaluation = z.infer<typeof reconsiderationEvaluationSchema>;

export type DiePolicyMap = Record<string, boolean | number | string>;

export type DieExecution<T> = {
  runId: string;
  output: T;
  task: DieTask;
  model: string;
  provider: string;
  promptVersion: number;
  confidence: number | null;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  estimatedCost: number | null;
  policies: DiePolicyMap;
  reused: boolean;
  reusedFromRunId: string | null;
  executionKind: "executed" | "retried" | "reused";
  inputHash: string;
};

export type DieEntityContext = {
  organizationId?: string;
  entityType?: string;
  entityId?: string;
  workflowId?: string;
  stage?: string;
};
