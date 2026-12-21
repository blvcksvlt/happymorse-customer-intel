import { describe, expect, test } from "bun:test";
import { markdownToAdf } from "../src/markdown";
import { documentMarkdown, textChartsToTables } from "../src/shared/artifact-format";
import { cleanIntakeSettings, feedbackChannel } from "../src/intake-rules";
import { accountsAtRisk, areaRows, compareCompanies, compareRange, daysToDecision, decisionsToRevisit, demandByPlan, planOf, previousRange, rangeFor, reportedAfterDone, revenueReporting, segmentRows, shippedIn, topProblems, unplannedDemand, urgentReports, workIndex } from "../src/frontend/app/analytics";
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

  test("keeps code blocks and tables", () => {
    const doc = markdownToAdf("```\nconst a = 1;\n```\n| A | B |\n|---|---|\n| 1 | 2 |\nAfter");
    expect(doc.content.map((node) => (node as { type: string }).type)).toEqual(["codeBlock", "table", "paragraph"]);
    const table = doc.content[1] as { content: Array<{ content: Array<{ type: string }> }> };
    expect(table.content).toHaveLength(2);
    expect(table.content[0]!.content[0]!.type).toBe("tableHeader");
  });

  test("evidence numbers are superscript and links are links", () => {
    const doc = markdownToAdf("Staff need a password.[^1,2] See [KAN-10](https://x.atlassian.net/browse/KAN-10).");
    const parts = (doc.content[0] as { content: Array<{ text: string; marks?: Array<{ type: string; attrs?: Record<string, string> }> }> }).content;
    expect(parts[1]).toEqual({ type: "text", text: "1,2", marks: [{ type: "subsup", attrs: { type: "sup" } }] });
    expect(parts[3]!.marks![0]).toEqual({ type: "link", attrs: { href: "https://x.atlassian.net/browse/KAN-10" } });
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
  test("every issue in a feedback project is feedback", () => {
    const withProject = { serviceProjects: [], feedbackProjects: ["FB"] };
    expect(feedbackChannel({ projectKey: "fb", issueType: "Task", labels: [] }, withProject)).toBe("feedback_issue");
    expect(feedbackChannel({ projectKey: "KAN", issueType: "Task", labels: [] }, withProject)).toBeNull();
  });
  test("settings keep only valid, unique project keys", () => {
    expect(cleanIntakeSettings({ serviceProjects: ["sup", "SUP", "bad key"], feedbackProjects: ["fb", ""] })).toEqual({ serviceProjects: ["SUP"], feedbackProjects: ["FB"] });
    expect(cleanIntakeSettings({})).toEqual({ serviceProjects: [], feedbackProjects: [] });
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
  const now = new Date(2026, 11, 18, 12); // Friday, Dec 18 2026, local time
  const day = (d: number, month = 11) => new Date(2026, month, d, 10).toISOString();
  test("preset ranges", () => {
    const three = rangeFor("3d", now)!;
    expect(new Date(three.start).getDate()).toBe(16);
    const week = rangeFor("thisWeek", now)!;
    expect(new Date(week.start).getDay()).toBe(1);
    const last = rangeFor("lastWeek", now)!;
    expect([new Date(last.start).getDate(), new Date(last.end).getDate()]).toEqual([7, 13]);
    const month = rangeFor("thisMonth", now)!;
    expect([new Date(month.start).getDate(), new Date(month.end).getDate()]).toEqual([1, 18]);
    const lastMonth = rangeFor("lastMonth", now)!;
    expect([new Date(lastMonth.start).getMonth(), new Date(lastMonth.start).getDate(), new Date(lastMonth.end).getDate()]).toEqual([10, 1, 30]);
    expect(new Date(rangeFor("90d", now)!.start).getMonth()).toBe(8);
  });
  test("custom ranges need both days in order", () => {
    expect(rangeFor("custom", now, { from: "2026-12-10", to: "2026-12-01" })).toBeNull();
    expect(rangeFor("custom", now, { from: "2026-12-10" })).toBeNull();
    const custom = rangeFor("custom", now, { from: "2026-12-01", to: "2026-12-31" })!;
    expect(new Date(custom.end).getDate()).toBe(18);
  });
  test("the period before has the same length", () => {
    const range = rangeFor("lastWeek", now)!;
    const before = previousRange(range);
    expect(before.end + 1).toBe(range.start);
    expect(range.end - range.start).toBe(before.end - before.start);
  });
  test("compares the range with the period before", () => {
    const range = rangeFor("thisWeek", now)!;
    expect(compareRange([day(14), day(16), day(10), day(1)], range)).toEqual({ recent: 2, previous: 1, change: 100 });
    const reports = [{ id: "1", company: "Acme", occurredAt: day(15) }, { id: "2", company: "acme ", occurredAt: day(16) }, { id: "3", company: "Beta", occurredAt: day(9) }];
    expect(compareCompanies(reports, range)).toEqual({ recent: 1, previous: 1, change: 0 });
  });
});

describe("home analytics", () => {
  const now = new Date(2026, 11, 18, 12);
  const range = rangeFor("30d", now)!;
  const report = (id: string, company: string, occurredAt: string, extra: Record<string, unknown> = {}) => ({
    id, company, customerName: "A", feedbackText: `Report ${id}`, occurredAt, opportunity: null, account: null,
    analysis: { sentiment: "neutral", severity: "low", urgency: "low", productArea: "Billing" }, ...extra,
  });
  const feedback = () => [
    report("f1", "Acme", "2026-12-10T10:00:00Z", { opportunity: { id: "a", title: "Problem a", inboxState: false }, account: { id: "acme", name: "Acme", arr: 50000, currency: "USD", segment: "Enterprise", plan: null }, analysis: { sentiment: "negative", severity: "critical", urgency: "low", productArea: "Billing" } }),
    report("f2", "Acme", "2026-12-12T10:00:00Z", { opportunity: { id: "b", title: "Problem b", inboxState: false }, account: { id: "acme", name: "Acme", arr: 50000, currency: "USD", segment: "Enterprise", plan: null }, analysis: { sentiment: "negative", severity: "low", urgency: "high", productArea: "Login" } }),
    report("f3", "Beta", "2026-12-14T10:00:00Z", { opportunity: { id: "a", title: "Problem a", inboxState: false }, account: { id: "beta", name: "Beta", arr: 10000, currency: "USD", segment: "SMB", plan: null } }),
    report("f4", "Beta", "2026-11-05T10:00:00Z", { account: { id: "beta", name: "Beta", arr: 10000, currency: "USD", segment: "SMB", plan: null } }),
  ];
  const withFeedback = () => ({ ...snapshot(), feedback: feedback() } as unknown as WorkspaceSnapshot);

  test("plan state comes from Jira work and decisions", () => {
    const { opportunities, productContext } = snapshot();
    const work = workIndex(productContext);
    expect(planOf(opportunities[0]!, work).state).toBe("not_planned");
    expect(planOf(opportunities[1]!, work).state).toBe("in_progress");
    expect(planOf({ ...opportunities[0]!, status: "deferred" }, work).state).toBe("not_now");
    const shipped = { ...opportunities[1]!, delivery: [{ provider: "jira", parent: null, tickets: { total: 1, done: 1, inProgress: 0, notStarted: 0, canceled: 0 }, overall: "done", updatedAt: "2026-12-15T00:00:00Z" }] } as never;
    expect(planOf(shipped, work)).toEqual({ state: "shipped", shippedAt: "2026-12-15T00:00:00Z" });
    expect(shippedIn({ opportunities: [shipped], productContext }, range).map((item) => item.companies)).toEqual([1]);
  });

  test("revenue counts each company once, and is unknown without ARR", () => {
    expect(revenueReporting(feedback() as never, range)).toEqual({ recent: 60000, previous: 10000, change: 500, currency: "USD" });
    expect(revenueReporting([report("x", "Zed", "2026-12-10T10:00:00Z")] as never, range)).toBeNull();
  });

  test("demand with no plan is the share of grouped reports on unplanned problems", () => {
    expect(unplannedDemand(withFeedback(), range)).toEqual({ total: 3, unplanned: 2, share: 67 });
    const plan = demandByPlan(withFeedback(), range);
    expect(plan.find((row) => row.state === "Not planned")!.companies).toBe(2);
    expect(plan.find((row) => row.state === "In progress")!.companies).toBe(1);
  });

  test("top problems rank by companies in the range, with a trend", () => {
    const rows = topProblems(snapshot(), range);
    expect(rows.map((item) => [item.id, item.trend, item.plan])).toEqual([["a", "Steady", "not_planned"], ["b", "New", "in_progress"]]);
  });

  test("serious reports and unhappy accounts", () => {
    expect(urgentReports(feedback() as never, range).map((item) => item.id)).toEqual(["f1", "f2"]);
    const risk = accountsAtRisk(feedback() as never, range);
    expect(risk).toHaveLength(1);
    expect(risk[0]).toMatchObject({ company: "Acme", negative: 2, arr: 50000, latestId: "f2", problems: ["Problem a", "Problem b"] });
  });

  test("product areas compare with the period before, segments count companies", () => {
    expect(areaRows(feedback() as never, range)).toEqual([
      { area: "Billing", period: "This period", reports: 2 }, { area: "Billing", period: "Period before", reports: 1 },
      { area: "Login", period: "This period", reports: 1 }, { area: "Login", period: "Period before", reports: 0 },
    ]);
    expect(segmentRows(feedback() as never, range)).toEqual([{ segment: "Enterprise", companies: 1 }, { segment: "SMB", companies: 1 }]);
  });

  test("closing the loop", () => {
    const done = { id: "w2", title: "Fix", status: "Done", demand: { completed: true, newDemandSinceCompletion: 3 } } as never;
    expect(reportedAfterDone([done, ...snapshot().productContext]).map((item) => item.id)).toEqual(["w2"]);
    const { decisions, opportunities } = snapshot();
    expect(daysToDecision(decisions, opportunities, rangeFor("custom", now, { from: "2026-11-01", to: "2026-11-30" })!)).toEqual({ decisions: 1, median: 10 });
    const due = [{ id: "d1", opportunityId: "a", createdAt: "2026-11-11", needsReview: true, mergedInto: null }, { id: "d2", opportunityId: "a", createdAt: "2026-12-01", needsReview: false, mergedInto: null }] as never;
    expect(decisionsToRevisit(due)).toEqual([]);
  });
});
