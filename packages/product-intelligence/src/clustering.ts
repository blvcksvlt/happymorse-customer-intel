import { getDatabase, schema } from "@happymorse/database";
import { executeDieTask, loadPolicies, opportunitySynthesisSchema, policyBoolean, policyNumber, verificationSchema } from "@happymorse/die";
import { and, eq, inArray, sql } from "drizzle-orm";
import { refreshOpportunity } from "./mutations";
import { productContextRetrievable } from "./semantic-index";
import { centroid, searchNearest } from "./semantic-store";

// Periodic clustering replaces pairwise, arrival-order Opportunity creation. It looks at every
// unassigned piece of feedback in a workspace at once: first it attaches items that clearly belong to
// existing Opportunities or work, then it groups the rest into coherent problems. Every automatic
// action still requires an independent verifier PASS.

type Candidate = {
  id: string;
  feedbackText: string;
  company: string;
  embedding: number[];
  analysis: {
    productRelevant: boolean; feedbackType: string; sentiment: string; severity: string; urgency: string;
    underlyingProblem: string; requestedOutcome: string; productArea: string; confidence: number; explanation: string;
  };
};

type RunStats = {
  candidates: number;
  attachedToOpportunities: number;
  attachedToWork: number;
  clustersFound: number;
  clustersCreated: number;
  clustersDeferred: number;
  verifierRejections: number;
  clustersAttachedToExisting: number;
  opportunitiesHealed: number;
  remaining: number;
  more: boolean;
};

const maxCandidates = 400;
const maxAttachChecksPerRun = 15;
const maxClusterMembersVerified = 8;
const maxTargetsPerCandidate = 2;
const maxHealedOpportunitiesPerRun = 50;

function cosine(left: number[], right: number[]) {
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index]! * right[index]!;
    leftNorm += left[index]! * left[index]!;
    rightNorm += right[index]! * right[index]!;
  }
  return leftNorm && rightNorm ? dot / Math.sqrt(leftNorm * rightNorm) : 0;
}

async function loadCandidates(organizationId: string): Promise<Candidate[]> {
  const result = await getDatabase().execute(sql`
    SELECT f.id, f.feedback_text, f.company, fe.embedding,
      fa.product_relevant, fa.feedback_type, fa.sentiment, fa.severity, fa.urgency, fa.underlying_problem,
      fa.requested_outcome, fa.product_area, fa.confidence, fa.pm_explanation
    FROM feedback f
    JOIN feedback_analyses fa ON fa.feedback_id = f.id
    JOIN feedback_embeddings fe ON fe.feedback_id = f.id
    WHERE f.organization_id = ${organizationId} AND f.deleted_at IS NULL
      AND f.analysis_status = 'completed' AND fa.product_relevant AND fa.feedback_type <> 'praise'
      AND NOT EXISTS (SELECT 1 FROM opportunity_feedback ofb WHERE ofb.feedback_id = f.id)
      AND NOT EXISTS (SELECT 1 FROM feedback_product_context fpc WHERE fpc.feedback_id = f.id)
      AND NOT EXISTS (SELECT 1 FROM die_match_reviews r WHERE r.feedback_id = f.id AND r.status IN ('pending', 'resolving'))
    ORDER BY f.occurred_at DESC
    LIMIT ${maxCandidates}`);
  return result.rows.map((row) => ({
    id: String(row.id),
    feedbackText: String(row.feedback_text),
    company: String(row.company),
    embedding: row.embedding as number[],
    analysis: {
      productRelevant: Boolean(row.product_relevant), feedbackType: String(row.feedback_type), sentiment: String(row.sentiment),
      severity: String(row.severity), urgency: String(row.urgency), underlyingProblem: String(row.underlying_problem),
      requestedOutcome: String(row.requested_outcome), productArea: String(row.product_area), confidence: Number(row.confidence),
      explanation: String(row.pm_explanation),
    },
  }));
}

async function verify(task: "opportunity_match.verify" | "work_item_match.verify" | "feedback_match.verify", organizationId: string, candidate: Candidate, proposed: { candidateType: string; candidateId: string; candidate: unknown }) {
  try {
    const execution = await executeDieTask({
      task,
      structuredInput: {
        originalEvidence: { analysis: candidate.analysis },
        proposedRelationship: { candidateType: proposed.candidateType, candidateId: proposed.candidateId },
        candidate: proposed.candidate,
        deterministicPolicy: { requiredVerdict: "PASS", source: "clustering" },
      },
      outputSchema: verificationSchema,
      context: { organizationId, entityType: "feedback", entityId: candidate.id, stage: "clustering.verify" },
      identityPolicy: { source: "clustering", task },
    });
    return execution.output.verdict === "PASS";
  } catch {
    // A verifier that cannot run never permits an automatic action.
    return false;
  }
}

async function attachToOpportunity(organizationId: string, feedbackId: string, opportunityId: string, reason: string) {
  const db = getDatabase();
  await db.insert(schema.opportunityFeedback).values({ organizationId, opportunityId, feedbackId, matchConfidence: 1, matchReason: reason }).onConflictDoNothing();
  await db.update(schema.feedbackAnalyses).set({ relationshipKind: "opportunity", relationshipTargetId: opportunityId, relationshipExplanation: reason, updatedAt: new Date() })
    .where(and(eq(schema.feedbackAnalyses.feedbackId, feedbackId), eq(schema.feedbackAnalyses.organizationId, organizationId)));
}

async function attachToWork(organizationId: string, feedbackId: string, item: { id: string; type: string }, reason: string) {
  const db = getDatabase();
  await db.insert(schema.feedbackProductContext).values({ organizationId, feedbackId, contextItemId: item.id, matchConfidence: 1, matchReason: reason }).onConflictDoNothing();
  await db.update(schema.feedbackAnalyses).set({ relationshipKind: item.type === "feature" ? "feature" : "work_item", relationshipTargetId: item.id, relationshipExplanation: reason, updatedAt: new Date() })
    .where(and(eq(schema.feedbackAnalyses.feedbackId, feedbackId), eq(schema.feedbackAnalyses.organizationId, organizationId)));
}

type Target = { kind: "opportunity"; id: string; title: string; text: string; score: number } | { kind: "work"; id: string; type: string; title: string; text: string; score: number };

async function existingTargets(organizationId: string, embedding: number[], threshold: number, excluded: { opportunities: Set<string>; context: Set<string> }): Promise<Target[]> {
  const [opportunities, context] = await Promise.all([
    searchNearest({ table: "opportunity", organizationId, embedding, wanted: 3 }),
    searchNearest({ table: "context", organizationId, embedding, wanted: 3 }),
  ]);
  const targets: Target[] = [
    ...opportunities.filter((row) => !excluded.opportunities.has(String(row.id)))
      .map((row) => ({ kind: "opportunity" as const, id: String(row.id), title: String(row.title), text: String(row.text ?? ""), score: Number(row.score) })),
    ...context.filter((row) => !excluded.context.has(String(row.id)) && !["product_area", "product_strategy"].includes(String(row.type))
      && productContextRetrievable({ status: String(row.status), metadata: row.metadata as Record<string, unknown> }))
      .map((row) => ({ kind: "work" as const, id: String(row.id), type: String(row.type), title: String(row.title), text: `${row.description} · Status: ${row.status}`, score: Number(row.score) })),
  ].filter((target) => target.score >= threshold);
  // Existing work takes precedence over an Opportunity at similar similarity, matching the pipeline.
  targets.sort((left, right) => (right.score + (right.kind === "work" ? 0.02 : 0)) - (left.score + (left.kind === "work" ? 0.02 : 0)));
  return targets;
}

function verifyAgainstTarget(organizationId: string, candidate: Candidate, target: Target) {
  return target.kind === "opportunity"
    ? verify("opportunity_match.verify", organizationId, candidate, { candidateType: "opportunity", candidateId: target.id, candidate: target })
    : verify("work_item_match.verify", organizationId, candidate, { candidateType: target.type, candidateId: target.id, candidate: target });
}

// Opportunities created before scores and search vectors existed (or whose refresh failed) are healed
// here, so ranking is complete and new clusters can be deduplicated against them.
async function healOpportunities(organizationId: string) {
  const result = await getDatabase().execute(sql`
    SELECT o.id FROM opportunities o
    WHERE o.organization_id = ${organizationId} AND o.merged_into_opportunity_id IS NULL
      AND EXISTS (SELECT 1 FROM opportunity_feedback ofb WHERE ofb.opportunity_id = o.id)
      AND (NOT (o.impact_factors ? 'explanation') OR (
        NOT EXISTS (SELECT 1 FROM opportunity_embeddings oe WHERE oe.opportunity_id = o.id)
        -- Without any evidence embedding a vector cannot be built, so retrying every run would be wasted work.
        AND EXISTS (SELECT 1 FROM opportunity_feedback ofb JOIN feedback_embeddings fe ON fe.feedback_id = ofb.feedback_id WHERE ofb.opportunity_id = o.id)
      ))
    LIMIT ${maxHealedOpportunitiesPerRun}`);
  for (const row of result.rows) {
    try { await refreshOpportunity(organizationId, String(row.id)); } catch { /* The next run retries it. */ }
  }
  return result.rows.length;
}

async function exclusionsFor(organizationId: string, feedbackIds: string[]) {
  const rows = feedbackIds.length ? await getDatabase().select().from(schema.groupingExclusions)
    .where(and(eq(schema.groupingExclusions.organizationId, organizationId), inArray(schema.groupingExclusions.feedbackId, feedbackIds))) : [];
  const map = new Map<string, { opportunities: Set<string>; context: Set<string> }>();
  for (const id of feedbackIds) map.set(id, { opportunities: new Set(), context: new Set() });
  for (const row of rows) {
    if (row.opportunityId) map.get(row.feedbackId)!.opportunities.add(row.opportunityId);
    if (row.contextItemId) map.get(row.feedbackId)!.context.add(row.contextItemId);
  }
  return map;
}

// Greedy density clustering: repeatedly seed on the item with the most similar unassigned neighbours.
export function groupBySimilarity(items: Array<{ id: string; embedding: number[] }>, threshold: number, minimumSize: number) {
  const neighbours = items.map((item, index) => new Set(items.flatMap((other, otherIndex) => (
    otherIndex !== index && item.embedding.length === other.embedding.length && cosine(item.embedding, other.embedding) >= threshold ? [otherIndex] : []
  ))));
  const assigned = new Set<number>();
  const clusters: number[][] = [];
  while (true) {
    let seed = -1;
    let best = 0;
    neighbours.forEach((set, index) => {
      if (assigned.has(index)) return;
      const count = [...set].filter((other) => !assigned.has(other)).length;
      if (count > best) { best = count; seed = index; }
    });
    if (seed < 0 || best + 1 < minimumSize) break;
    const members = [seed, ...[...neighbours[seed]!].filter((other) => !assigned.has(other))];
    members.forEach((member) => assigned.add(member));
    clusters.push(members);
  }
  return clusters.map((members) => members.map((index) => items[index]!.id));
}

export async function runWorkspaceClustering(organizationId: string) {
  const db = getDatabase();
  const [run] = await db.insert(schema.clusteringRuns).values({ organizationId }).returning({ id: schema.clusteringRuns.id });
  const stats: RunStats = { candidates: 0, attachedToOpportunities: 0, attachedToWork: 0, clustersFound: 0, clustersCreated: 0, clustersDeferred: 0, verifierRejections: 0, clustersAttachedToExisting: 0, opportunitiesHealed: 0, remaining: 0, more: false };
  const touchedOpportunities = new Set<string>();
  try {
    const policies = await loadPolicies();
    const clusterThreshold = policyNumber(policies, "clustering.similarity_threshold");
    const attachThreshold = policyNumber(policies, "clustering.attach_similarity");
    const maxClusters = Math.max(1, policyNumber(policies, "clustering.max_clusters_per_run"));
    const minimumEvidence = Math.max(2, policyNumber(policies, "opportunities.minimum_evidence"));
    const allowCreation = policyBoolean(policies, "opportunities.allow_automatic_creation");
    const pmReviewConfidence = policyNumber(policies, "inbox.pm_review_confidence");

    stats.opportunitiesHealed = await healOpportunities(organizationId);
    let candidates = await loadCandidates(organizationId);
    stats.candidates = candidates.length;
    const exclusions = await exclusionsFor(organizationId, candidates.map((candidate) => candidate.id));

    // 1. Backfill: attach feedback that clearly belongs to an existing Opportunity or existing work.
    let attachChecks = 0;
    const attached = new Set<string>();
    for (const candidate of candidates) {
      if (attachChecks >= maxAttachChecksPerRun) { stats.more = true; break; }
      const targets = await existingTargets(organizationId, candidate.embedding, attachThreshold, exclusions.get(candidate.id)!);
      let target: Target | null = null;
      // Similarity only nominates; the verifier decides. A rejected first choice gets one alternative.
      for (const option of targets.slice(0, maxTargetsPerCandidate)) {
        if (attachChecks >= maxAttachChecksPerRun) { stats.more = true; break; }
        attachChecks += 1;
        if (await verifyAgainstTarget(organizationId, candidate, option)) { target = option; break; }
        stats.verifierRejections += 1;
      }
      if (!target) continue;
      const reason = `Grouped by clustering: ${Math.round(target.score * 100)}% similar to "${target.title}" and confirmed by an independent check.`;
      if (target.kind === "opportunity") {
        await attachToOpportunity(organizationId, candidate.id, target.id, reason);
        touchedOpportunities.add(target.id);
        stats.attachedToOpportunities += 1;
      } else {
        await attachToWork(organizationId, candidate.id, target, reason);
        stats.attachedToWork += 1;
      }
      attached.add(candidate.id);
    }
    candidates = candidates.filter((candidate) => !attached.has(candidate.id));

    // 2. Group the remaining feedback into coherent problems.
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    const clusters = groupBySimilarity(candidates, clusterThreshold, minimumEvidence);
    stats.clustersFound = clusters.length;
    for (const clusterIds of clusters.slice(0, maxClusters)) {
      const members = clusterIds.map((id) => byId.get(id)!).slice(0, maxClusterMembersVerified + 1);
      const center = centroid(members)!;
      // The medoid (closest to the centre) is the reference each member is verified against.
      const medoid = [...members].sort((left, right) => cosine(right.embedding, center) - cosine(left.embedding, center))[0]!;
      const verified = [medoid];
      for (const member of members) {
        if (member.id === medoid.id) continue;
        const passed = await verify("feedback_match.verify", organizationId, member, {
          candidateType: "feedback", candidateId: medoid.id,
          candidate: { id: medoid.id, text: medoid.analysis.underlyingProblem, requestedOutcome: medoid.analysis.requestedOutcome, feedback: medoid.feedbackText },
        });
        if (passed) verified.push(member); else stats.verifierRejections += 1;
      }
      if (verified.length < minimumEvidence) continue;

      // Deduplicate the theme itself: if the whole group describes an existing Opportunity or work item,
      // attach the group there instead of creating a near-duplicate.
      const groupExclusions = { opportunities: new Set(verified.flatMap((member) => [...exclusions.get(member.id)!.opportunities])), context: new Set(verified.flatMap((member) => [...exclusions.get(member.id)!.context])) };
      const [existing] = await existingTargets(organizationId, centroid(verified)!, attachThreshold, groupExclusions);
      if (existing) {
        if (await verifyAgainstTarget(organizationId, medoid, existing)) {
          const reason = `Grouped by clustering with ${verified.length - 1} similar ${verified.length === 2 ? "report" : "reports"}; the group matches "${existing.title}" and was confirmed by an independent check.`;
          for (const member of verified) {
            if (existing.kind === "opportunity") await attachToOpportunity(organizationId, member.id, existing.id, reason);
            else await attachToWork(organizationId, member.id, existing, reason);
          }
          if (existing.kind === "opportunity") { touchedOpportunities.add(existing.id); stats.attachedToOpportunities += verified.length; }
          else stats.attachedToWork += verified.length;
          stats.clustersAttachedToExisting += 1;
          continue;
        }
        stats.verifierRejections += 1;
      }
      if (!allowCreation) { stats.clustersDeferred += 1; continue; }

      const synthesis = await executeDieTask({
        task: "opportunity.synthesis",
        structuredInput: {
          evidence: verified.map((member) => ({
            id: member.id, feedbackText: member.feedbackText, company: member.company,
            problem: member.analysis.underlyingProblem, outcome: member.analysis.requestedOutcome,
          })),
        },
        outputSchema: opportunitySynthesisSchema,
        context: { organizationId, entityType: "feedback_cluster", entityId: medoid.id, stage: "clustering.synthesis" },
        identityPolicy: { source: "clustering", members: verified.map((member) => member.id).sort() },
      });
      const now = new Date();
      const opportunityId = await db.transaction(async (tx) => {
        // Re-check inside the transaction: a concurrent PM action may have assigned some members.
        const stillUnassigned = await tx.execute(sql`
          SELECT f.id FROM feedback f
          WHERE f.id IN (${sql.join(verified.map((member) => sql`${member.id}`), sql`, `)})
            AND NOT EXISTS (SELECT 1 FROM opportunity_feedback ofb WHERE ofb.feedback_id = f.id)`);
        const ids = stillUnassigned.rows.map((row) => String(row.id));
        if (ids.length < minimumEvidence) return null;
        const [created] = await tx.insert(schema.opportunities).values({
          organizationId,
          title: synthesis.output.title,
          problemStatement: synthesis.output.problemStatement,
          summary: synthesis.output.summary,
          status: "emerging",
          attentionLevel: "medium",
          origin: "clustering",
          firstSeenAt: now,
          lastSeenAt: now,
        }).returning({ id: schema.opportunities.id });
        const reason = `Grouped by clustering with ${ids.length - 1} other ${ids.length === 2 ? "report" : "reports"} of the same problem; confirmed by an independent check.`;
        for (const id of ids) {
          await tx.insert(schema.opportunityFeedback).values({ organizationId, opportunityId: created!.id, feedbackId: id, matchConfidence: 1, matchReason: reason }).onConflictDoNothing();
          await tx.update(schema.feedbackAnalyses).set({ relationshipKind: "opportunity", relationshipTargetId: created!.id, relationshipExplanation: reason, updatedAt: now })
            .where(eq(schema.feedbackAnalyses.feedbackId, id));
        }
        return created!.id;
      });
      if (!opportunityId) continue;
      touchedOpportunities.add(opportunityId);
      stats.clustersCreated += 1;
    }
    if (clusters.length > maxClusters) stats.more = true;
    for (const opportunityId of touchedOpportunities) await refreshOpportunity(organizationId, opportunityId, pmReviewConfidence);
    stats.remaining = Math.max(0, stats.candidates - stats.attachedToOpportunities - stats.attachedToWork);
    // Only ask for another run straight away when this one changed something. A run that only rejected
    // candidates would load and reject the same ones again, every 90 seconds, for ever.
    const progress = stats.attachedToOpportunities + stats.attachedToWork + stats.clustersCreated + stats.clustersAttachedToExisting;
    if (progress === 0) stats.more = false;
    await db.update(schema.clusteringRuns).set({ status: "completed", stats, completedAt: new Date() }).where(eq(schema.clusteringRuns.id, run!.id));
    return stats;
  } catch (error) {
    for (const opportunityId of touchedOpportunities) {
      try { await refreshOpportunity(organizationId, opportunityId); } catch { /* The next run refreshes it. */ }
    }
    await db.update(schema.clusteringRuns).set({ status: "failed", stats, error: error instanceof Error ? error.message.slice(0, 2_000) : "Clustering failed", completedAt: new Date() })
      .where(eq(schema.clusteringRuns.id, run!.id));
    throw error;
  }
}

export async function workspacesNeedingClustering() {
  const result = await getDatabase().execute(sql`
    SELECT DISTINCT f.organization_id FROM feedback f
    JOIN feedback_analyses fa ON fa.feedback_id = f.id
    JOIN feedback_embeddings fe ON fe.feedback_id = f.id
    WHERE f.deleted_at IS NULL AND f.analysis_status = 'completed' AND fa.product_relevant AND fa.feedback_type <> 'praise'
      AND NOT EXISTS (SELECT 1 FROM opportunity_feedback ofb WHERE ofb.feedback_id = f.id)
      AND NOT EXISTS (SELECT 1 FROM feedback_product_context fpc WHERE fpc.feedback_id = f.id)
      -- Feedback a completed run already considered and left unassigned is not news; only feedback
      -- analysed or embedded after the workspace's last completed run brings it back into the sweep.
      AND NOT EXISTS (
        SELECT 1 FROM clustering_runs cr
        WHERE cr.organization_id = f.organization_id AND cr.status = 'completed'
          AND cr.started_at >= GREATEST(fa.updated_at, fe.updated_at)
      )`);
  return result.rows.map((row) => String(row.organization_id));
}
