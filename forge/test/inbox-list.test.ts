import { describe, expect, test } from "bun:test";
import type { DecisionCard, OpportunityView } from "../src/shared/contracts";
import { buildInboxRows, cardsForProblem, matchesStatus, sortRows } from "../src/frontend/app/inbox-list";

const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"];

function problem(index: number, overrides: Partial<OpportunityView> = {}): OpportunityView {
  return {
    id: ids[index]!, title: `Problem ${index}`, headline: "", problemStatement: "", status: "needs_review", trend: "steady",
    affectedAccounts: ["Acme"], totalArr: 100_000, currency: "USD", impactScore: 50, feedbackCount: 1,
    impact: { explanation: [], components: {}, segments: {}, recentEvidence: 1, previousEvidence: 1, daysSinceLastEvidence: 3 },
    lastSeenAt: "2026-12-10T00:00:00Z", firstSeenAt: "2026-12-01T00:00:00Z", latestDecision: null,
    ...overrides,
  } as OpportunityView;
}

function card(id: string, kind: DecisionCard["kind"], opportunityId: string | null, badge = "Growing"): DecisionCard {
  return {
    id, fingerprint: "fp", kind, category: "product_decision", badge, question: `Question ${id}`, subject: "", summary: "", view: { text: "" },
    recommendation: "none", evidence: [], quotes: [], explanation: { title: "", bullets: [], detail: null }, consequence: "",
    outcome: { source: "", verb: "", destination: "" }, primaryRecommended: true, rank: 1, occurredAt: "2026-12-15T00:00:00Z",
    primary: opportunityId ? { kind: "open_problem", label: "Review", opportunityId } : { kind: "open_work", label: "Review", contextItemId: "work-1" },
    secondary: [],
  } as DecisionCard;
}

describe("Decision Inbox list", () => {
  const opportunities = [
    problem(0, { title: "Big but quiet", totalArr: 900_000, impactScore: 40 }),
    problem(1, { title: "Growing", impactScore: 70, impact: { explanation: [], components: {}, segments: {}, recentEvidence: 6, previousEvidence: 1, daysSinceLastEvidence: 1 } }),
    problem(2, { title: "Committed", status: "accepted", impactScore: 90, latestDecision: { rationale: "Top renewal risk" } as OpportunityView["latestDecision"] }),
    problem(3, { title: "Merged away", status: "merged" }),
  ];
  const cards = [
    card("c-growing", "growing", ids[1]!),
    card("c-work", "work_demand", null, "Jira work"),
    { ...card("c-dup", "possible_duplicate", null), primary: { kind: "request", label: "Merge", body: { action: "merge-opportunities", targetOpportunityId: ids[0]!, sourceOpportunityIds: [ids[1]!], reason: "dup" }, done: "Merged." } } as DecisionCard,
  ];
  const rows = buildInboxRows(opportunities, cards);

  test("every live problem gets one row, and questions about Jira work get their own", () => {
    expect(rows.map((row) => row.id).sort()).toEqual([ids[0], ids[1], ids[2], "c-work"].sort());
    expect(rows.find((row) => row.id === ids[1])!.reason).toBe("Growing");
    expect(rows.find((row) => row.id === ids[0])!.reason).toBe("Check: possible duplicate");
    expect(rows.find((row) => row.id === ids[2])!.sub).toBe("Top renewal risk");
  });

  test("Needs a decision holds open problems and questions; every decided problem is under Decided", () => {
    expect(rows.filter((row) => matchesStatus(row, "needs")).map((row) => row.id).sort()).toEqual([ids[0], ids[1], "c-work"].sort());
    expect(rows.filter((row) => matchesStatus(row, "decided")).map((row) => row.id)).toEqual([ids[2]]);
  });

  test("a decided problem with a new question is under Decided as well as Needs a decision", () => {
    const deferred = problem(0, { status: "deferred", latestDecision: { rationale: "Later" } as OpportunityView["latestDecision"] });
    const [row] = buildInboxRows([deferred], [card("c-revisit", "revisit", ids[0]!, "Revisit")]);
    expect(matchesStatus(row!, "decided")).toBe(true);
    expect(matchesStatus(row!, "needs")).toBe(true);
  });

  test("Needs you most puts open questions first, in their order, then the rest by impact", () => {
    expect(sortRows(rows, "needs").map((row) => row.title)).toEqual(["Growing", "Question c-work", "Big but quiet", "Committed"]);
    expect(sortRows(rows, "revenue")[0]!.title).toBe("Big but quiet");
    expect(sortRows(rows, "growing")[0]!.title).toBe("Growing");
  });

  test("a problem's page gets its own question and checks", () => {
    expect(cardsForProblem(ids[1]!, cards).question?.id).toBe("c-growing");
    expect(cardsForProblem(ids[0]!, cards).checks.map((item) => item.id)).toEqual(["c-dup"]);
    // Both sides of a possible duplicate show the check.
    expect(cardsForProblem(ids[1]!, cards).checks.map((item) => item.id)).toEqual(["c-dup"]);
  });
});
