import { api } from "./backend";
import { searchIssues, siteUrl, type Caller } from "./jira";
import { fingerprintOf, healthOf, quotesFrom, scoreEvidence } from "./scoring";
import type { BackendEvidence, IssueInsight, JiraIssueRecord } from "./types";

export function issueLink(base: string, key: string) {
  return base ? `${base}/browse/${encodeURIComponent(key)}` : "";
}

export function insightFor(issue: JiraIssueRecord, base: string, evidence: { contextItemId: string | null; evidence: BackendEvidence[]; problems: Array<{ id: string; title: string }> } | undefined): IssueInsight {
  const items = evidence?.evidence ?? [];
  return {
    issueId: issue.id,
    key: issue.key,
    summary: issue.summary,
    status: issue.status,
    url: issueLink(base, issue.key),
    tracked: Boolean(evidence?.contextItemId),
    score: scoreEvidence(items),
    health: healthOf(items),
    fingerprint: items.length ? fingerprintOf(items) : null,
    quotes: quotesFrom(items),
    problems: (evidence?.problems ?? []).map(({ id, title }) => ({ id, title })),
  };
}

/** Customer evidence and scores for a list of Jira issues, highest impact first. */
export async function rankIssues(issues: JiraIssueRecord[]): Promise<IssueInsight[]> {
  if (issues.length === 0) return [];
  const [base, evidence] = await Promise.all([siteUrl(), api.issueEvidence(issues.map((issue) => issue.id))]);
  const byId = new Map(evidence.map((item) => [item.issueId, item]));
  return issues
    .map((issue) => insightFor(issue, base, byId.get(issue.id)))
    .sort((a, b) => (b.score?.score ?? -1) - (a.score?.score ?? -1) || a.key.localeCompare(b.key));
}

function safeProjectKey(value: string) {
  const key = value.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{0,49}$/.test(key)) throw new Error("That is not a valid Jira project key.");
  return key;
}

/** The open work in a project (or the whole site), ranked by customer impact. */
export async function rankedBacklog(as: Caller, projectKey?: string | null, limit = 100) {
  const scope = projectKey ? `project = "${safeProjectKey(projectKey)}" AND ` : "";
  const issues = await searchIssues(as, `${scope}statusCategory != Done ORDER BY updated DESC`, limit);
  return rankIssues(issues);
}
