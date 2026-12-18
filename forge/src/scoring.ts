import { formatArr } from "./shared/account-format";
import { checkEvidenceHealth, evidenceFingerprint } from "./shared/evidence-health";
import { computeImpact } from "./shared/impact";
import type { BackendEvidence, HealthView, Quote, ScoreView } from "./types";

// Ranking runs here, inside Forge, with the same impact and evidence-health code as the web app
// (copied into ./shared by scripts/sync-forge-shared.ts). The backend only supplies raw evidence.

export function scoreEvidence(evidence: BackendEvidence[], now = new Date()): ScoreView | null {
  if (evidence.length === 0) return null;
  const impact = computeImpact(evidence.map((item) => ({
    occurredAt: new Date(item.occurredAt),
    company: item.company,
    accountId: item.accountId,
    arr: item.arr,
    currency: item.currency,
    segment: item.segment,
    severity: item.severity,
    urgency: item.urgency,
  })), now);
  return {
    score: impact.score,
    trend: impact.trend,
    attentionLevel: impact.attentionLevel,
    accountCount: impact.accountCount,
    feedbackCount: impact.feedbackCount,
    totalArr: impact.totalArr,
    arrLabel: formatArr(impact.totalArr, impact.currency),
    explanation: impact.factors.explanation,
    segments: impact.factors.segments,
  };
}

export function healthOf(evidence: BackendEvidence[]): HealthView | null {
  if (evidence.length === 0) return null;
  const health = checkEvidenceHealth(evidence.map((item) => ({
    id: item.id, company: item.company, occurredAt: item.occurredAt, arr: item.arr, segment: item.segment,
    source: item.source, severity: item.severity, confidence: item.confidence,
  })));
  return { strength: health.strength, summary: health.summary, findings: health.findings };
}

export function fingerprintOf(evidence: BackendEvidence[]) {
  return evidenceFingerprint(evidence.map((item) => ({ id: item.id, occurredAt: item.occurredAt })));
}

const severityWeight: Record<string, number> = { critical: 3, high: 2, medium: 1, low: 0 };

/** The strongest reports to show first: severe, valuable, recent. Keys (E1, E2...) follow date order. */
export function quotesFrom(evidence: BackendEvidence[], limit = 3): Quote[] {
  const keyed = evidence.map((item, index) => ({ item, key: `E${index + 1}` }));
  return keyed
    .sort((a, b) => (severityWeight[b.item.severity ?? ""] ?? 0) - (severityWeight[a.item.severity ?? ""] ?? 0)
      || (b.item.arr ?? 0) - (a.item.arr ?? 0)
      || b.item.occurredAt.localeCompare(a.item.occurredAt))
    .slice(0, limit)
    .map(({ item, key }) => ({
      key,
      company: item.company,
      segment: item.segment,
      arrLabel: formatArr(item.arr, item.currency),
      occurredAt: item.occurredAt.slice(0, 10),
      text: item.feedbackText,
      severity: item.severity,
    }));
}
