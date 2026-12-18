import { describe, expect, test } from "bun:test";
import { markdownToAdf } from "../src/markdown";
import { feedbackChannel } from "../src/intake-rules";
import { coverageRows, dateRange, decisionFlow, problemTrendRows, snapshotForRange } from "../src/frontend/app/analytics";
import type { WorkspaceSnapshot } from "../src/shared/contracts";

describe("markdownToAdf", () => {
  test("converts the evidence comment Happy Morse posts", () => {
    const doc = markdownToAdf("## Customer evidence (Happy Morse)\n\n**3 customer requests from 2 accounts.**\n\n> It keeps failing\n> — Ana, Acme\n\n- one\n- two\n\n1. first\n2. second");
    const types = doc.content.map((node) => (node as { type: string }).type);
    expect(types).toEqual(["heading", "paragraph", "blockquote", "bulletList", "orderedList"]);
    const bold = (doc.content[1] as { content: Array<{ marks?: Array<{ type: string }> }> }).content[0]!;
    expect(bold.marks?.[0]?.type).toBe("strong");
  });

  test("never returns an empty document", () => {
    expect(markdownToAdf("").content.length).toBe(1);
  });

  test("keeps code blocks and flattens tables", () => {
    const doc = markdownToAdf("```\nconst a = 1;\n```\n| A | B |\n|---|---|\n| 1 | 2 |");
    expect((doc.content[0] as { type: string }).type).toBe("codeBlock");
    expect(doc.content).toHaveLength(3);
  });
});

describe("feedback intake rules", () => {
  const settings = { serviceProjects: ["SUP"] };
  test("service management requests are feedback", () => {
    expect(feedbackChannel({ projectKey: "SUP", issueType: "Get IT help", labels: [] }, settings)).toBe("service_management");
  });
  test("customer feedback issues and labels are feedback anywhere", () => {
    expect(feedbackChannel({ projectKey: "KAN", issueType: "Customer feedback", labels: [] }, settings)).toBe("feedback_issue");
    expect(feedbackChannel({ projectKey: "KAN", issueType: "Task", labels: ["Customer-Feedback"] }, settings)).toBe("feedback_issue");
  });
  test("ordinary work is not", () => {
    expect(feedbackChannel({ projectKey: "KAN", issueType: "Story", labels: ["ux"] }, settings)).toBeNull();
  });
});

function snapshot(): WorkspaceSnapshot {
  const opportunity = (id: string, firstSeenAt: string, dates: string[], linked: boolean) => ({
    id, title: `Problem ${id}`, problemStatement: "", summary: "", status: "emerging", attentionLevel: "", inboxState: false, surfacedReason: null,
    firstSeenAt, lastSeenAt: dates.at(-1)!, createdAt: firstSeenAt, feedbackCount: dates.length, affectedAccounts: dates.map((_, index) => `Co${index}`),
    impactScore: 50, impact: { explanation: [], components: {}, segments: {}, recentEvidence: 0, previousEvidence: 0, daysSinceLastEvidence: 0 },
    trend: "steady" as const, totalArr: 0, currency: null, headline: "", origin: "", planningGap: null, delivery: [], latestDecision: null, relatedContext: [],
    linkedWork: linked ? { id: "w1", title: "Work", status: "In Progress", source: "jira", identifier: "KAN-1", url: null, planningSummary: null } : null,
    supportingFeedback: dates.map((occurredAt, index) => ({ id: `${id}-${index}`, customerName: "A", company: `Co${index}`, feedbackText: "x", occurredAt, arr: null, segment: null, severity: null, urgency: null })),
  });
  return {
    decisionCards: [], organizing: { active: false, lastOrganizedAt: null }, processingIssues: { count: 0, message: null }, clustering: null,
    unassignedFeedbackCount: 0, feedback: [], inbox: [], matchReviews: [], productAreas: [], artifacts: [],
    opportunities: [opportunity("a", "2026-11-01T00:00:00Z", ["2026-11-02T00:00:00Z", "2026-12-10T00:00:00Z"], false), opportunity("b", "2026-12-01T00:00:00Z", ["2026-12-12T00:00:00Z"], true)],
    productContext: [{ id: "w1", demand: { accountCount: 2, completed: false } as never, status: "In Progress", feedbackCount: 1 } as never],
    decisions: [{ id: "d1", opportunityId: "a", decision: "accepted", createdAt: "2026-11-11T00:00:00Z", needsReview: false } as never],
  } as unknown as WorkspaceSnapshot;
}

describe("home analytics", () => {
  test("limits evidence to the period", () => {
    const ranged = snapshotForRange(snapshot(), dateRange("28d", new Date("2026-12-18T12:00:00Z")));
    expect(ranged.opportunities.map((item) => item.id)).toEqual(["a", "b"]);
    expect(ranged.opportunities[0]!.feedbackCount).toBe(1);
    expect(ranged.decisions).toHaveLength(0);
  });
  test("builds chart rows", () => {
    const rows = problemTrendRows(snapshot().opportunities, dateRange("all")).rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.companies >= 0)).toBe(true);
    const coverage = coverageRows(snapshot());
    expect(coverage.find((row) => row.stage === "No linked work")!.value).toBe(2);
    expect(coverage.find((row) => row.stage === "In progress")!.value).toBe(2);
    const flow = decisionFlow(snapshot(), new Date("2026-12-18T00:00:00Z").getTime());
    expect(flow.rows[0]).toEqual({ outcome: "Committed", value: 1 });
    expect(Math.round(flow.medianDays!)).toBe(10);
  });
});
