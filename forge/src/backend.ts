import { invokeRemote } from "@forge/api";
import type { BackendEvidence, BackendProblem, JiraIssueRecord } from "./types";
import type { DeliveryPlan, WorkflowAction, WorkspaceSnapshot } from "./shared/contracts";

// Calls the Happy Morse API through Forge Remote. Forge signs every call with a Forge invocation
// token, which the API verifies before it picks this site's workspace (apps/web/lib/forge-auth.ts).
const remoteKey = "happymorse";

export class BackendError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function backend<T>(operation: string, body: Record<string, unknown> = {}): Promise<T> {
  const response = await invokeRemote(remoteKey, {
    path: "/api/forge",
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ operation, ...body }),
  });
  const text = await response.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!response.ok) {
    const message = data && typeof data === "object" && "error" in data && typeof data.error === "string"
      ? data.error : `Happy Morse returned ${response.status}.`;
    throw new BackendError(message, response.status);
  }
  return data as T;
}

export type WorkspaceStatus = {
  workspace: string;
  demoLoaded: boolean;
  lastBacklogSyncAt: string | null;
  feedback: number;
  analyzing: number;
  problems: number;
  jiraIssues: number;
};

export type IssueEvidence = { issueId: string; contextItemId: string | null; evidence: BackendEvidence[]; problems: BackendProblem[] };

/** The person using the app, as Happy Morse records them on decisions and challenges. */
export type ActingUser = { name: string; admin: boolean };

export type JiraFeedbackItem = {
  issueId: string;
  key: string;
  channel: "service_management" | "feedback_issue";
  summary: string;
  description: string;
  reporterName: string;
  reporterEmail: string;
  company: string;
  created: string;
  url: string;
};

export type ChallengeResult = {
  id: string;
  health: { strength: "solid" | "mixed" | "thin"; summary: string; findings: Array<{ id: string; level: "caution" | "note"; title: string; detail: string }> };
  counterCase: null | { caseAgainst: string; risks: Array<{ point: string; citations: string[] }>; questions: string[]; whatWouldChangeIt: string; evidenceIsStrong: boolean };
  ai: { status: "ok" | "unavailable" | "skipped"; model: string | null; provider: string | null; inputTokens: number | null; outputTokens: number | null; reused: boolean };
  droppedCitations: number;
  acknowledgedAt: string | null;
};

export const workspace = {
  snapshot: () => backend<WorkspaceSnapshot>("snapshot"),
  action: (action: WorkflowAction, user: ActingUser) => backend<Record<string, unknown>>("action", { action, user }),
  runChallenge: (opportunityId: string, user: ActingUser) => backend<ChallengeResult>("challenge", { challenge: { action: "run", opportunityId }, user }),
  acknowledgeChallenge: (challengeId: string, user: ActingUser) => backend<ChallengeResult>("challenge", { challenge: { action: "acknowledge", challengeId }, user }),
  deliveryPlan: (entityType: "opportunity" | "artifact", entityId: string, user: ActingUser) => backend<DeliveryPlan>("delivery-plan", { entityType, entityId, user }),
  deliveryPublished: (input: { siteUrl: string; entityType: "opportunity" | "artifact"; entityId: string; parent: JiraIssueRecord; children: JiraIssueRecord[] }, user: ActingUser) =>
    backend<{ contextItemId: string }>("delivery-published", { ...input, user }),
  feedbackIntake: (items: JiraFeedbackItem[]) => backend<{ outcome: string; results: unknown[] }>("feedback-intake", { items }),
  artifactDownload: (artifactId: string, format: "md" | "doc" | "pdf", user: ActingUser) => backend<{ url: string }>("artifact-download", { artifactId, format, user }),
};

export const api = {
  install: (siteUrl: string) => backend<WorkspaceStatus>("install", { siteUrl }),
  status: () => backend<WorkspaceStatus>("status"),
  syncBacklog: (siteUrl: string, issues: JiraIssueRecord[], deletedIssueIds: string[] = []) =>
    backend<{ saved: number; failed: Array<{ key: string; reason: string }>; deleted: number; indexing: number; queued: boolean }>("backlog-sync", { siteUrl, issues, deletedIssueIds }),
  issueEvidence: async (issueIds: string[]) => (await backend<{ issues: IssueEvidence[] }>("issue-evidence", { issueIds })).issues,
  unplannedProblems: async (limit = 15) => (await backend<{ problems: Array<{ problem: BackendProblem; evidence: BackendEvidence[] }> }>("unplanned-problems", { limit })).problems,
  problem: (opportunityId: string) => backend<{ problem: BackendProblem; evidence: BackendEvidence[] }>("problem", { opportunityId }),
  problemIssue: async (opportunityId: string) => (await backend<{ issue: { issueId: string | null; key: string | null; url: string | null } | null }>("problem-issue", { opportunityId })).issue,
  problemIssueCreated: (opportunityId: string, siteUrl: string, issue: JiraIssueRecord) => backend<{ contextItemId: string }>("problem-issue-created", { opportunityId, siteUrl, issue }),
  demoLoad: () => backend<{ copied: boolean; backlog: Array<{ id: string; type: string; title: string; description: string; status: string }> }>("demo-load"),
  demoAttach: (siteUrl: string, links: Array<{ itemId: string; issue: JiraIssueRecord }>) => backend<{ attached: number }>("demo-attach", { siteUrl, links }),
  importFeedback: (rows: Array<Record<string, string>>) => backend<{ imported: number; rejected: Array<{ row: number; error: string }>; queued: boolean }>("import-feedback", { rows }),
};
