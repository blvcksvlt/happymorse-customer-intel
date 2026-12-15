import { and, desc, eq } from "drizzle-orm";
import { getDatabase, schema } from "@happymorse/database";
import { executeDieTask, type DecisionChallengeOutput } from "@happymorse/die";
import { getOpportunityEvidence } from "@happymorse/product-intelligence";
import { checkEvidenceHealth, evidenceFingerprint, type EvidenceHealth } from "./evidence-health";

export type ChallengeActor = { organizationId: string; userId: string; name: string };

export type ChallengeView = {
  id: string;
  opportunityId: string;
  health: EvidenceHealth;
  counterCase: DecisionChallengeOutput | null;
  ai: {
    status: "ok" | "unavailable" | "skipped";
    model: string | null;
    provider: string | null;
    inputTokens: number | null;
    outputTokens: number | null;
    /** True when an identical earlier run was reused, so this challenge cost no tokens. */
    reused: boolean;
  };
  /** Rule findings the AI counter-case dropped because they cited evidence that doesn't exist. */
  droppedCitations: number;
  acknowledgedAt: string | null;
  acknowledgedByName: string | null;
  createdAt: string;
};

// Bounds what the model reads, so a challenge costs about the same on a small or a huge problem.
const MAX_EVIDENCE = 25;
const MAX_QUOTE = 400;

function toView(row: typeof schema.decisionChallenges.$inferSelect): ChallengeView {
  const counterCase = row.counterCase as (DecisionChallengeOutput & { droppedCitations?: number }) | null;
  return {
    id: row.id,
    opportunityId: row.opportunityId,
    health: row.health as unknown as EvidenceHealth,
    counterCase: counterCase ? { caseAgainst: counterCase.caseAgainst, risks: counterCase.risks, questions: counterCase.questions, whatWouldChangeIt: counterCase.whatWouldChangeIt, evidenceIsStrong: counterCase.evidenceIsStrong } : null,
    ai: {
      status: row.aiStatus as ChallengeView["ai"]["status"],
      model: row.model,
      provider: row.provider,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      reused: row.reused,
    },
    droppedCitations: counterCase?.droppedCitations ?? 0,
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
    acknowledgedByName: row.acknowledgedByName,
    createdAt: row.createdAt.toISOString(),
  };
}

// The model may only cite evidence keys it was given. A risk that cites anything else is removed,
// and the count is shown to the PM, instead of silently trusting the citation.
export function keepGroundedRisks(output: DecisionChallengeOutput, evidenceCount: number) {
  const valid = (key: string) => {
    const index = Number(key.slice(1));
    return Number.isInteger(index) && index >= 1 && index <= evidenceCount;
  };
  const risks = output.risks.filter((risk) => risk.citations.every(valid));
  return { output: { ...output, risks }, dropped: output.risks.length - risks.length };
}

async function opportunityFor(actor: ChallengeActor, opportunityId: string) {
  const [opportunity] = await getDatabase().select().from(schema.opportunities)
    .where(and(eq(schema.opportunities.organizationId, actor.organizationId), eq(schema.opportunities.id, opportunityId))).limit(1);
  if (!opportunity) throw new Error("Opportunity was not found");
  return opportunity;
}

async function latestChallenge(actor: ChallengeActor, opportunityId: string) {
  const [row] = await getDatabase().select().from(schema.decisionChallenges)
    .where(and(eq(schema.decisionChallenges.organizationId, actor.organizationId), eq(schema.decisionChallenges.opportunityId, opportunityId)))
    .orderBy(desc(schema.decisionChallenges.createdAt)).limit(1);
  return row ?? null;
}

/**
 * Runs the challenge for a customer problem: rule-based evidence-health checks first (free), then
 * one model call for the counter-case. When the evidence hasn't changed since the last challenge,
 * that challenge is returned and nothing runs again. When no model is available, the rule checks
 * are still returned so the PM is never blocked by an AI outage.
 */
export async function runDecisionChallenge(opportunityId: string, actor: ChallengeActor, options: { useAi?: boolean } = {}): Promise<ChallengeView> {
  const opportunity = await opportunityFor(actor, opportunityId);
  const evidence = await getOpportunityEvidence(actor.organizationId, opportunity.id);
  const fingerprint = evidenceFingerprint(evidence);
  const previous = await latestChallenge(actor, opportunity.id);
  if (previous && previous.evidenceFingerprint === fingerprint && (previous.aiStatus === "ok" || options.useAi === false)) return toView(previous);

  const health = checkEvidenceHealth(evidence.map((item) => ({
    id: item.id, company: item.company, occurredAt: item.occurredAt, arr: item.arr, segment: item.segment,
    source: item.source, severity: item.severity, confidence: item.confidence,
  })));

  let counterCase: (DecisionChallengeOutput & { droppedCitations: number }) | null = null;
  let ai: { status: "ok" | "unavailable" | "skipped"; error: string | null; runId: string | null; model: string | null; provider: string | null; inputTokens: number | null; outputTokens: number | null; reused: boolean } = {
    status: "skipped", error: null, runId: null, model: null, provider: null, inputTokens: null, outputTokens: null, reused: false,
  };
  if (options.useAi !== false && evidence.length > 0) {
    const bounded = evidence.slice(-MAX_EVIDENCE);
    try {
      const execution = await executeDieTask<DecisionChallengeOutput>({
        task: "decision.challenge",
        structuredInput: {
          problem: { title: opportunity.title, problemStatement: opportunity.problemStatement, summary: opportunity.summary },
          impact: { score: opportunity.impactScore, trend: opportunity.trend, affectedCompanies: opportunity.accountCount, totalArr: opportunity.totalArr },
          evidenceHealth: { strength: health.strength, summary: health.summary, findings: health.findings.map(({ title, detail }) => ({ title, detail })) },
          evidence: bounded.map((item, index) => ({
            key: `E${index + 1}`, company: item.company, segment: item.segment, arr: item.arr, source: item.source,
            occurredAt: item.occurredAt.toISOString().slice(0, 10), severity: item.severity,
            feedback: item.feedbackText.length > MAX_QUOTE ? `${item.feedbackText.slice(0, MAX_QUOTE)}…` : item.feedbackText,
          })),
          omittedOlderReports: Math.max(0, evidence.length - bounded.length),
        },
        context: { organizationId: actor.organizationId, entityType: "opportunity", entityId: opportunity.id, stage: "decision.challenge" },
      });
      const grounded = keepGroundedRisks(execution.output, bounded.length);
      counterCase = { ...grounded.output, droppedCitations: grounded.dropped };
      ai = {
        status: "ok", error: null, runId: execution.runId, model: execution.model, provider: execution.provider,
        inputTokens: execution.reused ? 0 : execution.inputTokens, outputTokens: execution.reused ? 0 : execution.outputTokens, reused: execution.reused,
      };
    } catch (error) {
      ai = { ...ai, status: "unavailable", error: error instanceof Error ? error.message.slice(0, 500) : "AI unavailable" };
    }
  }

  const [row] = await getDatabase().insert(schema.decisionChallenges).values({
    organizationId: actor.organizationId,
    opportunityId: opportunity.id,
    evidenceFingerprint: fingerprint,
    health: health as unknown as Record<string, unknown>,
    counterCase: counterCase as unknown as Record<string, unknown> | null,
    aiStatus: ai.status,
    aiError: ai.error,
    dieRunId: ai.runId,
    model: ai.model,
    provider: ai.provider,
    inputTokens: ai.inputTokens,
    outputTokens: ai.outputTokens,
    reused: ai.reused,
  }).returning();
  return toView(row!);
}

/** The PM confirms they have read the challenge. Only this unlocks Commit. */
export async function acknowledgeDecisionChallenge(challengeId: string, actor: ChallengeActor): Promise<ChallengeView> {
  const [row] = await getDatabase().update(schema.decisionChallenges)
    .set({ acknowledgedAt: new Date(), acknowledgedByUserId: actor.userId, acknowledgedByName: actor.name })
    .where(and(eq(schema.decisionChallenges.organizationId, actor.organizationId), eq(schema.decisionChallenges.id, challengeId)))
    .returning();
  if (!row) throw new Error("Challenge was not found");
  return toView(row);
}

export class ChallengeRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChallengeRequiredError";
  }
}

/**
 * The human checkpoint, enforced on the server: a problem can be committed only after its latest
 * challenge was acknowledged and the evidence hasn't changed since. New evidence means a new look.
 */
export async function assertChallengeAcknowledged(opportunityId: string, challengeId: string | null | undefined, actor: ChallengeActor) {
  if (!challengeId) throw new ChallengeRequiredError("Review the challenge for this problem before committing.");
  const [row] = await getDatabase().select().from(schema.decisionChallenges)
    .where(and(eq(schema.decisionChallenges.organizationId, actor.organizationId), eq(schema.decisionChallenges.id, challengeId))).limit(1);
  if (!row || row.opportunityId !== opportunityId) throw new ChallengeRequiredError("Review the challenge for this problem before committing.");
  if (!row.acknowledgedAt) throw new ChallengeRequiredError("Confirm you've weighed the challenge before committing.");
  const evidence = await getOpportunityEvidence(actor.organizationId, opportunityId);
  if (evidenceFingerprint(evidence) !== row.evidenceFingerprint) {
    throw new ChallengeRequiredError("New evidence arrived since you reviewed the challenge. Review it again before committing.");
  }
  return row;
}

export async function linkChallengeToDecision(challengeId: string, decisionId: string, actor: ChallengeActor) {
  await getDatabase().update(schema.decisionChallenges)
    .set({ decisionId })
    .where(and(eq(schema.decisionChallenges.organizationId, actor.organizationId), eq(schema.decisionChallenges.id, challengeId)));
}
