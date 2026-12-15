import { getDatabase, schema } from "@happymorse/database";
import { loadPolicies, policyNumber } from "@happymorse/die";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { buildDecisionCards, type EvidenceFit, type SimilarOpportunityPair } from "./decision-cards";
import { matchReviewPolicy, matchReviewRecommendation } from "./review-policy";
import { opportunityHeadline } from "./impact";
import { demandOutpacesPlanning, describePlanning, planningFromMetadata } from "./work-planning";
import type {
  ArtifactView,
  DecisionView,
  DeliveryStatusView,
  DieMatchReviewView,
  FeedbackView,
  OpportunityView,
  ProductContextItemView,
  SemanticIndexView,
  WorkspaceSnapshot,
} from "./contracts";
import { listSemanticIndexStates } from "./semantic-index";

function contextIdentifier(item: typeof schema.productContextItems.$inferSelect) {
  return typeof item.metadata.identifier === "string" ? item.metadata.identifier : null;
}

function iso(value: Date | null) {
  return value ? value.toISOString() : null;
}

function semanticView(state: typeof schema.graphProjectionStates.$inferSelect | undefined): SemanticIndexView {
  const semanticStatus: SemanticIndexView["semanticStatus"] = state?.status === "indexed" || state?.status === "failed" ? state.status : "pending";
  return {
    semanticStatus,
    semanticError: state?.lastError ?? null,
    semanticUpdatedAt: iso(state?.updatedAt ?? null),
    semanticLastAttemptAt: iso(state?.lastAttemptedAt ?? null),
    semanticIndexedAt: iso(state?.indexedAt ?? null),
    semanticContentHash: state?.contentHash ?? null,
  };
}

// Pairs of problems whose customer evidence is nearly identical: candidates for "Combine?".
async function similarOpportunityPairs(organizationId: string, threshold: number): Promise<SimilarOpportunityPair[]> {
  try {
    const result = await getDatabase().execute(sql`
      SELECT a.opportunity_id AS left_id, b.opportunity_id AS right_id, 1 - (a.embedding_vector <=> b.embedding_vector) AS similarity
      FROM opportunity_embeddings a
      JOIN opportunity_embeddings b ON b.organization_id = a.organization_id AND a.opportunity_id < b.opportunity_id AND b.dimensions = a.dimensions
      WHERE a.organization_id = ${organizationId} AND a.embedding_vector IS NOT NULL AND b.embedding_vector IS NOT NULL
        AND 1 - (a.embedding_vector <=> b.embedding_vector) >= ${threshold}
      LIMIT 200`);
    return result.rows.map((row) => ({ leftId: String(row.left_id), rightId: String(row.right_id), similarity: Number(row.similarity) }));
  } catch {
    return [];
  }
}

// How well each report fits the problem it belongs to: low outliers are candidates for "Separate it?".
async function opportunityEvidenceFit(organizationId: string): Promise<EvidenceFit[]> {
  try {
    const result = await getDatabase().execute(sql`
      SELECT ofb.opportunity_id, ofb.feedback_id, 1 - (fe.embedding_vector <=> oe.embedding_vector) AS similarity
      FROM opportunity_feedback ofb
      JOIN feedback f ON f.id = ofb.feedback_id AND f.deleted_at IS NULL
      JOIN feedback_embeddings fe ON fe.feedback_id = ofb.feedback_id
      JOIN opportunity_embeddings oe ON oe.opportunity_id = ofb.opportunity_id AND oe.dimensions = fe.dimensions
      WHERE ofb.organization_id = ${organizationId} AND fe.embedding_vector IS NOT NULL AND oe.embedding_vector IS NOT NULL`);
    return result.rows.map((row) => ({ opportunityId: String(row.opportunity_id), feedbackId: String(row.feedback_id), similarity: Number(row.similarity) }));
  } catch {
    return [];
  }
}

type PublicationRow = typeof schema.externalPublications.$inferSelect;

async function createdTicketPublications(organizationId: string): Promise<PublicationRow[]> {
  try {
    return await getDatabase().select().from(schema.externalPublications).where(and(
      eq(schema.externalPublications.organizationId, organizationId),
      eq(schema.externalPublications.status, "created"),
      inArray(schema.externalPublications.provider, ["linear", "jira"]),
    ));
  } catch {
    // Before migration 0017 nothing has been sent yet.
    return [];
  }
}

// Rolls ticket states up per problem and tool: the parent ticket's status wins unless children are still open.
function deliveryStatus(rows: PublicationRow[]): DeliveryStatusView[] {
  const byProvider = new Map<string, PublicationRow[]>();
  for (const row of rows) byProvider.set(row.provider, [...(byProvider.get(row.provider) ?? []), row]);
  return [...byProvider.entries()].map(([provider, items]) => {
    type StateType = NonNullable<DeliveryStatusView["parent"]>["stateType"];
    const stateOf = (row: PublicationRow) => (row.metadata.state as { name?: string; type?: StateType } | undefined) ?? {};
    const tickets = { total: items.length, done: 0, inProgress: 0, notStarted: 0, canceled: 0 };
    for (const item of items) {
      const type = stateOf(item).type;
      if (type === "completed") tickets.done += 1;
      else if (type === "canceled" || type === "deleted") tickets.canceled += 1;
      else if (type === "started") tickets.inProgress += 1;
      else tickets.notStarted += 1;
    }
    const parentRow = items.find((item) => item.itemKey === "parent") ?? null;
    const parentType = parentRow ? stateOf(parentRow).type : undefined;
    const open = tickets.inProgress + tickets.notStarted;
    const overall: DeliveryStatusView["overall"] = parentType === "canceled" || parentType === "deleted" || (tickets.canceled === tickets.total)
      ? "canceled"
      : (parentType === "completed" || !parentRow) && open === 0 ? "done"
        : tickets.inProgress > 0 || tickets.done > 0 || parentType === "started" || parentType === "completed" ? "in_progress" : "not_started";
    return {
      provider: provider as DeliveryStatusView["provider"],
      parent: parentRow ? {
        title: parentRow.title, key: parentRow.externalKey, url: parentRow.url,
        stateName: stateOf(parentRow).name ?? null, stateType: parentType ?? null,
      } : null,
      tickets,
      overall,
      updatedAt: items.map((item) => item.updatedAt.toISOString()).sort().at(-1)!,
    };
  });
}

async function decisionCardDismissals(organizationId: string) {
  try {
    const rows = await getDatabase().select({ cardId: schema.decisionCardDismissals.cardId, fingerprint: schema.decisionCardDismissals.fingerprint })
      .from(schema.decisionCardDismissals).where(eq(schema.decisionCardDismissals.organizationId, organizationId));
    return new Map(rows.map((row) => [row.cardId, row.fingerprint]));
  } catch {
    // Before migration 0016 is applied there is nothing dismissed yet.
    return new Map<string, string>();
  }
}

export async function getWorkspaceSnapshot(organizationId: string): Promise<WorkspaceSnapshot> {
  const db = getDatabase();
  const semanticStates = await listSemanticIndexStates(organizationId);
  const semanticState = new Map(semanticStates.map((state) => [`${state.entityType}:${state.entityId}`, state]));

  const feedbackRows = await db
    .select({
      feedback: schema.feedback,
      analysis: schema.feedbackAnalyses,
      opportunityId: schema.opportunities.id,
      opportunityTitle: schema.opportunities.title,
      opportunityInboxState: schema.opportunities.inboxState,
      account: schema.customerAccounts,
      sourceDocument: { id: schema.sourceDocuments.id, title: schema.sourceDocuments.title, url: schema.sourceDocuments.url, provider: schema.sourceDocuments.provider },
    })
    .from(schema.feedback)
    .leftJoin(schema.feedbackAnalyses, eq(schema.feedbackAnalyses.feedbackId, schema.feedback.id))
    .leftJoin(schema.opportunityFeedback, and(eq(schema.opportunityFeedback.feedbackId, schema.feedback.id), isNull(schema.feedback.deletedAt)))
    .leftJoin(schema.opportunities, eq(schema.opportunityFeedback.opportunityId, schema.opportunities.id))
    .leftJoin(schema.customerAccounts, eq(schema.customerAccounts.id, schema.feedback.accountId))
    .leftJoin(schema.sourceDocuments, eq(schema.sourceDocuments.id, schema.feedback.sourceDocumentId))
    .where(and(eq(schema.feedback.organizationId, organizationId), isNull(schema.feedback.deletedAt)))
    .orderBy(desc(schema.feedback.occurredAt), desc(schema.feedback.createdAt));

  const feedbackContextRows = await db.select({
    feedbackId: schema.feedbackProductContext.feedbackId,
    matchConfidence: schema.feedbackProductContext.matchConfidence,
    matchReason: schema.feedbackProductContext.matchReason,
    item: schema.productContextItems,
    areaName: schema.productAreas.name,
  }).from(schema.feedbackProductContext)
    .innerJoin(schema.feedback, and(eq(schema.feedbackProductContext.feedbackId, schema.feedback.id), isNull(schema.feedback.deletedAt)))
    .innerJoin(schema.productContextItems, eq(schema.feedbackProductContext.contextItemId, schema.productContextItems.id))
    .leftJoin(schema.productAreas, eq(schema.productContextItems.productAreaId, schema.productAreas.id))
    .where(eq(schema.feedbackProductContext.organizationId, organizationId));
  const opportunityContextRows = await db.select({
    opportunityId: schema.opportunityProductContext.opportunityId,
    item: schema.productContextItems,
    areaName: schema.productAreas.name,
  }).from(schema.opportunityProductContext)
    .innerJoin(schema.productContextItems, eq(schema.opportunityProductContext.contextItemId, schema.productContextItems.id))
    .leftJoin(schema.productAreas, eq(schema.productContextItems.productAreaId, schema.productAreas.id))
    .where(eq(schema.opportunityProductContext.organizationId, organizationId));

  const feedbackViews: FeedbackView[] = feedbackRows.map((row) => {
    const indexing = semanticState.get(`feedback:${row.feedback.id}`);
    return {
    id: row.feedback.id,
    feedbackText: row.feedback.feedbackText,
    customerName: row.feedback.customerName,
    company: row.feedback.company,
    source: row.feedback.source,
    occurredAt: row.feedback.occurredAt.toISOString(),
    customerValue: row.feedback.customerValue,
    notes: row.feedback.notes,
    intakeMethod: row.feedback.intakeMethod,
    analysisStatus: row.feedback.analysisStatus,
    analysisError: row.feedback.analysisError,
    ...semanticView(indexing),
    analysis: row.analysis ? {
      productRelevant: row.analysis.productRelevant,
      feedbackType: row.analysis.feedbackType,
      sentiment: row.analysis.sentiment,
      severity: row.analysis.severity,
      urgency: row.analysis.urgency,
      underlyingProblem: row.analysis.underlyingProblem,
      requestedOutcome: row.analysis.requestedOutcome,
      productArea: row.analysis.productArea,
      confidence: row.analysis.confidence,
      pmExplanation: row.analysis.pmExplanation,
      relationshipExplanation: row.analysis.relationshipExplanation,
    } : null,
    opportunity: row.opportunityId && row.opportunityTitle
      ? { id: row.opportunityId, title: row.opportunityTitle, inboxState: row.opportunityInboxState ?? false }
      : null,
    attentionDismissedAt: iso(row.feedback.attentionDismissedAt),
    sourceDocument: row.sourceDocument?.id ? { id: row.sourceDocument.id, title: row.sourceDocument.title, url: row.sourceDocument.url, provider: row.sourceDocument.provider } : null,
    account: row.account ? { id: row.account.id, name: row.account.name, arr: row.account.arr, currency: row.account.currency, segment: row.account.segment, plan: row.account.plan } : null,
    matchedContext: feedbackContextRows.filter((item) => item.feedbackId === row.feedback.id).map((item) => ({
      id: item.item.id,
      title: item.item.title,
      type: item.item.type as FeedbackView["matchedContext"][number]["type"],
      status: item.item.status,
      productArea: item.areaName,
      source: item.item.source,
      identifier: contextIdentifier(item.item),
      url: item.item.url,
      matchConfidence: item.matchConfidence,
      matchReason: item.matchReason,
    })),
    relevantMemory: [],
  };
  });

  const opportunityRows = await db
    .select()
    .from(schema.opportunities)
    .where(eq(schema.opportunities.organizationId, organizationId))
    .orderBy(desc(schema.opportunities.inboxState), desc(schema.opportunities.lastSeenAt));

  const reviewRows = await db
    .select({
      review: schema.dieMatchReviews,
      workflowContext: schema.feedbackPipelineRuns.context,
      feedback: schema.feedback,
      opportunityId: schema.opportunities.id,
      opportunityTitle: schema.opportunities.title,
      opportunityProblem: schema.opportunities.problemStatement,
      contextId: schema.productContextItems.id,
      contextTitle: schema.productContextItems.title,
      contextDescription: schema.productContextItems.description,
      contextType: schema.productContextItems.type,
      contextStatus: schema.productContextItems.status,
      contextArea: schema.productAreas.name,
      contextSource: schema.productContextItems.source,
      contextMetadata: schema.productContextItems.metadata,
      contextUrl: schema.productContextItems.url,
    })
    .from(schema.dieMatchReviews)
    .innerJoin(schema.feedbackPipelineRuns, eq(schema.dieMatchReviews.workflowId, schema.feedbackPipelineRuns.id))
    .innerJoin(schema.feedback, and(eq(schema.dieMatchReviews.feedbackId, schema.feedback.id), isNull(schema.feedback.deletedAt)))
    .leftJoin(schema.opportunities, eq(schema.dieMatchReviews.suggestedOpportunityId, schema.opportunities.id))
    .leftJoin(schema.productContextItems, eq(schema.dieMatchReviews.suggestedContextItemId, schema.productContextItems.id))
    .leftJoin(schema.productAreas, eq(schema.productContextItems.productAreaId, schema.productAreas.id))
    .where(and(
      eq(schema.dieMatchReviews.organizationId, organizationId),
      eq(schema.dieMatchReviews.status, "pending"),
      eq(schema.feedbackPipelineRuns.status, "needs_review"),
    ))
    .orderBy(desc(schema.dieMatchReviews.createdAt));

  const suggestedFeedbackIds = [...new Set(reviewRows
    .filter((row) => row.review.suggestedCandidateType === "feedback" && row.review.suggestedCandidateId)
    .map((row) => row.review.suggestedCandidateId!))];
  const suggestedFeedbackRows = suggestedFeedbackIds.length ? await db.select({
    id: schema.feedback.id,
    feedbackText: schema.feedback.feedbackText,
    customerName: schema.feedback.customerName,
    company: schema.feedback.company,
    underlyingProblem: schema.feedbackAnalyses.underlyingProblem,
    opportunityId: schema.opportunities.id,
    opportunityTitle: schema.opportunities.title,
  }).from(schema.feedback)
    .leftJoin(schema.feedbackAnalyses, eq(schema.feedbackAnalyses.feedbackId, schema.feedback.id))
    .leftJoin(schema.opportunityFeedback, eq(schema.opportunityFeedback.feedbackId, schema.feedback.id))
    .leftJoin(schema.opportunities, eq(schema.opportunityFeedback.opportunityId, schema.opportunities.id))
    .where(and(eq(schema.feedback.organizationId, organizationId), isNull(schema.feedback.deletedAt), inArray(schema.feedback.id, suggestedFeedbackIds))) : [];
  const suggestedFeedbackById = new Map(suggestedFeedbackRows.map((row) => [row.id, row]));

  const matchReviews: DieMatchReviewView[] = reviewRows.map((row) => ({
    id: row.review.id,
    workflowId: row.review.workflowId,
    // Reviews are grouped by the record they might belong to, so a PM sorts them in one action.
    ...(() => {
      const linkedFeedback = row.review.suggestedCandidateType === "feedback" && row.review.suggestedCandidateId ? suggestedFeedbackById.get(row.review.suggestedCandidateId) : undefined;
      if (row.opportunityId && row.opportunityTitle) return { groupKey: `opportunity:${row.opportunityId}`, groupLabel: row.opportunityTitle };
      if (row.contextId && row.contextTitle) return { groupKey: `work:${row.contextId}`, groupLabel: row.contextTitle };
      if (linkedFeedback?.opportunityId && linkedFeedback.opportunityTitle) return { groupKey: `opportunity:${linkedFeedback.opportunityId}`, groupLabel: linkedFeedback.opportunityTitle };
      if (linkedFeedback) return { groupKey: `feedback:${linkedFeedback.id}`, groupLabel: linkedFeedback.underlyingProblem || `Feedback from ${linkedFeedback.company}` };
      return { groupKey: "unmatched", groupLabel: "No existing record found" };
    })(),
    feedback: {
      id: row.feedback.id,
      feedbackText: row.feedback.feedbackText,
      customerName: row.feedback.customerName,
      company: row.feedback.company,
      source: row.feedback.source,
      occurredAt: row.feedback.occurredAt.toISOString(),
    },
    suggestedOpportunity: row.opportunityId && row.opportunityTitle && row.opportunityProblem
      ? { id: row.opportunityId, title: row.opportunityTitle, problemStatement: row.opportunityProblem }
      : null,
    suggestedContext: row.contextId && row.contextTitle && row.contextDescription && row.contextType && row.contextStatus
      ? {
          id: row.contextId,
          title: row.contextTitle,
          description: row.contextDescription,
          type: row.contextType as ProductContextItemView["type"],
          status: row.contextStatus,
          productArea: row.contextArea,
          source: row.contextSource ?? "manual",
          identifier: typeof row.contextMetadata?.identifier === "string" ? row.contextMetadata.identifier : null,
          url: row.contextUrl,
        }
      : null,
    suggestedFeedback: row.review.suggestedCandidateType === "feedback" && row.review.suggestedCandidateId
      ? (() => {
          const item = suggestedFeedbackById.get(row.review.suggestedCandidateId!);
          return item ? {
            id: item.id, feedbackText: item.feedbackText, customerName: item.customerName, company: item.company,
            underlyingProblem: item.underlyingProblem, opportunityId: item.opportunityId, opportunityTitle: item.opportunityTitle,
          } : null;
        })()
      : null,
    relevantDecisions: [],
    suggestedCandidateType: row.review.suggestedCandidateType,
    suggestedCandidateId: row.review.suggestedCandidateId,
    matchConfidence: row.review.matchConfidence,
    // The pipeline already decided, deterministically, why this needed a human. The inbox reads that
    // outcome rather than judging the confidence number again.
    recommendation: matchReviewRecommendation(matchReviewPolicy(row.workflowContext)),
    retrievalUnavailable: ((row.workflowContext as Record<string, unknown>).retrieval as { semanticAvailable?: boolean } | undefined)?.semanticAvailable === false,
    verifierResult: {
      status: typeof row.review.verifierResult.status === "string" ? row.review.verifierResult.status : undefined,
      verdict: typeof row.review.verifierResult.verdict === "string" ? row.review.verifierResult.verdict : undefined,
      confidence: typeof row.review.verifierResult.confidence === "number" ? row.review.verifierResult.confidence : undefined,
      explanation: typeof row.review.verifierResult.explanation === "string" ? row.review.verifierResult.explanation : undefined,
      conflictingEvidence: Array.isArray(row.review.verifierResult.conflictingEvidence)
        ? row.review.verifierResult.conflictingEvidence.filter((item): item is string => typeof item === "string")
        : undefined,
    },
    uncertaintyExplanation: row.review.uncertaintyExplanation,
    supportingEvidence: row.review.supportingEvidence,
    createdAt: row.review.createdAt.toISOString(),
  }));

  const evidenceRows = await db
    .select({
      opportunityId: schema.opportunityFeedback.opportunityId,
      id: schema.feedback.id,
      customerName: schema.feedback.customerName,
      company: schema.feedback.company,
      feedbackText: schema.feedback.feedbackText,
      occurredAt: schema.feedback.occurredAt,
      linkedAt: schema.opportunityFeedback.createdAt,
      arr: schema.customerAccounts.arr,
      currency: schema.customerAccounts.currency,
      segment: schema.customerAccounts.segment,
      severity: schema.feedbackAnalyses.severity,
      urgency: schema.feedbackAnalyses.urgency,
    })
    .from(schema.opportunityFeedback)
    .innerJoin(schema.feedback, and(eq(schema.opportunityFeedback.feedbackId, schema.feedback.id), isNull(schema.feedback.deletedAt)))
    .leftJoin(schema.customerAccounts, eq(schema.customerAccounts.id, schema.feedback.accountId))
    .leftJoin(schema.feedbackAnalyses, eq(schema.feedbackAnalyses.feedbackId, schema.feedback.id))
    .where(eq(schema.opportunityFeedback.organizationId, organizationId))
    .orderBy(desc(schema.feedback.occurredAt));

  const decisionRows = await db
    .select({
      decision: schema.productDecisions,
      opportunityTitle: schema.opportunities.title,
    })
    .from(schema.productDecisions)
    .innerJoin(schema.opportunities, eq(schema.productDecisions.opportunityId, schema.opportunities.id))
    .where(and(
      eq(schema.productDecisions.organizationId, organizationId),
      eq(schema.opportunities.organizationId, organizationId),
    ))
    .orderBy(desc(schema.productDecisions.createdAt));

  const opportunityById = new Map(opportunityRows.map((opportunity) => [opportunity.id, opportunity]));
  const decisions: DecisionView[] = decisionRows.map(({ decision, opportunityTitle }) => ({
    ...semanticView(semanticState.get(`decision:${decision.id}`)),
    semanticStatus: "indexed" as const,
    id: decision.id,
    opportunityId: decision.opportunityId,
    opportunityTitle,
    mergedInto: (() => {
      const mergedId = opportunityById.get(decision.opportunityId)?.mergedIntoOpportunityId;
      const target = mergedId ? opportunityById.get(mergedId) : undefined;
      return target ? { id: target.id, title: target.title } : null;
    })(),
    decision: decision.decision,
    decisionMakerName: decision.decisionMakerName,
    rationale: decision.rationale,
    reconsiderationType: decision.reconsiderationType,
    reconsiderationThreshold: decision.reconsiderationThreshold,
    reconsiderationDate: iso(decision.reconsiderationDate),
    reconsiderationCondition: decision.reconsiderationCondition,
    evidenceSnapshot: decision.evidenceSnapshot,
    needsReview: decision.needsReview,
    reviewReason: decision.reviewReason,
    createdAt: decision.createdAt.toISOString(),
  }));

  // Show the PM prior decisions on anything the review touches, so earlier reasoning informs this one.
  for (const review of matchReviews) {
    const opportunityIds = new Set([review.suggestedOpportunity?.id, review.suggestedFeedback?.opportunityId].filter(Boolean));
    const decisionIds = new Set([
      ...(review.suggestedCandidateType === "decision" && review.suggestedCandidateId ? [review.suggestedCandidateId] : []),
      ...review.supportingEvidence.filter((item) => item.kind === "decision").map((item) => item.id),
    ]);
    review.relevantDecisions = decisions
      .filter((decision) => opportunityIds.has(decision.opportunityId) || decisionIds.has(decision.id))
      .slice(0, 3)
      .map((decision) => ({
        id: decision.id,
        opportunityId: decision.opportunityId,
        opportunityTitle: decision.opportunityTitle,
        decision: decision.decision,
        rationale: decision.rationale,
        reconsiderationCondition: decision.reconsiderationCondition,
        createdAt: decision.createdAt,
      }));
  }

  for (const item of feedbackViews) {
    if (!item.opportunity) continue;
    item.relevantMemory = decisions.filter((decision) => decision.opportunityId === item.opportunity!.id).slice(0, 3).map((decision) => ({
      id: decision.id,
      opportunityTitle: decision.opportunityTitle,
      decision: decision.decision,
      rationale: decision.rationale,
      createdAt: decision.createdAt,
    }));
  }

  // Tickets sent from a problem or from one of its documents both count toward that problem's delivery.
  const [ticketPublications, artifactOwners] = await Promise.all([
    createdTicketPublications(organizationId),
    db.select({ id: schema.artifacts.id, opportunityId: schema.artifacts.opportunityId }).from(schema.artifacts).where(eq(schema.artifacts.organizationId, organizationId)),
  ]);
  const artifactOpportunity = new Map(artifactOwners.map((row) => [row.id, row.opportunityId]));
  const publicationsByOpportunity = new Map<string, PublicationRow[]>();
  for (const row of ticketPublications) {
    const opportunityId = row.entityType === "opportunity" ? row.entityId : artifactOpportunity.get(row.entityId);
    if (opportunityId) publicationsByOpportunity.set(opportunityId, [...(publicationsByOpportunity.get(opportunityId) ?? []), row]);
  }

  const allOpportunities: OpportunityView[] = opportunityRows.map((opportunity) => {
    const opportunityEvidence = evidenceRows.filter((row) => row.opportunityId === opportunity.id);
    const supportingFeedback = opportunityEvidence
      .map((row) => ({
        id: row.id,
        customerName: row.customerName,
        company: row.company,
        feedbackText: row.feedbackText,
        occurredAt: row.occurredAt.toISOString(),
        arr: row.arr,
        segment: row.segment,
        severity: row.severity,
        urgency: row.urgency,
      }));
    // Decisions on Opportunities merged into this one remain part of its memory.
    const mergedSourceIds = new Set(opportunityRows.filter((row) => row.mergedIntoOpportunityId === opportunity.id).map((row) => row.id));
    const latestDecision = decisions.find((decision) => decision.opportunityId === opportunity.id || mergedSourceIds.has(decision.opportunityId)) ?? null;
    const related = [...new Map([
      ...opportunityContextRows.filter((context) => context.opportunityId === opportunity.id),
      ...feedbackContextRows.filter((context) => supportingFeedback.some((feedback) => feedback.id === context.feedbackId)),
    ].map((context) => [context.item.id, context])).values()];
    const primaryWork = related.find((context) => context.item.type !== "feature") ?? related[0];
    const primaryPlanning = primaryWork ? planningFromMetadata(primaryWork.item.metadata) : null;
    const primaryPlanningSummary = primaryPlanning ? describePlanning(primaryPlanning).summary : null;
    const primaryCompleted = primaryWork ? (primaryWork.item.metadata.state as { type?: string } | undefined)?.type === "completed" || /^(done|completed|shipped|released)$/i.test(primaryWork.item.status) : false;
    const currency = opportunityEvidence.find((row) => row.currency)?.currency ?? null;
    const factors = opportunity.impactFactors;
    return {
      ...semanticView(semanticState.get(`opportunity:${opportunity.id}`)),
      id: opportunity.id,
      title: opportunity.title,
      problemStatement: opportunity.problemStatement,
      summary: opportunity.summary,
      status: opportunity.status,
      attentionLevel: opportunity.attentionLevel,
      inboxState: opportunity.inboxState,
      surfacedReason: opportunity.surfacedReason,
      firstSeenAt: opportunity.firstSeenAt.toISOString(),
      lastSeenAt: opportunity.lastSeenAt.toISOString(),
      createdAt: opportunity.createdAt.toISOString(),
      impactScore: opportunity.impactScore,
      impact: {
        explanation: factors.explanation ?? [],
        components: factors.components ?? {},
        segments: factors.segments ?? {},
        recentEvidence: factors.recentEvidence ?? 0,
        previousEvidence: factors.previousEvidence ?? 0,
        daysSinceLastEvidence: factors.daysSinceLastEvidence ?? 0,
      },
      trend: (["new", "growing", "steady", "cooling"].includes(opportunity.trend) ? opportunity.trend : "steady") as OpportunityView["trend"],
      totalArr: opportunity.totalArr,
      currency,
      origin: opportunity.origin,
      headline: opportunityHeadline({
        title: opportunity.title,
        accountCount: new Set(supportingFeedback.map((item) => item.company.trim().toLowerCase())).size,
        totalArr: opportunity.totalArr,
        currency,
        trend: opportunity.trend,
        linkedWork: primaryWork ? { title: primaryWork.item.title, status: primaryWork.item.status, source: primaryWork.item.source, identifier: contextIdentifier(primaryWork.item), planningSummary: primaryPlanningSummary } : null,
      }),
      linkedWork: primaryWork ? {
        id: primaryWork.item.id, title: primaryWork.item.title, status: primaryWork.item.status, source: primaryWork.item.source,
        identifier: contextIdentifier(primaryWork.item), url: primaryWork.item.url, planningSummary: primaryPlanningSummary,
      } : null,
      planningGap: demandOutpacesPlanning({ planning: primaryPlanning, impactScore: opportunity.impactScore, completed: primaryCompleted }),
      delivery: deliveryStatus([...(publicationsByOpportunity.get(opportunity.id) ?? []), ...opportunityRows.filter((row) => row.mergedIntoOpportunityId === opportunity.id).flatMap((row) => publicationsByOpportunity.get(row.id) ?? [])]),
      feedbackCount: supportingFeedback.length,
      affectedAccounts: [...new Set(supportingFeedback.map((item) => item.company).filter(Boolean))],
      supportingFeedback,
      latestDecision: latestDecision ? {
        decision: latestDecision.decision,
        createdAt: latestDecision.createdAt,
        rationale: latestDecision.rationale,
        decisionMakerName: latestDecision.decisionMakerName,
        reconsiderationCondition: latestDecision.reconsiderationCondition,
        needsReview: latestDecision.needsReview,
      } : null,
      relatedContext: related.map((context) => ({
        id: context.item.id,
        title: context.item.title,
        type: context.item.type as OpportunityView["relatedContext"][number]["type"],
        status: context.item.status,
        productArea: context.areaName,
        source: context.item.source,
        url: context.item.url,
        identifier: contextIdentifier(context.item),
      })),
    };
  });

  // An Opportunity whose evidence was all deleted no longer represents a customer problem. It stays in
  // PostgreSQL (decisions keep their evidence snapshots) but is hidden unless a decision references it.
  const mergedIds = new Set(opportunityRows.filter((row) => row.mergedIntoOpportunityId).map((row) => row.id));
  const opportunities = allOpportunities
    .filter((opportunity) => !mergedIds.has(opportunity.id) && (opportunity.feedbackCount > 0 || opportunity.latestDecision))
    // Ranked by impact; decided Opportunities follow undecided ones of similar impact.
    .sort((left, right) => right.impactScore - left.impactScore);

  const areaRows = await db.select().from(schema.productAreas)
    .where(eq(schema.productAreas.organizationId, organizationId)).orderBy(schema.productAreas.name);
  const contextRows = await db.select({ item: schema.productContextItems, area: schema.productAreas })
    .from(schema.productContextItems)
    .leftJoin(schema.productAreas, eq(schema.productContextItems.productAreaId, schema.productAreas.id))
    .where(eq(schema.productContextItems.organizationId, organizationId))
    .orderBy(desc(schema.productContextItems.updatedAt));
  const productContext: ProductContextItemView[] = contextRows.map(({ item, area }) => {
    const evidence = feedbackContextRows.filter((row) => row.item.id === item.id);
    const feedbackIds = new Set(evidence.map((row) => row.feedbackId));
    const linkedFeedback = feedbackViews.filter((feedback) => feedbackIds.has(feedback.id));
    const affectedAccounts = [...new Set(linkedFeedback.map((feedback) => feedback.company))];
    const accountArr = new Map<string, number>();
    for (const feedback of linkedFeedback) accountArr.set(feedback.account?.id ?? feedback.company.toLowerCase(), feedback.account?.arr ?? 0);
    const state = item.metadata.state as { type?: string } | undefined;
    const completed = state?.type === "completed" || /^(done|completed|shipped|released)$/i.test(item.status);
    const completedAt = completed ? (item.sourceUpdatedAt ?? item.updatedAt) : null;
    const pushed = item.metadata.happymorseEvidence as { pushedAt?: string; feedbackCount?: number } | undefined;
    const demand: ProductContextItemView["demand"] = {
      accountCount: affectedAccounts.length,
      totalArr: [...accountArr.values()].reduce((sum, value) => sum + value, 0),
      currency: linkedFeedback.find((feedback) => feedback.account?.currency)?.account?.currency ?? null,
      lastEvidenceAt: linkedFeedback.map((feedback) => feedback.occurredAt).sort().at(-1) ?? null,
      identifier: contextIdentifier(item),
      completed,
      // Demand that arrives after work is marked done may be a regression or an unmet need.
      newDemandSinceCompletion: completedAt ? linkedFeedback.filter((feedback) => new Date(feedback.occurredAt) > completedAt).length : 0,
      pushedAt: pushed?.pushedAt ?? null,
      pushedFeedbackCount: pushed?.feedbackCount ?? null,
      evidenceChangedSincePush: Boolean(pushed?.pushedAt) && (pushed?.feedbackCount ?? 0) !== linkedFeedback.length,
    };
    const indexing = semanticState.get(`product_context:${item.id}`);
    const planning = planningFromMetadata(item.metadata);
    const semanticStatus = item.processingStatus === "pending" || item.processingStatus === "processing"
      ? "pending"
      : item.processingStatus === "failed"
        ? "failed"
        : indexing?.status === "failed" ? "failed" : indexing?.status === "pending" ? "pending" : "indexed";
    return {
      id: item.id,
      type: item.type as ProductContextItemView["type"],
      title: item.title,
      description: item.description,
      status: item.status,
      productArea: area ? { ...semanticView(semanticState.get(`product_area:${area.id}`)), id: area.id, name: area.name, description: area.description } : null,
      source: item.source,
      externalId: item.externalId,
      url: item.url,
      sourceCreatedAt: iso(item.sourceCreatedAt),
      sourceUpdatedAt: iso(item.sourceUpdatedAt),
      processingStatus: semanticStatus === "indexed" ? "complete" : semanticStatus,
      processingError: indexing?.lastError ?? item.processingError,
      semanticStatus,
      semanticError: indexing?.lastError ?? item.processingError,
      semanticUpdatedAt: iso(indexing?.updatedAt ?? item.updatedAt),
      semanticLastAttemptAt: iso(indexing?.lastAttemptedAt ?? null),
      semanticIndexedAt: iso(indexing?.indexedAt ?? null),
      semanticContentHash: indexing?.contentHash ?? null,
      feedbackCount: feedbackIds.size,
      affectedAccounts,
      demand,
      planning,
      planningSummary: planning ? describePlanning(planning).summary : null,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    };
  });

  const artifactRows = await db
    .select({ artifact: schema.artifacts, opportunityTitle: schema.opportunities.title })
    .from(schema.artifacts)
    .innerJoin(schema.opportunities, eq(schema.artifacts.opportunityId, schema.opportunities.id))
    .where(and(eq(schema.artifacts.organizationId, organizationId), eq(schema.opportunities.organizationId, organizationId)))
    .orderBy(desc(schema.artifacts.updatedAt));

  const versionRows = await db
    .select()
    .from(schema.artifactVersions)
    .where(eq(schema.artifactVersions.organizationId, organizationId))
    .orderBy(desc(schema.artifactVersions.version));

  const artifacts: ArtifactView[] = artifactRows.map(({ artifact, opportunityTitle }) => {
    const versions = versionRows
      .filter((version) => version.artifactId === artifact.id)
      .map((version) => ({
        id: version.id,
        version: version.version,
        content: version.content,
        revisionInstruction: version.revisionInstruction,
        createdByName: version.createdByName,
        generationType: version.generationType,
        createdAt: version.createdAt.toISOString(),
        citations: version.citations,
      }));
    const current = versions.find((version) => version.version === artifact.currentVersion);
    return {
      id: artifact.id,
      opportunityId: artifact.opportunityId,
      opportunityTitle,
      title: artifact.title,
      type: artifact.type as ArtifactView["type"],
      status: artifact.status,
      currentVersion: artifact.currentVersion,
      updatedAt: artifact.updatedAt.toISOString(),
      approvedAt: iso(artifact.approvedAt),
      content: current?.content ?? "",
      citations: current?.citations ?? {},
      versions: versions.map(({ citations: _citations, ...version }) => version),
    };
  });

  const [latestRun] = await db.select().from(schema.clusteringRuns).where(eq(schema.clusteringRuns.organizationId, organizationId))
    .orderBy(desc(schema.clusteringRuns.startedAt)).limit(1);
  const unassigned = feedbackViews.filter((feedback) => feedback.analysis?.productRelevant && feedback.analysis.feedbackType !== "praise"
    && feedback.analysisStatus === "completed" && !feedback.opportunity && feedback.matchedContext.length === 0);
  const unassignedFeedbackCount = unassigned.length;

  const policies = await loadPolicies();
  const [similarPairs, evidenceFit, dismissals] = await Promise.all([
    similarOpportunityPairs(organizationId, policyNumber(policies, "suggestions.duplicate_similarity")),
    opportunityEvidenceFit(organizationId),
    decisionCardDismissals(organizationId),
  ]);
  const decisionCards = buildDecisionCards({
    now: new Date(),
    opportunities,
    feedback: feedbackViews,
    productContext,
    matchReviews,
    similarPairs,
    evidenceFit,
    dismissals,
    policies: {
      minimumImpact: policyNumber(policies, "inbox.minimum_impact_score"),
      // Which cards qualify to exist at all.
      urgentReportRecencyDays: policyNumber(policies, "inbox.urgent_report_recency_days"),
      duplicateSimilarity: policyNumber(policies, "suggestions.duplicate_similarity"),
      outlierSimilarity: policyNumber(policies, "suggestions.outlier_similarity"),
      misplacedMinimumGap: policyNumber(policies, "inbox.misplaced_report_minimum_gap"),
      // Where a suggestion turns into a recommendation. Configured like every other boundary, so the
      // card builder never carries a cutoff of its own.
      duplicateRecommendationSimilarity: policyNumber(policies, "inbox.duplicate_recommendation_similarity"),
      misplacedRecommendationDelta: policyNumber(policies, "inbox.misplaced_report_recommendation_delta"),
    },
  });

  // Organizing is the product's job: it is "active" while feedback is analyzed or waits for its first grouping run.
  const groupedSince = latestRun?.status === "completed" ? latestRun.startedAt.getTime() : 0;
  const organizing = {
    active: feedbackViews.some((feedback) => ["pending", "processing"].includes(feedback.analysisStatus))
      || productContext.some((item) => ["pending", "processing"].includes(item.processingStatus))
      || latestRun?.status === "running"
      || unassigned.some((feedback) => new Date(feedback.semanticUpdatedAt ?? feedback.occurredAt).getTime() > groupedSince),
    lastOrganizedAt: iso(latestRun?.completedAt ?? null),
  };

  const failedFeedback = feedbackViews.filter((feedback) => feedback.analysisStatus === "failed" || (feedback.analysis?.productRelevant && feedback.semanticStatus === "failed"));
  const failedContext = productContext.filter((item) => item.processingStatus === "failed");
  const firstError = failedFeedback.map((feedback) => feedback.analysisError ?? feedback.semanticError).find(Boolean) ?? failedContext.map((item) => item.processingError).find(Boolean) ?? null;
  const processingIssues = { count: failedFeedback.length + failedContext.length, message: firstError };

  return {
    decisionCards,
    organizing,
    processingIssues,
    clustering: latestRun ? { status: latestRun.status, startedAt: latestRun.startedAt.toISOString(), completedAt: iso(latestRun.completedAt), stats: latestRun.stats } : null,
    unassignedFeedbackCount,
    feedback: feedbackViews,
    opportunities,
    inbox: opportunities.filter((opportunity) => opportunity.inboxState),
    matchReviews,
    productAreas: areaRows.map((area) => ({ ...semanticView(semanticState.get(`product_area:${area.id}`)), id: area.id, name: area.name, description: area.description })),
    productContext,
    decisions,
    artifacts,
  };
}
