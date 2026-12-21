import { describe, expect, test } from "bun:test";
import { markdownToAdf } from "../src/markdown";
import { documentMarkdown, textChartsToTables } from "../src/shared/artifact-format";
import { cleanIntakeSettings, feedbackChannel } from "../src/intake-rules";
import { allReports, buckets, compareCompanies, compareRange, demandRows, growingProblems, growthRows, previousRange, rangeFor } from "../src/frontend/app/analytics";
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
    expect(buckets(three)).toHaveLength(3);
    const week = rangeFor("thisWeek", now)!;
    expect(new Date(week.start).getDay()).toBe(1);
    expect(buckets(week)).toHaveLength(5);
    const last = rangeFor("lastWeek", now)!;
    expect([new Date(last.start).getDate(), new Date(last.end).getDate()]).toEqual([7, 13]);
    expect(buckets(rangeFor("30d", now)!)).toHaveLength(30);
  });
  test("custom ranges need both days in order, and long ones are grouped", () => {
    expect(rangeFor("custom", now, { from: "2026-12-10", to: "2026-12-01" })).toBeNull();
    expect(rangeFor("custom", now, { from: "2026-12-10" })).toBeNull();
    const custom = rangeFor("custom", now, { from: "2026-12-01", to: "2026-12-31" })!;
    expect(new Date(custom.end).getDate()).toBe(18);
    expect(buckets(rangeFor("custom", now, { from: "2026-09-01", to: "2026-12-18" })!).length).toBe(16);
    expect(buckets(rangeFor("custom", now, { from: "2026-01-01", to: "2026-12-18" })!).length).toBe(12);
  });
  test("the period before has the same length", () => {
    const range = rangeFor("lastWeek", now)!;
    const before = previousRange(range);
    expect(before.end + 1).toBe(range.start);
    expect(range.end - range.start).toBe(before.end - before.start);
  });
  test("demand counts reports and distinct companies per day", () => {
    const rows = demandRows(allReports(snapshot()), buckets(rangeFor("30d", now)!));
    expect(rows.filter((row) => row.series === "Reports").reduce((sum, row) => sum + row.value, 0)).toBe(2);
  });
  test("compares the range with the period before", () => {
    const range = rangeFor("thisWeek", now)!;
    expect(compareRange([day(14), day(16), day(10), day(1)], range)).toEqual({ recent: 2, previous: 1, change: 100 });
    const reports = [{ id: "1", company: "Acme", occurredAt: day(15) }, { id: "2", company: "acme ", occurredAt: day(16) }, { id: "3", company: "Beta", occurredAt: day(9) }];
    expect(compareCompanies(reports, range)).toEqual({ recent: 1, previous: 1, change: 0 });
  });
  test("growing problems split new companies from returning ones", () => {
    const grown = growingProblems(snapshot().opportunities, rangeFor("30d", now)!);
    expect(grown.map((item) => item.id)).toEqual(["b"]);
    const rows = growthRows(grown);
    expect(rows.find((row) => row.kind === "New companies" && row.problem === "Problem b")!.companies).toBe(1);
    const nothing = growingProblems(snapshot().opportunities, rangeFor("3d", now)!);
    expect(nothing).toEqual([]);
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

describe("documents as people read them", () => {
  const citations = {
    E1: { kind: "feedback" as const, id: "1", label: "Aisha Rahman, Halvorsen", detail: "Enterprise · $310k ARR", quote: "Blocked our renewal" },
    E2: { kind: "feedback" as const, id: "2", label: "Kenji Watanabe, Northcote", detail: "Enterprise" },
    W1: { kind: "work" as const, id: "w1", label: "KAN-10 SAML", detail: "To Do", url: "https://x.atlassian.net/browse/KAN-10" },
  };
  test("text charts become tables, and their caption goes", () => {
    const out = textChartsToTables("Each block represents approximately $25,000 in ARR. [E1]\n\n```\nMetro   █████  $420,000\nNorth   ███    $265,000\n```\nAfter");
    expect(out).toBe("\n| Item | Amount |\n| --- | --- |\n| Metro | $420,000 |\n| North | $265,000 |\nAfter");
  });
  test("ordinary code blocks stay", () => {
    expect(textChartsToTables("```\nconst a = 1;\n```")).toBe("```\nconst a = 1;\n```");
  });
  test("evidence is numbered in order of first use, only on claims, with a Sources list", () => {
    const out = documentMarkdown("## Context\nAccepted. [E1] [W1]\n\n## Problem\nNo password. [E2] [E1]\n\n## Non-goals\nNone. [W1]\n\n## Requirements\n- SAML. [W1] [E9]", citations);
    expect(out).toContain("## Context\nAccepted.\n");
    expect(out).toContain("No password.[^1,2]");
    expect(out).toContain("None.\n");
    expect(out).toContain("- SAML.[^3]");
    expect(out).toContain("## Sources\n\n1. **Kenji Watanabe, Northcote** · Enterprise\n2. **Aisha Rahman, Halvorsen** · Enterprise · $310k ARR · “Blocked our renewal”\n3. [KAN-10 SAML](https://x.atlassian.net/browse/KAN-10) · To Do");
  });
  test("no citations, no Sources", () => {
    expect(documentMarkdown("## Problem\nPlain. [E1]", {})).toBe("## Problem\nPlain.");
  });
});
