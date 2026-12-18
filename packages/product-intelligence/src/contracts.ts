import { z } from "zod";
import type { MatchReviewRecommendation } from "./review-policy";
import type { WorkPlanning } from "./work-planning";

export const feedbackInputSchema = z.object({
  feedbackText: z.string().trim().min(3).max(20_000),
  customerName: z.string().trim().min(1).max(200),
  company: z.string().trim().min(1).max(200),
  source: z.string().trim().min(1).max(100),
  date: z.string().trim().min(1),
  customerValue: z.string().trim().max(200).optional().or(z.literal("")),
  notes: z.string().trim().max(10_000).optional().or(z.literal("")),
  externalSourceId: z.string().trim().max(300).optional().or(z.literal("")),
  arr: z.string().trim().max(50).optional().or(z.literal("")),
  segment: z.string().trim().max(100).optional().or(z.literal("")),
  plan: z.string().trim().max(100).optional().or(z.literal("")),
});

export const artifactTypeSchema = z.enum([
  "Opportunity Brief",
  "PRD",
  "User Stories",
  "Acceptance Criteria",
  "Bug Report",
]);

export const productContextTypeSchema = z.enum([
  "product_area",
  "feature",
  "known_bug",
  "backlog_item",
  "roadmap_item",
  "existing_work",
  "product_strategy",
]);

const externalHttpUrlSchema = z.string().trim().url().refine((value) => {
  const protocol = new URL(value).protocol;
  return protocol === "https:" || protocol === "http:";
}, "Use an http or https URL");

export const productContextInputSchema = z.object({
  type: productContextTypeSchema,
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().min(1).max(20_000),
  status: z.string().trim().max(100).optional().default("active"),
  productAreaName: z.string().trim().max(200).optional().default(""),
  source: z.string().trim().max(100).optional().default("manual"),
  externalId: z.string().trim().max(300).optional().default(""),
  url: externalHttpUrlSchema.optional().or(z.literal("")).default(""),
  createdDate: z.string().trim().optional().default(""),
  updatedDate: z.string().trim().optional().default(""),
});

export const workflowActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("delete-feedback"), feedbackId: z.string().uuid() }),
  z.object({ action: z.literal("delete-feedback-bulk"), feedbackIds: z.array(z.string().uuid()).min(1).max(5_000) }),
  z.object({ action: z.literal("restore-feedback-bulk"), feedbackIds: z.array(z.string().uuid()).min(1).max(5_000) }),
  z.object({ action: z.literal("stop-feedback-processing"), feedbackIds: z.array(z.string().uuid()).min(1).max(5_000) }),
  z.object({ action: z.literal("add-feedback"), input: feedbackInputSchema }),
  z.object({ action: z.literal("reanalyze-feedback"), feedbackId: z.string().uuid() }),
  z.object({ action: z.literal("retry-feedback-index"), feedbackId: z.string().uuid() }),
  z.object({
    action: z.literal("resolve-match-review"),
    reviewId: z.string().uuid(),
    resolution: z.enum(["same_problem", "different_problem", "create_new_opportunity", "attach_existing", "ignore"]),
    rationale: z.string().trim().max(5_000).optional().default(""),
    targetType: z.enum(["opportunity", "product_context"]).optional(),
    targetId: z.string().uuid().optional(),
  }),
  z.object({ action: z.literal("recommend-opportunity"), opportunityId: z.string().uuid() }),
  z.object({ action: z.literal("retry-match-review"), reviewId: z.string().uuid() }),
  z.object({
    action: z.literal("resolve-match-reviews"),
    reviewIds: z.array(z.string().uuid()).min(1).max(200),
    resolution: z.enum(["same_problem", "different_problem", "ignore"]),
  }),
  z.object({
    action: z.literal("move-feedback"),
    feedbackIds: z.array(z.string().uuid()).min(1).max(500),
    fromOpportunityId: z.string().uuid().nullable().optional(),
    fromContextItemId: z.string().uuid().nullable().optional(),
    to: z.discriminatedUnion("type", [
      z.object({ type: z.literal("opportunity"), id: z.string().uuid() }),
      z.object({ type: z.literal("work"), id: z.string().uuid() }),
      z.object({ type: z.literal("new_opportunity"), title: z.string().trim().max(200).optional() }),
      z.object({ type: z.literal("none") }),
    ]),
    reason: z.string().trim().max(2_000).optional(),
  }),
  z.object({
    action: z.literal("split-opportunity"),
    opportunityId: z.string().uuid(),
    feedbackIds: z.array(z.string().uuid()).min(1).max(500),
    title: z.string().trim().max(200).optional(),
    reason: z.string().trim().max(2_000).optional(),
  }),
  z.object({
    action: z.literal("merge-opportunities"),
    targetOpportunityId: z.string().uuid(),
    sourceOpportunityIds: z.array(z.string().uuid()).min(1).max(20),
    reason: z.string().trim().max(2_000).optional(),
  }),
  z.object({ action: z.literal("dismiss-attention-signal"), feedbackId: z.string().uuid() }),
  z.object({ action: z.literal("dismiss-decision-card"), cardId: z.string().trim().min(1).max(300), fingerprint: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("retry-failed-processing") }),
  z.object({ action: z.literal("restore-decision-card"), cardId: z.string().trim().min(1).max(300) }),
  z.object({
    action: z.literal("add-conversation"),
    input: z.object({
      title: z.string().trim().max(200).optional().default(""),
      transcript: z.string().trim().min(20).max(60_000),
      customerName: z.string().trim().min(1).max(200),
      company: z.string().trim().min(1).max(200),
      date: z.string().trim().min(1),
      arr: z.string().trim().max(50).optional().default(""),
      segment: z.string().trim().max(100).optional().default(""),
      plan: z.string().trim().max(100).optional().default(""),
    }),
  }),
  z.object({ action: z.literal("run-clustering") }),
  z.object({ action: z.literal("push-linear-evidence"), contextItemId: z.string().uuid(), approvalConfirmed: z.literal(true) }),
  // Posted from the Jira app, which holds the Jira credentials; the server records what was shared.
  z.object({ action: z.literal("push-jira-evidence"), contextItemId: z.string().uuid(), approvalConfirmed: z.literal(true), commentId: z.string().trim().max(100).nullable().optional() }),
  z.object({
    action: z.literal("import-feedback"),
    inputs: z.array(feedbackInputSchema).min(1).max(250),
  }),
  z.object({ action: z.literal("add-product-context"), input: productContextInputSchema }),
  z.object({ action: z.literal("retry-product-context"), itemId: z.string().uuid() }),
  z.object({
    action: z.literal("import-product-context"),
    inputs: z.array(productContextInputSchema).min(1).max(500),
  }),
  z.object({
    action: z.literal("decide"),
    opportunityId: z.string().uuid(),
    decision: z.enum(["accepted", "rejected", "deferred"]),
    rationale: z.string().trim().max(5_000),
    reconsideration: z.object({
      type: z.enum(["none", "customer_count", "enterprise_count", "date", "free_text"]),
      threshold: z.number().int().positive().nullable(),
      date: z.string().trim().nullable(),
      condition: z.string().trim().max(2_000).nullable(),
    }),
    // Challenge before you decide: the acknowledged challenge that unlocks Commit.
    challengeId: z.string().uuid().nullable().optional(),
  }),
  z.object({
    action: z.literal("generate-artifact"),
    opportunityId: z.string().uuid(),
    artifactType: artifactTypeSchema,
  }),
  z.object({
    action: z.literal("save-artifact"),
    artifactId: z.string().uuid(),
    content: z.string().trim().min(1).max(100_000),
  }),
  z.object({
    action: z.literal("revise-artifact"),
    artifactId: z.string().uuid(),
    instruction: z.string().trim().min(3).max(5_000),
  }),
  z.object({
    action: z.literal("approve-artifact"),
    artifactId: z.string().uuid(),
  }),
]);

export type FeedbackInput = z.infer<typeof feedbackInputSchema>;
export type ArtifactType = z.infer<typeof artifactTypeSchema>;
export type ProductContextType = z.infer<typeof productContextTypeSchema>;
export type ProductContextInput = z.infer<typeof productContextInputSchema>;
export type WorkflowAction = z.infer<typeof workflowActionSchema>;

export type SemanticIndexView = {
  semanticStatus: "pending" | "indexed" | "failed";
  semanticError: string | null;
  semanticUpdatedAt: string | null;
  semanticLastAttemptAt: string | null;
  semanticIndexedAt: string | null;
  semanticContentHash: string | null;
};

export type FeedbackView = SemanticIndexView & {
  id: string;
  feedbackText: string;
  customerName: string;
  company: string;
  source: string;
  occurredAt: string;
  customerValue: string | null;
  notes: string | null;
  intakeMethod: string;
  analysisStatus: string;
  analysisError: string | null;
  analysis: null | {
    productRelevant: boolean;
    feedbackType: string;
    sentiment: string;
    severity: string;
    urgency: string;
    underlyingProblem: string;
    requestedOutcome: string;
    productArea: string;
    confidence: number;
    pmExplanation: string;
    relationshipExplanation: string | null;
  };
  opportunity: null | { id: string; title: string; inboxState: boolean };
  attentionDismissedAt: string | null;
  sourceDocument: null | { id: string; title: string | null; url: string | null; provider: string };
  account: null | { id: string; name: string; arr: number | null; currency: string | null; segment: string | null; plan: string | null };
  matchedContext: Array<{
    id: string;
    title: string;
    type: ProductContextType;
    status: string;
    productArea: string | null;
    source: string;
    identifier: string | null;
    url: string | null;
    matchConfidence: number;
    matchReason: string;
  }>;
  relevantMemory: Array<{
    id: string;
    opportunityTitle: string;
    decision: string;
    rationale: string;
    createdAt: string;
  }>;
};

export type ProductAreaView = SemanticIndexView & { id: string; name: string; description: string | null };

export type ProductContextItemView = SemanticIndexView & {
  id: string;
  type: ProductContextType;
  title: string;
  description: string;
  status: string;
  productArea: ProductAreaView | null;
  source: string;
  externalId: string | null;
  url: string | null;
  sourceCreatedAt: string | null;
  sourceUpdatedAt: string | null;
  processingStatus: string;
  processingError: string | null;
  feedbackCount: number;
  affectedAccounts: string[];
  demand: {
    accountCount: number;
    totalArr: number;
    currency: string | null;
    lastEvidenceAt: string | null;
    identifier: string | null;
    completed: boolean;
    newDemandSinceCompletion: number;
    pushedAt: string | null;
    pushedFeedbackCount: number | null;
    evidenceChangedSincePush: boolean;
  };
  // Team planning from Linear (priority, cycle, due date); null for work not synced from Linear.
  planning: WorkPlanning | null;
  planningSummary: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OpportunityImpactView = {
  explanation: string[];
  components: Record<string, number>;
  segments: Record<string, number>;
  recentEvidence: number;
  previousEvidence: number;
  daysSinceLastEvidence: number;
};

export type OpportunityView = SemanticIndexView & {
  id: string;
  title: string;
  problemStatement: string;
  summary: string;
  status: string;
  attentionLevel: string;
  inboxState: boolean;
  surfacedReason: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  createdAt: string;
  feedbackCount: number;
  affectedAccounts: string[];
  impactScore: number;
  impact: OpportunityImpactView;
  trend: "new" | "growing" | "steady" | "cooling";
  totalArr: number;
  currency: string | null;
  headline: string;
  origin: string;
  linkedWork: null | { id: string; title: string; status: string; source: string; identifier: string | null; url: string | null; planningSummary: string | null };
  // Set when customers rank this highly but the linked work has low or no priority, or isn't scheduled.
  planningGap: string | null;
  delivery: DeliveryStatusView[];
  supportingFeedback: Array<{
    id: string;
    customerName: string;
    company: string;
    feedbackText: string;
    occurredAt: string;
    arr: number | null;
    segment: string | null;
    severity: string | null;
    urgency: string | null;
  }>;
  latestDecision: null | {
    decision: string;
    createdAt: string;
    rationale: string;
    decisionMakerName: string;
    reconsiderationCondition: string | null;
    needsReview: boolean;
  };
  relatedContext: Array<{
    id: string;
    title: string;
    type: ProductContextType;
    status: string;
    productArea: string | null;
    source: string;
    url: string | null;
    identifier: string | null;
  }>;
};

export type DecisionView = SemanticIndexView & {
  id: string;
  opportunityId: string;
  opportunityTitle: string;
  mergedInto: null | { id: string; title: string };
  decision: string;
  decisionMakerName: string;
  rationale: string;
  reconsiderationType: string;
  reconsiderationThreshold: number | null;
  reconsiderationDate: string | null;
  reconsiderationCondition: string | null;
  evidenceSnapshot: {
    feedbackCount: number;
    affectedAccounts: string[];
    feedbackIds: string[];
    evidence: Array<{ feedbackId: string; customerName: string; company: string; text: string; occurredAt: string }>;
  };
  needsReview: boolean;
  reviewReason: string | null;
  createdAt: string;
};

export type ArtifactView = {
  id: string;
  opportunityId: string;
  opportunityTitle: string;
  title: string;
  type: ArtifactType;
  status: string;
  currentVersion: number;
  updatedAt: string;
  approvedAt: string | null;
  content: string;
  citations: Record<string, {
    kind: "feedback" | "work" | "decision";
    id: string;
    label: string;
    detail: string;
    quote?: string;
    url?: string | null;
  }>;
  versions: Array<{
    id: string;
    version: number;
    content: string;
    revisionInstruction: string | null;
    createdByName: string;
    generationType: string;
    createdAt: string;
  }>;
};

export type DieMatchReviewView = {
  id: string;
  workflowId: string;
  groupKey: string;
  groupLabel: string;
  feedback: {
    id: string;
    feedbackText: string;
    customerName: string;
    company: string;
    source: string;
    occurredAt: string;
  };
  suggestedOpportunity: null | {
    id: string;
    title: string;
    problemStatement: string;
  };
  suggestedContext: null | {
    id: string;
    title: string;
    description: string;
    type: ProductContextType;
    status: string;
    productArea: string | null;
    source: string;
    identifier: string | null;
    url: string | null;
  };
  suggestedFeedback: null | {
    id: string;
    feedbackText: string;
    customerName: string;
    company: string;
    underlyingProblem: string | null;
    opportunityId: string | null;
    opportunityTitle: string | null;
  };
  relevantDecisions: Array<{
    id: string;
    opportunityId: string;
    opportunityTitle: string;
    decision: string;
    rationale: string;
    reconsiderationCondition: string | null;
    createdAt: string;
  }>;
  suggestedCandidateType: string | null;
  suggestedCandidateId: string | null;
  matchConfidence: number;
  // What the pipeline's own policy outcome allows the inbox to say about this match. Derived once, from
  // the persisted policy evaluation — never recomputed from confidence in the UI or the card builder.
  recommendation: MatchReviewRecommendation;
  retrievalUnavailable: boolean;
  verifierResult: {
    status?: string;
    verdict?: string;
    confidence?: number;
    explanation?: string;
    conflictingEvidence?: string[];
  };
  uncertaintyExplanation: string;
  supportingEvidence: Array<{
    id: string;
    kind: "feedback" | "opportunity" | "feature" | "work_item" | "known_bug" | "backlog_item" | "roadmap_item" | "existing_work" | "product_strategy" | "product_area" | "decision";
    title: string;
    text: string;
    score: number;
  }>;
  createdAt: string;
};

export type OpportunityRecommendation = {
  opportunityId: string;
  recommendedAction: "investigate" | "accept" | "defer" | "reject" | "collect_more_evidence";
  rationale: string;
  confidence: number;
  reused: boolean;
};

// Everything a card can ask the PM to do. Server actions are sent back to POST /api/product as-is.
// Only this file and the card builder define what an action is: the UI never invents one, and never
// decides on its own whether something is destructive, reversible, or needs confirming.
type DecisionCardActionBase = {
  label: string;
  // "danger" is set by the builder, never guessed from the wording of the label.
  tone?: "danger";
  // Secondary actions are placed deliberately by the card builder. The browser must not infer whether
  // an action is supporting context, an explicit "leave this unchanged" answer, or a temporary dismissal
  // from its label or request payload.
  placement?: "utility" | "keep" | "dismiss";
};

export type DecisionCardAction =
  | (DecisionCardActionBase & { kind: "open_problem"; opportunityId: string })
  | (DecisionCardActionBase & { kind: "open_work"; contextItemId: string })
  | (DecisionCardActionBase & { kind: "open_feedback"; feedbackId?: string })
  | (DecisionCardActionBase & { kind: "open_url"; url: string })
  | (DecisionCardActionBase & {
    kind: "copy";
    text: string;
    // Some copy actions complete the inbox question. The builder declares that follow-up so the
    // browser never guesses whether copying should resolve a card.
    after?: { body: WorkflowAction; done: string; undo?: { body: WorkflowAction; done: string } };
  })
  | (DecisionCardActionBase & {
    kind: "request";
    body: WorkflowAction;
    // Present only for actions that leave Happy Morse or cannot be undone in one step.
    confirm?: string;
    // External writes show the exact payload before the user confirms it.
    preview?: { title: string; body: string };
    confirmLabel?: string;
    done: string;
    // Present only when the same result can be reversed by one more action; the UI offers Undo for it.
    undo?: { body: WorkflowAction; done: string };
  });

export type DecisionCardKind =
  | "revisit" | "new_problem" | "growing" | "critical_report" | "shipped_work_demand" | "work_demand"
  | "possible_duplicate" | "possible_misplaced" | "confirm_match" | "delivery_canceled";

// The three things a PM is ever asked in the inbox, whatever the underlying card kind is:
// decide about a problem, say where evidence belongs, or look at work customers are pushing on.
export type DecisionCardCategory = "product_decision" | "evidence" | "existing_work";

// What the card may claim about its own primary action. "none" means no judgement was involved: the
// card is built from recorded facts alone, so there is nothing to be confident or unsure about.
// Every value comes from persisted policy state, never from a threshold applied while building a card.
export type DecisionCardRecommendation = "recommended" | "neutral" | "uncertain" | "none";

export type DecisionCardOutcome = {
  source: string;
  verb: string;
  destination: string;
  note?: string;
  destinationKind?: "problem" | "work" | "feedback" | "decision" | "external";
};

// One decision the PM can make in a click. The list is ranked; when it is empty the PM is done.
// Every field is built server-side from persisted analysis and policy, never assembled in the browser.
export type DecisionCard = {
  id: string;
  fingerprint: string;
  kind: DecisionCardKind;
  category: DecisionCardCategory;
  badge: string;
  // The single question this card asks, phrased as a question the PM can answer.
  question: string;
  // What the question is about — used for toasts, search and screen readers.
  subject: string;
  // Facts only: what happened, in one or two sentences.
  summary: string;
  // Happy Morse's reading of those facts. Shown as an opinion, never as fact.
  view: { text: string };
  // The single state the UI renders from: it decides the emphasis on the primary action and the wording
  // of the certainty chip. React derives neither.
  recommendation: DecisionCardRecommendation;
  // Countable facts the PM weighs: companies, ARR, reports, dates, work state.
  evidence: Array<{ label: string; value: string }>;
  quotes: Array<{ text: string; who: string }>;
  // Short, PM-language reasoning. `detail` carries longer model wording, shown only on request.
  explanation: { title: string; bullets: string[]; detail: string | null };
  // What the primary action does, including whether anything leaves Happy Morse.
  consequence: string;
  // The same result as a compact source -> action -> destination flow. The prose above remains the
  // accessible description; the interface does not make users parse a paragraph before acting.
  outcome: DecisionCardOutcome;
  // True only when the primary action may be highlighted. Set by the card builder from `recommendation`
  // so the rule lives in one place: "recommended" and "none" may lead, "neutral" and "uncertain" may not.
  primaryRecommended: boolean;
  rank: number;
  occurredAt: string;
  primary: DecisionCardAction;
  secondary: DecisionCardAction[];
};

export type WorkspaceSnapshot = {
  decisionCards: DecisionCard[];
  // "organizing": new feedback is still being analyzed or grouped; the PM does not need to do anything.
  organizing: { active: boolean; lastOrganizedAt: string | null };
  // Anything the product could not finish on its own, summarized once instead of per record.
  processingIssues: { count: number; message: string | null };
  clustering: null | { status: string; startedAt: string; completedAt: string | null; stats: Record<string, unknown> };
  unassignedFeedbackCount: number;
  feedback: FeedbackView[];
  opportunities: OpportunityView[];
  inbox: OpportunityView[];
  matchReviews: DieMatchReviewView[];
  productAreas: ProductAreaView[];
  productContext: ProductContextItemView[];
  decisions: DecisionView[];
  artifacts: ArtifactView[];
};

// Approved work, planned as delivery tickets (Linear) or a document page (Notion).
export type DeliveryProvider = "linear" | "notion";
export type DeliveryPriority = "urgent" | "high" | "medium" | "low";

export type DeliveryTicket = {
  key: string;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  kind: "story" | "task" | "bug";
};

export type DeliveryPlan = {
  entityType: "opportunity" | "artifact";
  entityId: string;
  opportunityId: string;
  priority: DeliveryPriority;
  priorityReason: string;
  parent: { title: string; description: string };
  children: DeliveryTicket[];
  openQuestions: string[];
  document: { title: string; markdown: string };
  planner: "ai" | "document_structure";
};

export type PublicationView = {
  provider: DeliveryProvider;
  itemKey: string;
  title: string;
  status: string;
  externalKey: string | null;
  url: string | null;
  error: string | null;
  // The ticket's current status in the tool, kept up to date by sync and webhooks.
  stateName: string | null;
  stateType: "unstarted" | "started" | "completed" | "canceled" | "deleted" | null;
  updatedAt: string;
};

// Progress of the tickets created from a problem (or its documents) in one tool.
export type DeliveryStatusView = {
  provider: "linear";
  parent: { title: string; key: string | null; url: string | null; stateName: string | null; stateType: PublicationView["stateType"] } | null;
  tickets: { total: number; done: number; inProgress: number; notStarted: number; canceled: number };
  overall: "not_started" | "in_progress" | "done" | "canceled";
  updatedAt: string;
};

export const deliveryTicketSchema = z.object({
  key: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1).max(250),
  description: z.string().max(30_000),
  acceptanceCriteria: z.array(z.string().trim().max(1_000)).max(30),
  kind: z.enum(["story", "task", "bug"]),
});

export const deliveryPublishSchema = z.object({
  action: z.literal("publish"),
  provider: z.enum(["linear", "notion"]),
  entityType: z.enum(["opportunity", "artifact"]),
  entityId: z.string().uuid(),
  approvalConfirmed: z.literal(true),
  destination: z.object({
    teamId: z.string().trim().max(100).optional(),
    projectId: z.string().trim().max(100).optional(),
    pageId: z.string().trim().max(100).optional(),
  }),
  plan: z.object({
    priority: z.enum(["urgent", "high", "medium", "low"]),
    parent: z.object({ title: z.string().trim().min(1).max(250), description: z.string().max(60_000) }),
    children: z.array(deliveryTicketSchema).max(25),
    document: z.object({ title: z.string().trim().min(1).max(250), markdown: z.string().max(200_000) }),
  }),
});

export type DeliveryPublishInput = z.infer<typeof deliveryPublishSchema>;
