import { describe, expect, test } from "bun:test";
import type { ArtifactView, DecisionView, OpportunityView } from "../src/shared/contracts";
import { jiraRows, problemActivity, workActivity, workRow } from "../src/frontend/app/problem-tabs";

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

describe("Jira work question tabs", () => {
  const item = {
    title: "Timesheet totals off by one hour", status: "To Do", url: "https://x/browse/KAN-6", externalId: "10006", planningSummary: "Medium priority",
    sourceUpdatedAt: "2026-11-20T00:00:00Z", demand: { identifier: "KAN-6", pushedAt: null, pushedFeedbackCount: null },
  } as unknown as Parameters<typeof workRow>[0];

  test("the work item is one Jira row", () => {
    expect(workRow(item)).toEqual({ key: "KAN-6", title: "Timesheet totals off by one hour", status: "To Do", url: "https://x/browse/KAN-6", progress: null, plan: "Medium priority" });
  });

  test("activity shows the reports and the last change in Jira, newest first", () => {
    const items = workActivity(item, [{ occurredAt: "2026-11-04T00:00:00Z" }, { occurredAt: "2026-10-01T00:00:00Z" }]);
    expect(items.map((entry) => entry.what)).toEqual(["KAN-6 updated in Jira", "Latest customer report", "First customer report"]);
  });
});
