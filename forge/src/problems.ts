import { api } from "./backend";
import { fingerprintOf, healthOf, quotesFrom, scoreEvidence } from "./scoring";
import type { BackendEvidence, BackendProblem } from "./types";

// Customer problems Happy Morse found in feedback that no Jira issue covers yet.

export function problemView(problem: BackendProblem, evidence: BackendEvidence[]) {
  return {
    id: problem.id,
    title: problem.title,
    problemStatement: problem.problemStatement,
    summary: problem.summary,
    score: scoreEvidence(evidence),
    health: healthOf(evidence),
    fingerprint: evidence.length ? fingerprintOf(evidence) : null,
    quotes: quotesFrom(evidence),
  };
}

export async function unplannedProblems(limit = 15) {
  const rows = await api.unplannedProblems(limit);
  return rows
    .map(({ problem, evidence }) => problemView(problem, evidence))
    .sort((a, b) => (b.score?.score ?? 0) - (a.score?.score ?? 0));
}
