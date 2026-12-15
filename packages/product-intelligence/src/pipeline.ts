import { getDatabase, schema } from "@happymorse/database";
import {
  executeDieEmbedding,
  executeDieTask,
  feedbackAnalysisSchema,
  feedbackMatchingSchema,
  loadPolicies,
  opportunitySynthesisSchema,
  policyBoolean,
  policyNumber,
  verificationSchema,
} from "@happymorse/die";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { retrieveSemanticContext, syncFeedbackSemanticState, type RetrievalCandidate } from "./semantic-store";
import { refreshOpportunity } from "./mutations";
import { feedbackEmbeddingText, feedbackPipelineInputHash, safeSemanticIndexError, semanticContentHash, setSemanticIndexState } from "./semantic-index";

type PipelineContext = Record<string, unknown>;
type FeedbackAnalysis = typeof feedbackAnalysisSchema._output;
type FeedbackMatch = typeof feedbackMatchingSchema._output;
type Verification = typeof verificationSchema._output;
type Retrieval = {
  source: "skipped" | "unavailable" | "neo4j";
  semanticAvailable: boolean;
  similarityThreshold: number;
  maxCandidateCount: number;
  candidateCount: number;
  skippedMatcherReason: string | null;
  byType: Array<{
    retrievalType: "feedback" | "opportunity" | "feature" | "work_item" | "product_memory" | "supporting";
    status: "executed" | "skipped";
    skippedReason: string | null;
    threshold: number;
    maxCandidates: number;
    candidateCount: number;
    retrievedCount: number;
    candidates: Array<{ id: string; score: number }>;
  }>;
  candidates: RetrievalCandidate[];
};
type MatchVerification = Verification & {
  status: "completed" | "not_required" | "skipped";
  reason?: string;
  reasonCode?: "no_proposal" | "below_review_threshold" | "requires_review" | "insufficient_evidence" | "deferred_to_clustering";
};
type HumanReviewCheckpoint = {
  required: boolean;
  reviewId?: string;
  workflowId?: string;
  feedbackId?: string;
  currentStage?: "human_review_checkpoint";
  sourceInputHash?: string;
  checkpointedAt?: string;
  resumeAfter?: "human_review_checkpoint";
  completedStages?: string[];
  completedStepStatuses?: Record<string, "completed">;
  dieRunIds?: string[];
  analysis?: unknown;
  embedding?: unknown;
  retrieval?: unknown;
  matching?: unknown;
  verifier?: unknown;
  policyEvaluation?: unknown;
  suggestedCandidateType?: string | null;
  suggestedCandidateId?: string | null;
  suggestedOpportunityId?: string | null;
  suggestedContextItemId?: string | null;
  reviewReason?: string;
};

class FeedbackPipelineCancelledError extends Error {
  constructor() {
    super("Feedback analysis was stopped.");
    this.name = "FeedbackPipelineCancelledError";
  }
}

export function isFeedbackPipelineCancelledError(error: unknown) {
  return error instanceof FeedbackPipelineCancelledError
    || (error instanceof Error && (
      error.name === "FeedbackPipelineCancelledError"
      || error.message === "Feedback analysis was stopped."
      || error.message.includes("feedback pipeline was cancelled")
      || error.message.includes("Embedding was cancelled with its feedback pipeline")
    ));
}

function assertPipelineActive(status: string) {
  if (status === "cancelled") throw new FeedbackPipelineCancelledError();
}

function message(error: unknown) {
  return error instanceof Error ? error.message : "Unknown feedback intelligence failure";
}

function normalizeText(value: string) {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim();
}

function hasStage(context: PipelineContext, stage: string) {
  return Object.prototype.hasOwnProperty.call(context, stage);
}

async function pipelineRecord(workflowId: string) {
  const [record] = await getDatabase().select().from(schema.feedbackPipelineRuns)
    .where(eq(schema.feedbackPipelineRuns.id, workflowId)).limit(1);
  if (!record) throw new Error("Feedback intelligence workflow was not found");
  return record;
}

async function pipelineInput(workflowId: string) {
  const workflow = await pipelineRecord(workflowId);
  assertPipelineActive(workflow.status);
  const [feedback] = await getDatabase().select().from(schema.feedback)
    .where(and(eq(schema.feedback.id, workflow.feedbackId), and(eq(schema.feedback.organizationId, workflow.organizationId), isNull(schema.feedback.deletedAt)))).limit(1);
  if (!feedback) throw new Error("Feedback was not found for this intelligence workflow");
  return { workflow, feedback, context: workflow.context as PipelineContext };
}

async function persistStages(workflowId: string, currentStage: string, values: PipelineContext) {
  await getDatabase().transaction(async (tx) => {
    const [record] = await tx.select().from(schema.feedbackPipelineRuns)
      .where(eq(schema.feedbackPipelineRuns.id, workflowId)).for("update").limit(1);
    if (!record) throw new Error("Feedback intelligence workflow was not found");
    assertPipelineActive(record.status);
    const existingContext = record.context as PipelineContext;
    const nextStatus = ["completed", "needs_review", "review_resolved", "resuming"].includes(record.status)
      ? record.status
      : existingContext.human_review_resolution ? "resuming" : "processing";
    await tx.update(schema.feedbackPipelineRuns).set({
      status: nextStatus,
      currentStage,
      context: { ...existingContext, ...values },
      error: null,
      updatedAt: new Date(),
    }).where(eq(schema.feedbackPipelineRuns.id, workflowId));
  });
  return values[currentStage];
}

function persistStage(workflowId: string, stage: string, value: unknown) {
  return persistStages(workflowId, stage, { [stage]: value });
}

function taskContext(workflow: Awaited<ReturnType<typeof pipelineRecord>>, stage: string) {
  return { organizationId: workflow.organizationId, entityType: "feedback", entityId: workflow.feedbackId, workflowId: workflow.id, stage };
}

function noMatch(reason: string): FeedbackMatch {
  return { candidateType: null, candidateId: null, outcome: "NO_MATCH", contextCandidateIds: [], confidence: 0, reason, alternativeCandidateIds: [] };
}

const productContextMatchTypes = ["feature", "work_item", "known_bug", "backlog_item", "roadmap_item", "existing_work"] as const;

function isProductContextMatch(type: FeedbackMatch["candidateType"]): type is typeof productContextMatchTypes[number] {
  return Boolean(type && productContextMatchTypes.includes(type as typeof productContextMatchTypes[number]));
}

function expectedMatchOutcome(type: Exclude<FeedbackMatch["candidateType"], null>): FeedbackMatch["outcome"] {
  if (type === "feature") return "MATCH_EXISTING_FEATURE";
  if (isProductContextMatch(type)) return "MATCH_EXISTING_WORK";
  if (type === "opportunity") return "MATCH_EXISTING_OPPORTUNITY";
  if (type === "decision") return "REOPEN_PREVIOUS_DECISION";
  return "CREATE_NEW_OPPORTUNITY";
}

function legacyMatch(match: FeedbackMatch, type: "feedback" | "opportunity") {
  if (match.candidateType !== type) {
    return { candidateId: null, confidence: 0, reason: match.reason, alternativeCandidateIds: [] };
  }
  return {
    candidateId: match.candidateId,
    confidence: match.confidence,
    reason: match.reason,
    alternativeCandidateIds: match.alternativeCandidateIds,
  };
}

function skippedVerification(
  reason: string,
  verdict: Verification["verdict"] = "FAIL",
  reasonCode: MatchVerification["reasonCode"] = "no_proposal",
): MatchVerification {
  return { status: "skipped", verdict, confidence: 1, explanation: reason, conflictingEvidence: [], reason, reasonCode };
}

type RetrievalType = Retrieval["byType"][number]["retrievalType"];
const retrievalTypes: RetrievalType[] = ["feedback", "opportunity", "feature", "work_item", "product_memory", "supporting"];

function retrievalType(kind: RetrievalCandidate["kind"]): RetrievalType {
  if (kind === "feedback" || kind === "opportunity" || kind === "feature") return kind;
  if (["work_item", "known_bug", "backlog_item", "roadmap_item", "existing_work"].includes(kind)) return "work_item";
  if (kind === "decision") return "product_memory";
  return "supporting";
}

// Clamps a configured count into a safe range. The value itself is always a registered policy, read
// through policyNumber, so there is no local default to fall back to.
function boundedCount(value: number, maximum = 10) {
  return Math.min(Math.max(Math.floor(value), 1), maximum);
}

// Which confidence bar applies depends on the kind of record proposed; each is its own registered policy.
function automaticMatchThresholdKey(candidateType: FeedbackMatch["candidateType"]) {
  return candidateType === "opportunity" ? "matching.opportunity_confidence"
    : isProductContextMatch(candidateType) ? "matching.product_context_confidence"
      : "matching.feedback_confidence";
}

async function findLinkedOpportunityId(organizationId: string, feedbackId: string) {
  const [linked] = await getDatabase().select({ id: schema.opportunityFeedback.opportunityId })
    .from(schema.opportunityFeedback)
    .innerJoin(schema.opportunities, eq(schema.opportunityFeedback.opportunityId, schema.opportunities.id))
    .where(and(
      eq(schema.opportunityFeedback.organizationId, organizationId),
      eq(schema.opportunityFeedback.feedbackId, feedbackId),
      eq(schema.opportunities.organizationId, organizationId),
    )).limit(1);
  return linked?.id ?? null;
}

// When the matched feedback already supports an Opportunity, the new feedback belongs there too;
// creating a second Opportunity would duplicate the problem.
async function linkedOpportunityForMatch(organizationId: string, context: PipelineContext, match: FeedbackMatch) {
  if (match.candidateType !== "feedback" || !match.candidateId) return null;
  const metadata = context.matching_metadata as { linkedOpportunityId?: string | null } | undefined;
  if (metadata && "linkedOpportunityId" in metadata) return metadata.linkedOpportunityId ?? null;
  return findLinkedOpportunityId(organizationId, match.candidateId);
}

async function persistAnalysis(workflowId: string, analysis: FeedbackAnalysis) {
  await persistStages(workflowId, "analysis", {
    analysis,
    relevance: {
      productRelevant: analysis.productRelevant, feedbackType: analysis.feedbackType, sentiment: analysis.sentiment,
      confidence: analysis.confidence, explanation: analysis.explanation,
    },
    problem_extraction: {
      underlyingProblem: analysis.underlyingProblem, productArea: analysis.productArea,
      confidence: analysis.confidence, explanation: analysis.explanation,
    },
    outcome_extraction: {
      requestedOutcome: analysis.requestedOutcome, confidence: analysis.confidence, explanation: analysis.explanation,
    },
    severity: { severity: analysis.severity, confidence: analysis.confidence, explanation: analysis.explanation },
    urgency: { urgency: analysis.urgency, confidence: analysis.confidence, explanation: analysis.explanation },
  });
  return analysis;
}

export async function startFeedbackPipeline(workflowId: string) {
  const { workflow, feedback, context } = await pipelineInput(workflowId);
  if (context.human_review_resolution || ["completed", "needs_review", "review_resolved", "resuming"].includes(workflow.status)) {
    return { alreadyFinished: true };
  }
  const sourceInputHash = feedbackPipelineInputHash(feedback);
  const normalized = context.preprocessing ?? {
    text: normalizeText(feedback.feedbackText),
    notes: feedback.notes ? normalizeText(feedback.notes) : null,
    source: normalizeText(feedback.source),
    occurredAt: feedback.occurredAt.toISOString(),
    customerName: normalizeText(feedback.customerName),
    company: normalizeText(feedback.company),
    customerValue: feedback.customerValue,
  };
  await getDatabase().transaction(async (tx) => {
    const [activeWorkflow] = await tx.select({ status: schema.feedbackPipelineRuns.status }).from(schema.feedbackPipelineRuns)
      .where(eq(schema.feedbackPipelineRuns.id, workflowId)).for("update").limit(1);
    if (!activeWorkflow) throw new Error("Feedback intelligence workflow was not found");
    assertPipelineActive(activeWorkflow.status);
    await tx.update(schema.feedbackPipelineRuns).set({
      status: "processing", currentStage: "preprocessing", attempt: workflow.attempt + 1,
      startedAt: workflow.startedAt ?? new Date(), error: null,
      context: { ...context, source_input_hash: sourceInputHash, preprocessing: normalized }, updatedAt: new Date(),
    }).where(eq(schema.feedbackPipelineRuns.id, workflowId));
    await tx.update(schema.feedback).set({ analysisStatus: "processing", analysisError: null, updatedAt: new Date() })
      .where(eq(schema.feedback.id, feedback.id));
  });
  return { alreadyFinished: false };
}

export async function analyzeFeedback(workflowId: string) {
  const { workflow, feedback, context } = await pipelineInput(workflowId);
  const saved = feedbackAnalysisSchema.safeParse(context.analysis);
  if (saved.success) return saved.data;
  const input = {
    feedback: context.preprocessing ?? {
      text: normalizeText(feedback.feedbackText), customerName: feedback.customerName, company: feedback.company,
      source: feedback.source, occurredAt: feedback.occurredAt.toISOString(), notes: feedback.notes, customerValue: feedback.customerValue,
    },
  };
  const result = await executeDieTask({
    task: "feedback.analysis",
    structuredInput: input,
    outputSchema: feedbackAnalysisSchema,
    context: taskContext(workflow, "analysis"),
  });
  return persistAnalysis(workflowId, result.output);
}

export async function createFeedbackEmbedding(workflowId: string) {
  const { workflow, context } = await pipelineInput(workflowId);
  if (hasStage(context, "embedding")) return context.embedding;
  const analysis = feedbackAnalysisSchema.parse(context.analysis);
  const value = feedbackEmbeddingText(analysis);
  const contentHash = semanticContentHash(value);
  if (!analysis.productRelevant) return persistStage(workflowId, "embedding", { skipped: true, available: false, status: "indexed", reason: "not_product_relevant", contentHash });
  try {
    try { await setSemanticIndexState({
      organizationId: workflow.organizationId,
      entityType: "feedback",
      entityId: workflow.feedbackId,
      status: "pending",
      contentHash,
    }); } catch { /* Feedback analysis can still be committed without index metadata. */ }

    const result = await executeDieEmbedding({ value, context: taskContext(workflow, "embedding") });
    await getDatabase().insert(schema.feedbackEmbeddings).values({
      feedbackId: workflow.feedbackId, organizationId: workflow.organizationId, modelId: result.model,
      dimensions: result.embedding.length, embedding: result.embedding, embeddingVector: result.embedding, contentHash, dieRunId: result.reusedFromRunId ?? result.runId,
    }).onConflictDoUpdate({ target: schema.feedbackEmbeddings.feedbackId, set: {
      modelId: result.model, dimensions: result.embedding.length, embedding: result.embedding, embeddingVector: result.embedding, contentHash,
      dieRunId: result.reusedFromRunId ?? result.runId, updatedAt: new Date(),
    } });
    return persistStage(workflowId, "embedding", { available: true, reused: result.reused, model: result.model, dimensions: result.embedding.length, contentHash });
  } catch (error) {
    const latest = await pipelineRecord(workflowId);
    assertPipelineActive(latest.status);
    const safe = safeSemanticIndexError(error, "embedding");
    try { await setSemanticIndexState({ organizationId: workflow.organizationId, entityType: "feedback", entityId: workflow.feedbackId,
      status: "failed", contentHash, error: safe.message }); } catch { /* Feedback analysis can still be committed. */ }
    return persistStage(workflowId, "embedding", { available: false, status: "failed", reason: safe.code, message: safe.message, contentHash });
  }
}

export async function retrieveFeedbackContext(workflowId: string) {
  const { workflow, context } = await pipelineInput(workflowId);
  if (hasStage(context, "retrieval")) return context.retrieval;
  const analysis = feedbackAnalysisSchema.parse(context.analysis);
  const policies = await loadPolicies();
  const similarityThreshold = policyNumber(policies, "retrieval.semantic_similarity_threshold");
  const maxByType: Record<RetrievalType, number> = {
    feedback: boundedCount(policyNumber(policies, "retrieval.max_feedback_candidates")),
    opportunity: boundedCount(policyNumber(policies, "retrieval.max_opportunity_candidates")),
    feature: boundedCount(policyNumber(policies, "retrieval.max_feature_candidates")),
    work_item: boundedCount(policyNumber(policies, "retrieval.max_work_item_candidates")),
    product_memory: boundedCount(policyNumber(policies, "retrieval.max_product_memory_candidates")),
    supporting: boundedCount(policyNumber(policies, "retrieval.max_supporting_candidates")),
  };
  const maxCandidateCount = boundedCount(policyNumber(policies, "retrieval.max_total_candidates"), 20);
  const emptyRetrieval = (
    source: Retrieval["source"],
    semanticAvailable: boolean,
    skippedMatcherReason: string,
  ): Retrieval => ({
    source,
    semanticAvailable,
    similarityThreshold,
    maxCandidateCount,
    candidateCount: 0,
    skippedMatcherReason,
    byType: retrievalTypes.map((retrievalType) => ({
      retrievalType,
      status: "skipped",
      skippedReason: skippedMatcherReason,
      threshold: similarityThreshold,
      maxCandidates: maxByType[retrievalType],
      candidateCount: 0,
      retrievedCount: 0,
      candidates: [],
    })),
    candidates: [],
  });
  if (!analysis.productRelevant) {
    return persistStage(workflowId, "retrieval", emptyRetrieval(
      "skipped",
      false,
      "Product-irrelevant feedback does not require semantic matching.",
    ));
  }
  const embeddingStage = context.embedding as { available?: boolean } | undefined;
  if (!embeddingStage?.available) {
    return persistStage(workflowId, "retrieval", emptyRetrieval(
      "unavailable",
      false,
      "Semantic retrieval was unavailable, so AI matching was not attempted.",
    ));
  }
  const [embedding] = await getDatabase().select().from(schema.feedbackEmbeddings)
    .where(eq(schema.feedbackEmbeddings.feedbackId, workflow.feedbackId)).limit(1);
  if (!embedding) {
    return persistStage(workflowId, "retrieval", emptyRetrieval(
      "unavailable",
      false,
      "Semantic retrieval was unavailable, so AI matching was not attempted.",
    ));
  }
  const graph = await retrieveSemanticContext({
    organizationId: workflow.organizationId,
    feedbackId: workflow.feedbackId,
    embedding: embedding.embedding,
    limit: maxCandidateCount,
  });
  if (!graph.available) {
    return persistStage(workflowId, "retrieval", emptyRetrieval(
      "unavailable",
      false,
      "Similarity search could not be queried, so existing work could not be checked and AI matching was not attempted.",
    ));
  }
  const ranked = [...new Map(graph.candidates
    .filter((candidate) => candidate.score >= similarityThreshold)
    .sort((left, right) => right.score - left.score)
    .map((candidate) => [`${candidate.kind}:${candidate.id}`, candidate])).values()];
  const candidates: RetrievalCandidate[] = [];
  const selectedByType = new Map<RetrievalType, number>();
  for (const candidate of ranked) {
    const type = retrievalType(candidate.kind);
    const selectedCount = selectedByType.get(type) ?? 0;
    if (candidates.length >= maxCandidateCount || selectedCount >= maxByType[type]) continue;
    candidates.push(candidate);
    selectedByType.set(type, selectedCount + 1);
  }
  const selectableCount = candidates.filter((candidate) => !["product_area", "product_strategy"].includes(candidate.kind)).length;
  const skippedMatcherReason = candidates.length === 0
    ? `No candidate met the configured similarity threshold of ${similarityThreshold}.`
    : selectableCount === 0
      ? "No selectable feedback, Opportunity, Feature, work-item, or Product Memory candidate met the semantic threshold."
      : null;
  return persistStage(workflowId, "retrieval", {
    source: "neo4j",
    semanticAvailable: true,
    similarityThreshold,
    maxCandidateCount,
    candidateCount: candidates.length,
    skippedMatcherReason,
    byType: retrievalTypes.map((type) => {
      const selected = candidates.filter((candidate) => retrievalType(candidate.kind) === type);
      const retrieved = ranked.filter((candidate) => retrievalType(candidate.kind) === type);
      return {
        retrievalType: type,
        status: "executed" as const,
        skippedReason: selected.length > 0
          ? null
          : retrieved.length > 0
            ? "Candidates of this type were excluded by the configured bounded retrieval caps."
            : `No ${type.replaceAll("_", " ")} candidate met the configured semantic threshold.`,
        threshold: similarityThreshold,
        maxCandidates: maxByType[type],
        candidateCount: selected.length,
        retrievedCount: retrieved.length,
        candidates: selected.map(({ id, score }) => ({ id, score })),
      };
    }),
    candidates,
  } satisfies Retrieval);
}

export async function matchFeedback(workflowId: string) {
  const { workflow, context } = await pipelineInput(workflowId);
  const saved = feedbackMatchingSchema.safeParse(context.matching);
  if (saved.success) return saved.data;
  const analysis = feedbackAnalysisSchema.parse(context.analysis);
  const retrieval = context.retrieval as Retrieval;
  const selectableCandidates = retrieval.candidates.filter((candidate) => !["product_area", "product_strategy"].includes(candidate.kind));
  const policies = await loadPolicies();
  const minimumCandidates = boundedCount(policyNumber(policies, "retrieval.minimum_candidates"));
  let skippedReason: string | null = null;
  let match: FeedbackMatch;
  if (!analysis.productRelevant) {
    skippedReason = retrieval.skippedMatcherReason ?? "Product-irrelevant feedback does not require semantic matching.";
    match = noMatch(skippedReason);
  } else if (!retrieval.semanticAvailable) {
    skippedReason = retrieval.skippedMatcherReason ?? "Semantic retrieval was unavailable, so AI matching was not attempted.";
    match = noMatch(skippedReason);
  } else if (selectableCandidates.length < minimumCandidates) {
    skippedReason = retrieval.skippedMatcherReason
      ?? `Only ${selectableCandidates.length} selectable candidate(s) met the semantic threshold; ${minimumCandidates} are required.`;
    match = noMatch(skippedReason);
  } else {
    const proposed = (await executeDieTask({
        task: "feedback.matching",
        structuredInput: { analysis, candidates: retrieval.candidates },
        outputSchema: feedbackMatchingSchema,
        context: taskContext(workflow, "matching"),
        identityPolicy: {
          similarityThreshold: retrieval.similarityThreshold,
          maxCandidateCount: retrieval.maxCandidateCount ?? retrieval.candidates.length,
          candidateBounds: (retrieval.byType ?? []).map(({ retrievalType, maxCandidates }) => ({ retrievalType, maxCandidates })),
          minimumCandidates,
        },
      })).output;
    // A proposal is judged by its candidate and confidence, not the model's outcome label: a candidate
    // selected with NO_MATCH, or labelled NEEDS_REVIEW at or above the automatic threshold, is treated as
    // a match proposal. The independent verifier and deterministic policy still decide what happens.
    const automaticThreshold = proposed.candidateType
      ? policyNumber(policies, automaticMatchThresholdKey(proposed.candidateType))
      : 1;
    const confidentReviewLabel = proposed.outcome === "NEEDS_REVIEW" && proposed.confidence >= automaticThreshold && proposed.candidateType !== "decision";
    const normalized = proposed.candidateId && proposed.candidateType && (proposed.outcome === "NO_MATCH" || confidentReviewLabel)
      ? { ...proposed, outcome: expectedMatchOutcome(proposed.candidateType) }
      : proposed;
    const candidate = normalized.candidateId
      ? retrieval.candidates.find((item) => item.id === normalized.candidateId && item.kind === normalized.candidateType)
      : undefined;
    const outcomeMatchesCandidate = Boolean(normalized.candidateType && (
      normalized.outcome === "NEEDS_REVIEW" || normalized.outcome === expectedMatchOutcome(normalized.candidateType)
    ));
    match = candidate && outcomeMatchesCandidate
      ? { ...normalized, alternativeCandidateIds: normalized.alternativeCandidateIds.filter((id) => retrieval.candidates.some((item) => item.id === id)) }
      : noMatch(normalized.candidateId ? "The proposed candidate or outcome was outside the bounded semantic context." : normalized.reason);
  }
  const linkedOpportunityId = match.candidateType === "feedback" && match.candidateId
    ? await findLinkedOpportunityId(workflow.organizationId, match.candidateId)
    : null;
  await persistStages(workflowId, "matching", {
    matching: match,
    matching_metadata: {
      task: "feedback.matching",
      linkedOpportunityId,
      status: skippedReason ? "skipped" : "executed",
      skippedReason,
      candidateCount: retrieval.candidates.length,
      selectableCandidateCount: selectableCandidates.length,
      requiredCandidateCount: minimumCandidates,
      candidates: retrieval.candidates.map(({ id, kind, score }) => ({ id, type: kind, score })),
    },
    "feedback.related_match": legacyMatch(match, "feedback"),
    "opportunity.match": legacyMatch(match, "opportunity"),
  });
  return match;
}

export async function verifyFeedbackMatch(workflowId: string) {
  const { workflow, context } = await pipelineInput(workflowId);
  if (hasStage(context, "match_verification")) return context.match_verification;
  const analysis = feedbackAnalysisSchema.parse(context.analysis);
  const match = feedbackMatchingSchema.parse(context.matching);
  const retrieval = context.retrieval as Retrieval;
  const policies = await loadPolicies();
  const reviewThreshold = policyNumber(policies, "matching.needs_review_confidence");
  const automaticThreshold = policyNumber(policies, automaticMatchThresholdKey(match.candidateType));
  const minimumCandidates = boundedCount(policyNumber(policies, "retrieval.minimum_candidates"));
  const minimumEvidence = boundedCount(policyNumber(policies, "opportunities.minimum_evidence"), 100);
  const candidate = match.candidateId
    ? retrieval.candidates.find((item) => item.id === match.candidateId && item.kind === match.candidateType)
    : undefined;
  const selectableCandidateCount = retrieval.candidates.filter((item) => !["product_area", "product_strategy"].includes(item.kind)).length;
  const retrievalSufficient = retrieval.semanticAvailable && selectableCandidateCount >= minimumCandidates;
  const linkedOpportunityId = await linkedOpportunityForMatch(workflow.organizationId, context, match);
  const automaticActionEligible = match.outcome !== "NEEDS_REVIEW" && (
    match.candidateType === "decision"
      ? false
      : match.candidateType !== "feedback"
        || Boolean(linkedOpportunityId)
        || policyBoolean(policies, "opportunities.allow_automatic_creation")
  );

  let verification: MatchVerification;
  if (!match.candidateId || !match.candidateType) {
    verification = skippedVerification("No match was proposed.");
  } else if (!candidate || !retrievalSufficient || match.confidence < reviewThreshold) {
    verification = skippedVerification(
      "The proposal did not meet the deterministic review threshold.",
      "FAIL",
      "below_review_threshold",
    );
  } else if (match.candidateType === "feedback" && !linkedOpportunityId) {
    // Grouping unassigned feedback into a new Opportunity is owned by the clustering job, which looks at
    // all related feedback at once instead of one pair in arrival order.
    verification = skippedVerification("Related feedback is grouped by the clustering job.", "FAIL", "deferred_to_clustering");
  } else if (match.confidence < automaticThreshold || !automaticActionEligible) {
    verification = skippedVerification(
      "The proposal requires PM review and cannot trigger an automatic action.",
      "NEEDS_REVIEW",
      "requires_review",
    );
  } else if (match.candidateType === "feedback" && !linkedOpportunityId && minimumEvidence > 2) {
    verification = skippedVerification(
      `Automatic Opportunity creation requires ${minimumEvidence} coherent feedback items, but this proposal verifies only 2.`,
      "FAIL",
      "insufficient_evidence",
    );
  } else {
    const verifierTask = match.candidateType === "opportunity"
      ? "opportunity_match.verify"
      : isProductContextMatch(match.candidateType)
        ? "work_item_match.verify"
        : "feedback_match.verify";
    try {
      const output = (await executeDieTask({
        task: verifierTask,
        structuredInput: {
          originalEvidence: { analysis },
          proposedRelationship: { candidateType: match.candidateType, candidateId: match.candidateId },
          candidate,
          deterministicPolicy: {
            requiredVerdict: "PASS",
            automaticThreshold,
            minimumCandidates,
            minimumEvidence,
          },
        },
        outputSchema: verificationSchema,
        context: taskContext(workflow, "match_verification"),
        identityPolicy: {
          reviewThreshold,
          automaticThreshold,
          minimumCandidates,
          minimumEvidence,
          automaticOpportunityCreationAllowed: policyBoolean(policies, "opportunities.allow_automatic_creation"),
        },
      })).output;
      verification = { status: "completed", ...output };
    } catch {
      verification = skippedVerification(
        "Independent verification was unavailable or invalid, so no automatic action is allowed.",
        "NEEDS_REVIEW",
        "requires_review",
      );
    }
  }

  const legacy = { verdict: verification.verdict, confidence: verification.confidence, explanation: verification.explanation, conflictingEvidence: verification.conflictingEvidence };
  const unselected = { verdict: "FAIL" as const, confidence: 1, explanation: "No match of this type was proposed.", conflictingEvidence: [] };
  await persistStages(workflowId, "match_verification", {
    match_verification: verification,
    "feedback_match.verify": match.candidateType === "feedback" ? legacy : unselected,
    "opportunity_match.verify": match.candidateType === "opportunity" ? legacy : unselected,
  });
  return verification;
}

export async function synthesizeOpportunity(workflowId: string) {
  const { workflow, context, feedback } = await pipelineInput(workflowId);
  if (hasStage(context, "opportunity.synthesis")) return context["opportunity.synthesis"];
  const analysis = feedbackAnalysisSchema.parse(context.analysis);
  const match = feedbackMatchingSchema.parse(context.matching);
  const verification = context.match_verification as MatchVerification;
  const policies = await loadPolicies();
  const minimumEvidence = boundedCount(policyNumber(policies, "opportunities.minimum_evidence"), 100);
  const finish = (value: unknown, metadata: Record<string, unknown>) => persistStages(workflowId, "opportunity.synthesis", {
    "opportunity.synthesis": value,
    opportunity_synthesis_metadata: metadata,
  });
  const skip = (reason: string, evidenceIds: string[] = []) => finish(
    { skipped: true, reason },
    { task: "opportunity.synthesis", status: "skipped", reason, evidenceIds, evidenceCount: evidenceIds.length, minimumEvidence },
  );
  if (match.candidateType !== "feedback" || !match.candidateId) {
    return skip("No verified related-feedback proposal requires a new Opportunity.");
  }
  if (match.outcome === "NEEDS_REVIEW") {
    return skip("The proposed grouping is awaiting PM review.", [match.candidateId, feedback.id]);
  }
  const linkedOpportunityId = await linkedOpportunityForMatch(workflow.organizationId, context, match);
  if (linkedOpportunityId) {
    return finish(
      { skipped: true, reason: "The related feedback already supports an Opportunity; this feedback is attached there instead.", attachToOpportunityId: linkedOpportunityId },
      { task: "opportunity.synthesis", status: "skipped", reason: "linked_opportunity_exists", attachToOpportunityId: linkedOpportunityId, evidenceIds: [match.candidateId, feedback.id], evidenceCount: 2, minimumEvidence },
    );
  }
  if (verification.status !== "completed" || verification.verdict !== "PASS") {
    return skip(verification.reasonCode === "deferred_to_clustering"
      ? "Related feedback is grouped into Opportunities by the clustering job."
      : "Independent verification did not pass the proposed feedback grouping.", [match.candidateId, feedback.id]);
  }
  if (!policyBoolean(policies, "opportunities.allow_automatic_creation")) {
    return skip("Automatic Opportunity creation is disabled; a PM decision is required.", [match.candidateId, feedback.id]);
  }
  const evidenceIds = [...new Set([match.candidateId, feedback.id])];
  if (evidenceIds.length < minimumEvidence) {
    return skip(`Only ${evidenceIds.length} verified feedback item(s) are available; ${minimumEvidence} are required.`, evidenceIds);
  }
  const existingLinks = await getDatabase().select({ feedbackId: schema.opportunityFeedback.feedbackId })
    .from(schema.opportunityFeedback)
    .where(and(
      eq(schema.opportunityFeedback.organizationId, workflow.organizationId),
      inArray(schema.opportunityFeedback.feedbackId, evidenceIds),
    ));
  if (existingLinks.length > 0) {
    return skip("At least one evidence item is already assigned to an existing Opportunity.", evidenceIds);
  }
  const [candidate] = await getDatabase().select({
    id: schema.feedback.id, feedbackText: schema.feedback.feedbackText, company: schema.feedback.company,
    problem: schema.feedbackAnalyses.underlyingProblem, outcome: schema.feedbackAnalyses.requestedOutcome,
  }).from(schema.feedback).innerJoin(schema.feedbackAnalyses, eq(schema.feedbackAnalyses.feedbackId, schema.feedback.id))
    .where(and(and(eq(schema.feedback.organizationId, workflow.organizationId), isNull(schema.feedback.deletedAt)), eq(schema.feedback.id, match.candidateId))).limit(1);
  if (!candidate) return skip("The related feedback is unavailable.", evidenceIds);
  const evidence = [candidate, {
    id: feedback.id,
    feedbackText: feedback.feedbackText,
    company: feedback.company,
    problem: analysis.underlyingProblem,
    outcome: analysis.requestedOutcome,
  }];
  const output = (await executeDieTask({
      task: "opportunity.synthesis",
      structuredInput: { evidence },
      outputSchema: opportunitySynthesisSchema,
      context: taskContext(workflow, "opportunity.synthesis"),
      identityPolicy: {
        automaticOpportunityCreationAllowed: true,
        minimumEvidence,
      },
    })).output;
  return finish(output, {
    task: "opportunity.synthesis",
    status: "executed",
    reason: null,
    evidenceIds,
    evidenceCount: evidence.length,
    minimumEvidence,
  });
}

export async function evaluatePipelinePolicies(workflowId: string) {
  const { workflow, context } = await pipelineInput(workflowId);
  if (hasStage(context, "policy_evaluation")) return context.policy_evaluation;
  const analysis = feedbackAnalysisSchema.parse(context.analysis);
  const match = feedbackMatchingSchema.parse(context.matching);
  const verification = context.match_verification as MatchVerification;
  const retrieval = context.retrieval as Retrieval;
  const policies = await loadPolicies();
  const minimumCandidates = boundedCount(policyNumber(policies, "retrieval.minimum_candidates"));
  const automaticThreshold = policyNumber(policies, automaticMatchThresholdKey(match.candidateType));
  const reviewThreshold = policyNumber(policies, "matching.needs_review_confidence");
  const selectableCandidateCount = retrieval.candidates.filter((candidate) => !["product_area", "product_strategy"].includes(candidate.kind)).length;
  const retrievalSufficient = retrieval.semanticAvailable && selectableCandidateCount >= minimumCandidates;
  const verifierPassed = verification.status === "completed" && verification.verdict === "PASS";
  const automaticOpportunityCreationAllowed = policyBoolean(policies, "opportunities.allow_automatic_creation");
  const minimumEvidence = boundedCount(policyNumber(policies, "opportunities.minimum_evidence"), 100);
  const synthesisSucceeded = opportunitySynthesisSchema.safeParse(context["opportunity.synthesis"]).success;
  const insufficientEvidence = verification.reasonCode === "insufficient_evidence";
  const linkedOpportunityId = await linkedOpportunityForMatch(workflow.organizationId, context, match);
  let matchPolicyOutcome: "ALLOW" | "BLOCK" | "NEEDS_REVIEW" = "BLOCK";
  let matchPolicyReasonCodes: string[] = [];
  if (!analysis.productRelevant) {
    matchPolicyReasonCodes = ["NOT_PRODUCT_RELEVANT"];
  } else if (analysis.feedbackType === "praise" && !match.candidateId) {
    // Praise with no matched record is kept as evidence but has no problem for a PM to decide on.
    matchPolicyReasonCodes = ["NO_ACTIONABLE_PROBLEM"];
  } else if (!retrieval.semanticAvailable) {
    matchPolicyOutcome = "NEEDS_REVIEW";
    matchPolicyReasonCodes = ["SEMANTIC_RETRIEVAL_UNAVAILABLE"];
  } else if (!match.candidateId || !match.candidateType) {
    matchPolicyReasonCodes = retrievalSufficient
      ? ["NO_CREDIBLE_MATCH"]
      : ["RETRIEVAL_MINIMUM_NOT_MET", "NO_CREDIBLE_MATCH"];
  } else if (!retrievalSufficient) {
    matchPolicyReasonCodes = ["RETRIEVAL_MINIMUM_NOT_MET"];
  } else if (match.candidateType === "feedback" && !linkedOpportunityId) {
    matchPolicyReasonCodes = ["DEFERRED_TO_CLUSTERING"];
  } else if (match.confidence < reviewThreshold) {
    matchPolicyReasonCodes = ["MATCH_CONFIDENCE_BELOW_REVIEW_THRESHOLD"];
  } else if (match.outcome === "NEEDS_REVIEW") {
    matchPolicyOutcome = "NEEDS_REVIEW";
    matchPolicyReasonCodes = ["MATCH_AMBIGUOUS"];
  } else if (match.confidence < automaticThreshold) {
    matchPolicyOutcome = "NEEDS_REVIEW";
    matchPolicyReasonCodes = ["MATCH_CONFIDENCE_BELOW_THRESHOLD"];
  } else if (match.candidateType === "decision") {
    matchPolicyOutcome = "NEEDS_REVIEW";
    matchPolicyReasonCodes = ["PRIOR_DECISION_REQUIRES_PM_REVIEW"];
  } else if (match.candidateType === "feedback" && linkedOpportunityId && verifierPassed) {
    matchPolicyOutcome = "ALLOW";
    matchPolicyReasonCodes = ["ATTACH_TO_LINKED_OPPORTUNITY"];
  } else if (match.candidateType === "feedback" && !linkedOpportunityId && !automaticOpportunityCreationAllowed) {
    matchPolicyOutcome = "NEEDS_REVIEW";
    matchPolicyReasonCodes = ["AUTOMATIC_OPPORTUNITY_CREATION_DISABLED"];
  } else if (insufficientEvidence) {
    matchPolicyReasonCodes = ["MINIMUM_EVIDENCE_NOT_MET"];
  } else if (!verifierPassed) {
    matchPolicyOutcome = verification.verdict === "NEEDS_REVIEW" ? "NEEDS_REVIEW" : "BLOCK";
    matchPolicyReasonCodes = [verification.verdict === "NEEDS_REVIEW" ? "VERIFIER_UNCERTAIN" : "VERIFIER_NOT_PASS"];
  } else if (match.candidateType === "feedback" && !linkedOpportunityId && !synthesisSucceeded) {
    matchPolicyOutcome = "NEEDS_REVIEW";
    matchPolicyReasonCodes = ["OPPORTUNITY_SYNTHESIS_UNAVAILABLE"];
  } else {
    matchPolicyOutcome = "ALLOW";
    matchPolicyReasonCodes = ["DETERMINISTIC_MATCH_GUARDS_PASSED"];
  }
  const automaticMatchAllowed = matchPolicyOutcome === "ALLOW";
  const opportunityCreationPolicy = match.candidateType !== "feedback" || linkedOpportunityId
    ? { outcome: "BLOCK" as const, reasonCodes: ["NO_NEW_OPPORTUNITY_REQUIRED"] }
    : matchPolicyOutcome === "ALLOW" && synthesisSucceeded
      ? { outcome: "ALLOW" as const, reasonCodes: ["DETERMINISTIC_OPPORTUNITY_GUARDS_PASSED"] }
      : matchPolicyOutcome === "NEEDS_REVIEW"
        ? { outcome: "NEEDS_REVIEW" as const, reasonCodes: matchPolicyReasonCodes }
        : { outcome: "BLOCK" as const, reasonCodes: matchPolicyReasonCodes };
  const requiresReview = matchPolicyOutcome === "NEEDS_REVIEW";
  const result = {
    opportunityMatchAllowed: automaticMatchAllowed && match.candidateType === "opportunity",
    feedbackMatchAllowed: automaticMatchAllowed && match.candidateType === "feedback" && !linkedOpportunityId && automaticOpportunityCreationAllowed,
    linkedOpportunityAttachAllowed: automaticMatchAllowed && match.candidateType === "feedback" && Boolean(linkedOpportunityId),
    linkedOpportunityId,
    productContextMatchAllowed: automaticMatchAllowed && isProductContextMatch(match.candidateType),
    retrievalSufficient,
    selectableCandidateCount,
    verifierRequired: true,
    verifierPassed,
    synthesisSucceeded,
    automaticOpportunityCreationAllowed,
    minimumEvidence,
    requiresReview,
    decisions: {
      match: {
        outcome: matchPolicyOutcome,
        reasonCodes: matchPolicyReasonCodes,
        inputs: {
          productRelevant: analysis.productRelevant,
          semanticAvailable: retrieval.semanticAvailable,
          selectableCandidateCount,
          minimumCandidates,
          candidateType: match.candidateType,
          candidateId: match.candidateId,
          linkedOpportunityId,
          matcherConfidence: match.confidence,
          reviewThreshold,
          automaticThreshold,
          verifierStatus: verification.status,
          verifierVerdict: verification.verdict,
        },
      },
      opportunityCreation: opportunityCreationPolicy,
      humanReview: {
        outcome: requiresReview ? "NEEDS_REVIEW" as const : "BLOCK" as const,
        reasonCodes: requiresReview ? matchPolicyReasonCodes : ["HUMAN_REVIEW_NOT_REQUIRED"],
      },
    },
    policySnapshot: policies,
  };
  return persistStage(workflowId, "policy_evaluation", result);
}

export async function createMatchReviewCheckpoint(workflowId: string) {
  const db = getDatabase();
  const { workflow, context, feedback } = await pipelineInput(workflowId);
  if (hasStage(context, "human_review_checkpoint")) return context.human_review_checkpoint as HumanReviewCheckpoint;
  const policies = context.policy_evaluation as { requiresReview?: boolean };
  if (!policies.requiresReview) {
    return await persistStage(workflowId, "human_review_checkpoint", { required: false }) as HumanReviewCheckpoint;
  }

  const match = feedbackMatchingSchema.parse(context.matching);
  const verification = context.match_verification as MatchVerification;
  const retrieval = context.retrieval as Retrieval;
  let suggestedOpportunityId = match.candidateType === "opportunity" ? match.candidateId : null;
  if (!suggestedOpportunityId && match.candidateType === "feedback" && match.candidateId) {
    const [linkedOpportunity] = await db.select({ id: schema.opportunityFeedback.opportunityId })
      .from(schema.opportunityFeedback)
      .innerJoin(schema.opportunities, eq(schema.opportunityFeedback.opportunityId, schema.opportunities.id))
      .where(and(
        eq(schema.opportunityFeedback.organizationId, workflow.organizationId),
        eq(schema.opportunityFeedback.feedbackId, match.candidateId),
        eq(schema.opportunities.organizationId, workflow.organizationId),
      )).limit(1);
    suggestedOpportunityId = linkedOpportunity?.id ?? null;
  }
  if (!suggestedOpportunityId && match.candidateType === "decision" && match.candidateId) {
    const [decision] = await db.select({ opportunityId: schema.productDecisions.opportunityId })
      .from(schema.productDecisions)
      .where(and(
        eq(schema.productDecisions.organizationId, workflow.organizationId),
        eq(schema.productDecisions.id, match.candidateId),
      )).limit(1);
    suggestedOpportunityId = decision?.opportunityId ?? null;
  }
  const suggestedContextItemId = isProductContextMatch(match.candidateType) ? match.candidateId : null;
  const [existingOpportunity] = suggestedOpportunityId
    ? await db.select({ id: schema.opportunities.id }).from(schema.opportunities)
      .where(and(eq(schema.opportunities.organizationId, workflow.organizationId), eq(schema.opportunities.id, suggestedOpportunityId))).limit(1)
    : [];
  const [existingContextItem] = suggestedContextItemId
    ? await db.select({ id: schema.productContextItems.id }).from(schema.productContextItems)
      .where(and(eq(schema.productContextItems.organizationId, workflow.organizationId), eq(schema.productContextItems.id, suggestedContextItemId))).limit(1)
    : [];
  const runs = await db.select({ id: schema.dieRuns.id }).from(schema.dieRuns)
    .where(eq(schema.dieRuns.workflowId, workflowId)).orderBy(schema.dieRuns.createdAt);
  const supportingEvidence = retrieval.candidates.map(({ id, kind, title, text, score }) => ({ id, kind, title, text, score }));
  const uncertaintyExplanation = !retrieval.semanticAvailable
    ? `${retrieval.skippedMatcherReason ?? "Semantic retrieval was unavailable."} DIE could not make a safe automatic decision.`
    : verification.verdict === "NEEDS_REVIEW"
      ? verification.explanation
      : match.reason;

  const [created] = await db.insert(schema.dieMatchReviews).values({
    organizationId: workflow.organizationId,
    workflowId,
    feedbackId: feedback.id,
    suggestedOpportunityId: existingOpportunity?.id ?? null,
    suggestedContextItemId: existingContextItem?.id ?? null,
    suggestedCandidateType: match.candidateType,
    suggestedCandidateId: match.candidateId,
    matchConfidence: match.confidence,
    verifierResult: verification,
    uncertaintyExplanation,
    supportingEvidence,
    dieRunIds: runs.map((run) => run.id),
  }).onConflictDoNothing({ target: schema.dieMatchReviews.workflowId }).returning({ id: schema.dieMatchReviews.id });
  const reviewId = created?.id ?? (await db.select({ id: schema.dieMatchReviews.id }).from(schema.dieMatchReviews)
    .where(eq(schema.dieMatchReviews.workflowId, workflowId)).limit(1))[0]?.id;
  if (!reviewId) throw new Error("The DIE match review checkpoint could not be persisted");
  const completedStages = [
    "preprocessing", "analysis", "embedding", "retrieval", "matching", "match_verification", "opportunity.synthesis", "policy_evaluation",
  ].filter((stage) => hasStage(context, stage));
  return await persistStage(workflowId, "human_review_checkpoint", {
    required: true,
    reviewId,
    workflowId,
    feedbackId: feedback.id,
    currentStage: "human_review_checkpoint",
    sourceInputHash: typeof context.source_input_hash === "string" ? context.source_input_hash : feedbackPipelineInputHash(feedback),
    checkpointedAt: new Date().toISOString(),
    resumeAfter: "human_review_checkpoint",
    completedStages,
    completedStepStatuses: Object.fromEntries(completedStages.map((stage) => [stage, "completed" as const])),
    dieRunIds: runs.map((run) => run.id),
    analysis: context.analysis,
    embedding: context.embedding,
    retrieval,
    matching: match,
    verifier: verification,
    policyEvaluation: context.policy_evaluation,
    suggestedCandidateType: match.candidateType,
    suggestedCandidateId: match.candidateId,
    suggestedOpportunityId: existingOpportunity?.id ?? null,
    suggestedContextItemId: existingContextItem?.id ?? null,
    reviewReason: uncertaintyExplanation,
  }) as HumanReviewCheckpoint;
}

export async function prepareFeedbackReviewContinuation(workflowId: string, reviewId: string) {
  return getDatabase().transaction(async (tx) => {
    const [workflow] = await tx.select().from(schema.feedbackPipelineRuns)
      .where(eq(schema.feedbackPipelineRuns.id, workflowId)).for("update").limit(1);
    if (!workflow) throw new Error("Feedback intelligence workflow was not found");
    assertPipelineActive(workflow.status);
    if (workflow.status === "completed") return { alreadyFinished: true, workflowId, reviewId };
    const [review] = await tx.select().from(schema.dieMatchReviews).where(and(
      eq(schema.dieMatchReviews.id, reviewId),
      eq(schema.dieMatchReviews.workflowId, workflowId),
      eq(schema.dieMatchReviews.organizationId, workflow.organizationId),
    )).limit(1);
    if (!review || review.status !== "resolved") throw new Error("The human review decision is not ready to resume");
    const context = workflow.context as PipelineContext;
    const checkpoint = context.human_review_checkpoint as HumanReviewCheckpoint | undefined;
    if (
      !checkpoint?.required
      || checkpoint.reviewId !== reviewId
      || (checkpoint.workflowId && checkpoint.workflowId !== workflowId)
      || (checkpoint.feedbackId && checkpoint.feedbackId !== workflow.feedbackId)
      || !context.human_review_resolution
    ) {
      throw new Error("The persisted human review checkpoint is incomplete");
    }
    const [feedback] = await tx.select().from(schema.feedback).where(and(
      eq(schema.feedback.id, workflow.feedbackId),
      eq(schema.feedback.organizationId, workflow.organizationId),
      isNull(schema.feedback.deletedAt),
    )).limit(1);
    if (!feedback) throw new Error("Feedback was not found for this human review continuation");
    if (checkpoint.sourceInputHash && checkpoint.sourceInputHash !== feedbackPipelineInputHash(feedback)) {
      throw new Error("The human review checkpoint is stale because the feedback changed");
    }
    if (!["review_resolved", "resuming", "failed"].includes(workflow.status)) {
      throw new Error("The feedback workflow is not at a resumable human review checkpoint");
    }
    if (workflow.status !== "resuming") {
      await tx.update(schema.feedbackPipelineRuns).set({
        status: "resuming",
        currentStage: "resuming_after_human_review",
        error: null,
        context: {
          ...context,
          human_review_continuation: { reviewId, resumedAt: new Date().toISOString(), resumeAfter: checkpoint.resumeAfter },
        },
        updatedAt: new Date(),
      }).where(eq(schema.feedbackPipelineRuns.id, workflowId));
    }
    return { alreadyFinished: false, workflowId, reviewId };
  });
}

export async function commitFeedbackIntelligence(workflowId: string) {
  const db = getDatabase();
  const { workflow, context, feedback } = await pipelineInput(workflowId);
  if (context.result && typeof context.result === "object") return context.result;
  const analysis = feedbackAnalysisSchema.parse(context.analysis);
  const match = feedbackMatchingSchema.parse(context.matching);
  const verification = context.match_verification as MatchVerification;
  const independentlyVerified = verification.status === "completed" && verification.verdict === "PASS";
  const policies = context.policy_evaluation as {
    opportunityMatchAllowed: boolean; feedbackMatchAllowed: boolean; productContextMatchAllowed: boolean; automaticOpportunityCreationAllowed: boolean;
    linkedOpportunityAttachAllowed?: boolean; linkedOpportunityId?: string | null;
    minimumEvidence: number; requiresReview: boolean; policySnapshot?: Record<string, boolean | number | string>;
  };
  const synthesis = opportunitySynthesisSchema.safeParse(context["opportunity.synthesis"]);
  let opportunityId: string | undefined;
  let productContextItemId: string | undefined;
  let productContextItem: typeof schema.productContextItems.$inferSelect | undefined;
  let opportunity: { id: string; title: string; problemStatement: string; summary: string } | undefined;
  const status: "completed" | "needs_review" = policies.requiresReview ? "needs_review" : "completed";

  await db.transaction(async (tx) => {
    const [activeWorkflow] = await tx.select({ status: schema.feedbackPipelineRuns.status }).from(schema.feedbackPipelineRuns)
      .where(eq(schema.feedbackPipelineRuns.id, workflowId)).for("update").limit(1);
    if (!activeWorkflow) throw new Error("Feedback intelligence workflow was not found");
    assertPipelineActive(activeWorkflow.status);
    if (analysis.productRelevant && independentlyVerified && policies.opportunityMatchAllowed && match.candidateType === "opportunity" && match.candidateId) {
      const [existing] = await tx.select().from(schema.opportunities)
        .where(and(eq(schema.opportunities.organizationId, workflow.organizationId), eq(schema.opportunities.id, match.candidateId))).limit(1);
      if (existing) { opportunityId = existing.id; opportunity = existing; }
    } else if (analysis.productRelevant && independentlyVerified && policies.linkedOpportunityAttachAllowed && policies.linkedOpportunityId && match.candidateType === "feedback") {
      const [existing] = await tx.select().from(schema.opportunities)
        .where(and(eq(schema.opportunities.organizationId, workflow.organizationId), eq(schema.opportunities.id, policies.linkedOpportunityId))).limit(1);
      if (existing) { opportunityId = existing.id; opportunity = existing; }
    } else if (analysis.productRelevant && independentlyVerified && policies.productContextMatchAllowed && isProductContextMatch(match.candidateType) && match.candidateId) {
      const [existing] = await tx.select().from(schema.productContextItems).where(and(
        eq(schema.productContextItems.organizationId, workflow.organizationId),
        eq(schema.productContextItems.id, match.candidateId),
      )).limit(1);
      if (existing) { productContextItemId = existing.id; productContextItem = existing; }
    } else if (
      analysis.productRelevant && independentlyVerified && policies.feedbackMatchAllowed && match.candidateType === "feedback" && match.candidateId
      && synthesis.success
    ) {
      const [created] = await tx.insert(schema.opportunities).values({
        organizationId: workflow.organizationId,
        title: synthesis.data.title,
        problemStatement: synthesis.data.problemStatement,
        summary: synthesis.data.summary,
        status: "emerging",
        attentionLevel: "medium",
        inboxState: false,
        surfacedReason: null,
        firstSeenAt: feedback.occurredAt,
        lastSeenAt: feedback.occurredAt,
      }).returning();
      opportunityId = created.id;
      opportunity = created;
      await tx.insert(schema.opportunityFeedback).values({
        organizationId: workflow.organizationId, opportunityId: created.id, feedbackId: match.candidateId,
        matchConfidence: match.confidence, matchReason: match.reason,
      }).onConflictDoNothing();
    }

    const relationshipKind = opportunityId ? "opportunity" : productContextItem ? (productContextItem.type === "feature" ? "feature" : "work_item") : "none";
    const relationshipTargetId = opportunityId ?? productContextItemId ?? null;
    await tx.insert(schema.feedbackAnalyses).values({
      organizationId: workflow.organizationId,
      feedbackId: feedback.id,
      productRelevant: analysis.productRelevant,
      feedbackType: analysis.feedbackType,
      sentiment: analysis.sentiment,
      severity: analysis.severity,
      urgency: analysis.urgency,
      underlyingProblem: analysis.underlyingProblem,
      requestedOutcome: analysis.requestedOutcome,
      productArea: analysis.productArea,
      confidence: analysis.confidence,
      pmExplanation: analysis.explanation,
      relationshipKind,
      relationshipTargetId,
      relationshipConfidence: opportunityId || productContextItemId ? match.confidence : 0,
      relationshipExplanation: match.reason,
      rawAnalysis: context,
    }).onConflictDoUpdate({ target: schema.feedbackAnalyses.feedbackId, set: {
      productRelevant: analysis.productRelevant, feedbackType: analysis.feedbackType, sentiment: analysis.sentiment,
      severity: analysis.severity, urgency: analysis.urgency, underlyingProblem: analysis.underlyingProblem,
      requestedOutcome: analysis.requestedOutcome, productArea: analysis.productArea, confidence: analysis.confidence,
      pmExplanation: analysis.explanation, relationshipKind, relationshipTargetId,
      relationshipConfidence: opportunityId || productContextItemId ? match.confidence : 0, relationshipExplanation: match.reason,
      rawAnalysis: context, updatedAt: new Date(),
    } });
    if (opportunityId) await tx.insert(schema.opportunityFeedback).values({
      organizationId: workflow.organizationId, opportunityId, feedbackId: feedback.id,
      matchConfidence: match.confidence, matchReason: match.reason,
    }).onConflictDoNothing();
    if (productContextItemId) await tx.insert(schema.feedbackProductContext).values({
      organizationId: workflow.organizationId,
      feedbackId: feedback.id,
      contextItemId: productContextItemId,
      matchConfidence: match.confidence,
      matchReason: match.reason,
    }).onConflictDoNothing();
    const result = { feedbackId: feedback.id, opportunityId: opportunityId ?? null, productContextItemId: productContextItemId ?? null, status };
    const persistedPipelineStatus = status === "needs_review" ? "needs_review" : "processing";
    await tx.update(schema.feedback).set({ analysisStatus: persistedPipelineStatus, analysisError: null, updatedAt: new Date() }).where(eq(schema.feedback.id, feedback.id));
    await tx.update(schema.feedbackPipelineRuns).set({
      status: persistedPipelineStatus,
      currentStage: status === "needs_review" ? "awaiting_human_review" : "persistence",
      completedAt: null,
      error: null,
      context: { ...context, result }, updatedAt: new Date(),
    }).where(eq(schema.feedbackPipelineRuns.id, workflowId));
  });
  return { feedbackId: feedback.id, opportunityId: opportunityId ?? null, productContextItemId: productContextItemId ?? null, status, opportunity };
}

export async function refreshFeedbackOpportunity(workflowId: string) {
  const { workflow, context } = await pipelineInput(workflowId);
  if (hasStage(context, "opportunity_refresh")) return context.opportunity_refresh;
  const result = context.result as { opportunityId?: string | null; productContextItemId?: string | null } | undefined;
  if (!result?.opportunityId) {
    return persistStage(workflowId, "opportunity_refresh", { refreshed: false, reason: "no_opportunity" });
  }
  const policies = context.policy_evaluation as { policySnapshot?: Record<string, boolean | number | string> };
  // An older workflow may predate the snapshot; the registry supplies the same value it would have held.
  await refreshOpportunity(workflow.organizationId, result.opportunityId, policyNumber(policies.policySnapshot ?? {}, "inbox.pm_review_confidence"));
  return persistStage(workflowId, "opportunity_refresh", { refreshed: true, opportunityId: result.opportunityId });
}

export async function projectFeedbackGraph(workflowId: string, stage: "graph_projection" | "review_graph_projection" = "graph_projection") {
  const { workflow, context, feedback } = await pipelineInput(workflowId);
  if (hasStage(context, stage)) return context[stage];
  const analysis = feedbackAnalysisSchema.parse(context.analysis);
  const embedding = context.embedding as { available?: boolean; message?: string; reason?: string } | undefined;
  if (analysis.productRelevant && !embedding?.available) {
    return persistStage(workflowId, stage, {
      projected: false,
      status: "failed",
      reason: embedding?.reason ?? "EMBEDDING_FAILED",
      message: embedding?.message ?? "Canonical feedback and analysis are saved; semantic indexing can be retried.",
    });
  }
  try {
    const projection = await syncFeedbackSemanticState({ organizationId: workflow.organizationId, feedbackId: feedback.id });
    return persistStage(workflowId, stage, projection);
  } catch (error) {
    const safe = safeSemanticIndexError(error, "projection");
    return persistStage(workflowId, stage, {
      projected: false,
      status: "failed",
      reason: safe.code,
      message: safe.message,
    });
  }
}

export async function finishFeedbackPipeline(workflowId: string) {
  return getDatabase().transaction(async (tx) => {
    const [record] = await tx.select().from(schema.feedbackPipelineRuns)
      .where(eq(schema.feedbackPipelineRuns.id, workflowId)).for("update").limit(1);
    if (!record) throw new Error("Feedback intelligence workflow was not found");
    if (record.status === "cancelled") return (record.context as PipelineContext).result;
    await tx.update(schema.feedbackPipelineRuns).set({
      status: "completed", currentStage: "completed", completedAt: new Date(), error: null, updatedAt: new Date(),
    }).where(eq(schema.feedbackPipelineRuns.id, workflowId));
    await tx.update(schema.feedback).set({ analysisStatus: "completed", analysisError: null, updatedAt: new Date() })
      .where(and(eq(schema.feedback.id, record.feedbackId), and(eq(schema.feedback.organizationId, record.organizationId), isNull(schema.feedback.deletedAt))));
    return (record.context as PipelineContext).result;
  });
}

export async function failFeedbackPipeline(workflowId: string, error: unknown) {
  const safeError = message(error).slice(0, 4_000);
  await getDatabase().transaction(async (tx) => {
    const [record] = await tx.select().from(schema.feedbackPipelineRuns)
      .where(eq(schema.feedbackPipelineRuns.id, workflowId)).for("update").limit(1);
    if (!record) throw new Error("Feedback intelligence workflow was not found");
    if (record.status === "cancelled") return;
    await tx.update(schema.feedbackPipelineRuns).set({ status: "failed", error: safeError, updatedAt: new Date() })
      .where(eq(schema.feedbackPipelineRuns.id, workflowId));
    await tx.update(schema.feedback).set({ analysisStatus: "failed", analysisError: safeError, updatedAt: new Date() })
      .where(and(eq(schema.feedback.id, record.feedbackId), and(eq(schema.feedback.organizationId, record.organizationId), isNull(schema.feedback.deletedAt))));
  });
}
