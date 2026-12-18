import { describe, expect, test } from "bun:test";
import { markdownToAdf } from "../src/markdown";
import { feedbackChannel } from "../src/intake-rules";
import { allReports, compareWindows, decisionSpeed, decisionSpeedRows, demandRows, growingProblems, periods, planningRows } from "../src/frontend/app/analytics";
import { withoutRepeatedFacts } from "../src/frontend/app/format";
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

describe("home trends", () => {
  const now = new Date("2026-12-18T12:00:00Z");
  test("periods end today, weekly or monthly", () => {
    const weeks = periods("12w", now);
    expect(weeks).toHaveLength(12);
    expect(weeks.at(-1)!.end).toBeGreaterThanOrEqual(now.getTime());
    expect(periods("6m", now)).toHaveLength(6);
  });
  test("demand counts reports and distinct companies per period", () => {
    const rows = demandRows(allReports(snapshot()), periods("6m", now));
    const december = rows.filter((row) => row.period === periods("6m", now).at(-1)!.label);
    expect(december.find((row) => row.series === "Reports")!.value).toBe(2);
    expect(december.find((row) => row.series === "Companies reporting")!.value).toBe(2);
  });
  test("compares the last 28 days with the 28 before", () => {
    const result = compareWindows(["2026-12-10T00:00:00Z", "2026-12-12T00:00:00Z", "2026-11-02T00:00:00Z"], now.getTime());
    expect(result).toEqual({ recent: 2, previous: 1, change: 100 });
  });
  test("growing problems and planning split", () => {
    const grown = growingProblems(snapshot().opportunities, now.getTime());
    expect(grown.map((item) => item.id)).toEqual(["b"]);
    const planning = planningRows(snapshot().opportunities, periods("6m", now));
    const last = planning.filter((row) => row.period === periods("6m", now).at(-1)!.label);
    expect(last.find((row) => row.status === "Not planned")!.reports).toBe(1);
    expect(last.find((row) => row.status === "Committed or in Jira")!.reports).toBe(1);
  });
  test("time to decide", () => {
    expect(Math.round(decisionSpeed(snapshot(), now.getTime()).recent!)).toBe(10);
    expect(decisionSpeedRows(snapshot(), periods("6m", now))).toEqual([{ period: periods("6m", now)[4]!.label, days: 10 }]);
  });
});

describe("inbox review", () => {
  test("drops bullets that only repeat a fact tile", () => {
    const facts = [{ label: "Companies", value: "4" }, { label: "ARR affected", value: "$120K" }];
    const bullets = ["4 companies reported it", "Includes $120K ARR at risk", "Reported as critical by one customer", "Up from 2 last month"];
    expect(withoutRepeatedFacts(bullets, facts)).toEqual(["Reported as critical by one customer", "Up from 2 last month"]);
  });
});

test("a fact value only matches as a whole number", () => {
  expect(withoutRepeatedFacts(["14 companies asked"], [{ label: "Companies", value: "4" }])).toEqual(["14 companies asked"]);
});
