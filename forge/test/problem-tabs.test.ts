import { describe, expect, test } from "bun:test";
import type { ArtifactView, DecisionView, OpportunityView } from "../src/shared/contracts";
import { jiraRows, problemActivity } from "../src/frontend/app/problem-tabs";

const id = "11111111-1111-4111-8111-111111111111";
const problem = {
  id, firstSeenAt: "2026-12-01T00:00:00Z", lastSeenAt: "2026-12-10T00:00:00Z",
  linkedWork: { id: "w1", title: "Let staff sign in with Okta", status: "To Do", source: "jira", identifier: "KAN-14", url: "https://x/browse/KAN-14", planningSummary: "High priority" },
  delivery: [{ provider: "jira", parent: { title: "SSO", key: "KAN-14", url: "https://x/browse/KAN-14", stateName: "To Do", stateType: null }, tickets: { total: 1, done: 0, inProgress: 0, notStarted: 1, canceled: 0 }, overall: "not_started", updatedAt: "2026-12-19T00:00:00Z" }],
} as unknown as OpportunityView;

describe("problem page tabs", () => {
  test("linked and sent Jira work on the same issue is one row", () => {
    expect(jiraRows(problem)).toEqual([{ key: "KAN-14", title: "Let staff sign in with Okta", status: "To Do", url: "https://x/browse/KAN-14", progress: "0 of 1 done", plan: "High priority" }]);
  });

  test("activity lists decisions, documents, Jira work and reports, newest first", () => {
    const decisions = [{ opportunityId: id, decision: "accepted", decisionMakerName: "Akshat Rana", rationale: "Renewal risk", createdAt: "2026-12-18T00:00:00Z" }] as DecisionView[];
    const documents = [
      { opportunityId: id, type: "PRD", currentVersion: 2, updatedAt: "2026-12-20T00:00:00Z" },
      { opportunityId: id, type: "Opportunity Brief", currentVersion: 1, updatedAt: "2026-12-18T01:00:00Z" },
    ] as ArtifactView[];
    const items = problemActivity(problem, decisions, documents, (type) => (type === "Opportunity Brief" ? "Problem brief" : type));
    expect(items.map((item) => item.what)).toEqual([
      "PRD updated to version 2", "KAN-14 in Jira: 0 of 1 done", "Problem brief written", "Committed by Akshat Rana", "Latest customer report", "First customer report",
    ]);
  });
});
