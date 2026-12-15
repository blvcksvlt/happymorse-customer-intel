// One place translates a persisted policy outcome into what the Decision Inbox may claim. The inbox
// must not decide for itself whether a match is trustworthy: the pipeline already ran the matcher, the
// verifier and the configured thresholds, and recorded why a human was asked. This file only reads that
// record, so there is a single source of truth for recommendation logic.

export type MatchReviewRecommendation = "recommended" | "neutral" | "uncertain";

export type MatchReviewPolicy = { reasonCodes: string[]; verifierPassed: boolean };

// Happy Morse could not read the match itself: search was unavailable, the matcher hedged, or the
// independent check did not pass. Nothing here may be presented as a recommendation.
const unreadableMatch = new Set([
  "SEMANTIC_RETRIEVAL_UNAVAILABLE",
  "MATCH_AMBIGUOUS",
  "VERIFIER_UNCERTAIN",
  "VERIFIER_NOT_PASS",
  "RETRIEVAL_MINIMUM_NOT_MET",
  "NO_CREDIBLE_MATCH",
]);

// Every check on the match passed; a workspace setting or a later drafting step is the only reason a
// human was asked. Happy Morse would have filed this on its own, so it can say so.
const blockedByConfiguration = new Set([
  "AUTOMATIC_OPPORTUNITY_CREATION_DISABLED",
  "OPPORTUNITY_SYNTHESIS_UNAVAILABLE",
]);

// Reads the policy evaluation the pipeline persisted on the feedback workflow. Returns null when the
// record is missing or malformed, which callers must treat as "no recommendation".
export function matchReviewPolicy(workflowContext: unknown): MatchReviewPolicy | null {
  const evaluation = (workflowContext as { policy_evaluation?: unknown } | null | undefined)?.policy_evaluation as {
    verifierPassed?: unknown;
    decisions?: { match?: { reasonCodes?: unknown } };
  } | undefined;
  if (!evaluation || typeof evaluation !== "object") return null;
  const codes = evaluation.decisions?.match?.reasonCodes;
  return {
    reasonCodes: Array.isArray(codes) ? codes.filter((code): code is string => typeof code === "string") : [],
    verifierPassed: evaluation.verifierPassed === true,
  };
}

export function matchReviewRecommendation(policy: MatchReviewPolicy | null): MatchReviewRecommendation {
  if (!policy || policy.reasonCodes.length === 0) return "neutral";
  if (policy.reasonCodes.some((code) => unreadableMatch.has(code))) return "uncertain";
  // Consequential matches always need an independent PASS; without one nothing is ever recommended.
  if (!policy.verifierPassed) return "uncertain";
  if (policy.reasonCodes.every((code) => blockedByConfiguration.has(code))) return "recommended";
  return "neutral";
}
