import { api } from "./backend";
import { acknowledgeChallenge, isAcknowledged, latestChallenge } from "./challenge";
import { adf, addComment, createIssue, siteUrl, type Caller } from "./jira";
import { fingerprintOf, healthOf, quotesFrom, scoreEvidence } from "./scoring";
import type { BackendEvidence, BackendProblem } from "./types";
import { issueLink } from "./insights";

// Customer problems Happy Morse found in feedback that no Jira issue covers yet. Committing one creates
// a Jira issue with its evidence, and is refused until the PM has weighed the challenge for exactly
// the evidence they are committing on: the same rule the web app enforces before Commit.

export const problemSubject = (opportunityId: string) => `problem:${opportunityId}`;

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

export class ChallengeRequired extends Error {}

export async function createIssueForProblem(as: Caller, input: { opportunityId: string; projectKey: string; accountId: string | null; challengeFingerprint?: string | null }) {
  const existing = await api.problemIssue(input.opportunityId);
  if (existing?.key) return { created: false, key: existing.key, url: existing.url ?? "" };

  const { problem, evidence } = await api.problem(input.opportunityId);
  const fingerprint = fingerprintOf(evidence);
  const subject = problemSubject(problem.id);
  // A Rovo user confirms in chat instead of ticking the box; the agent passes back the fingerprint it
  // showed them, and it must still match the current evidence.
  if (input.challengeFingerprint && input.challengeFingerprint === fingerprint && (await latestChallenge(subject))?.fingerprint === fingerprint) {
    await acknowledgeChallenge(subject, fingerprint, input.accountId);
  }
  if (!(await isAcknowledged(subject, fingerprint))) {
    throw new ChallengeRequired("Run the challenge for this problem and confirm you weighed it before committing.");
  }
  const challenge = await latestChallenge(subject);
  const view = problemView(problem, evidence);
  const quotes = quotesFrom(evidence, 5);
  const description = adf.doc(
    adf.paragraph(adf.strong("Customer problem: "), problem.problemStatement || problem.title),
    ...(problem.summary ? [adf.paragraph(problem.summary)] : []),
    adf.heading("Customer impact"),
    adf.bullets([
      ...(view.score ? [`Impact score ${view.score.score} of 100 (${view.score.trend})`, ...view.score.explanation] : []),
      ...(view.health ? [`Evidence: ${view.health.strength} (${view.health.summary})`] : []),
    ]),
    adf.heading("What customers said"),
    ...quotes.map((quote) => adf.quote(`${quote.key} · ${quote.company}${quote.segment ? `, ${quote.segment}` : ""}${quote.arrLabel ? `, ${quote.arrLabel} ARR` : ""} · ${quote.occurredAt}: ${quote.text}`)),
    ...(challenge?.counterCase ? [
      adf.heading("Weighed before committing"),
      adf.paragraph(challenge.counterCase.caseAgainst),
      ...(challenge.counterCase.questions.length ? [adf.bullets(challenge.counterCase.questions)] : []),
    ] : []),
    adf.paragraph("Created by Happy Morse from customer feedback."),
  );
  const issue = await createIssue(as, {
    projectKey: input.projectKey,
    summary: problem.title,
    description,
    issueTypes: ["Story", "Task", "Feature"],
    labels: ["customer-evidence"],
  });
  const base = await siteUrl();
  await api.problemIssueCreated(problem.id, base, issue);
  return { created: true, key: issue.key, url: issueLink(base, issue.key) };
}

/** Leaves a short record on the issue of what the PM weighed, so the team sees it in Jira. */
export async function commentChallengeOnIssue(as: Caller, issueId: string, record: NonNullable<Awaited<ReturnType<typeof latestChallenge>>>) {
  const parts = [
    adf.paragraph(adf.strong("Challenge weighed in Happy Morse. "), `Evidence: ${record.health.strength} (${record.health.summary}).`),
    ...(record.health.findings.length ? [adf.bullets(record.health.findings.map((finding) => `${finding.title}. ${finding.detail}`))] : []),
    ...(record.counterCase ? [adf.paragraph(adf.strong("Case against committing now: "), record.counterCase.caseAgainst)] : []),
  ];
  await addComment(as, issueId, adf.doc(...parts));
}
