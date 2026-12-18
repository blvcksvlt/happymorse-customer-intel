import { describe, expect, test } from "bun:test";
import type { DecisionCard, FeedbackView, OpportunityView } from "../src/shared/contracts";
import { acceptPicks, cardOpportunity, cardOpportunityId, defaultPicks, quickActionsFor } from "../src/frontend/app/quick-actions";
import { boundContext } from "../src/inbox-agent-rules";

const opportunityId = "11111111-1111-4111-8111-111111111111";

function card(overrides: Partial<DecisionCard>): DecisionCard {
  return {
    id: "card-1", fingerprint: "fp", kind: "new_problem", category: "product_decision", badge: "New", question: "Work on this?",
    subject: "Site access", summary: "", view: { text: "" }, recommendation: "none", evidence: [], quotes: [],
    explanation: { title: "Why", bullets: [], detail: null }, consequence: "", outcome: { source: "", verb: "", destination: "" },
    primaryRecommended: true, rank: 1, occurredAt: "2026-12-18",
    primary: { kind: "open_problem", label: "Review problem", opportunityId }, secondary: [],
    ...overrides,
  } as DecisionCard;
}

const problem = { id: opportunityId, status: "needs_review" } as OpportunityView;

describe("Decision Inbox quick decisions", () => {
  test("problem questions offer work on it / not now / decline, defaulting to the first two", () => {
    const value = card({});
    expect(cardOpportunityId(value)).toBe(opportunityId);
    const actions = quickActionsFor(value, problem);
    expect(actions.map((action) => action.id)).toEqual(["commit", "defer", "decline", "doc-prd", "doc-brief", "doc-stories", "doc-criteria", "doc-bug", "dismiss"]);
    expect(actions.find((action) => action.id === "doc-prd")?.consequence).toStartWith("Commits to this problem first");
    expect(defaultPicks(value, actions)).toEqual(["commit", "defer"]);
  });

  test("accepted problems can go straight to Jira", () => {
    const actions = quickActionsFor(card({ kind: "delivery_canceled" }), { ...problem, status: "accepted" });
    expect(actions.some((action) => action.id === "send_to_jira")).toBe(true);
    expect(actions.some((action) => action.id === "commit")).toBe(false);
  });

  test("match questions are a plain yes or no and never push to Jira", () => {
    const value = card({
      kind: "confirm_match", category: "evidence",
      primary: { kind: "request", label: "Add demand to KAN-6", body: { action: "resolve-match-reviews", reviewIds: [opportunityId], resolution: "same_problem" }, done: "Filed." },
      secondary: [
        { kind: "request", label: "Keep separate", placement: "keep", body: { action: "resolve-match-reviews", reviewIds: [opportunityId], resolution: "different_problem" }, done: "Kept." },
        { kind: "request", label: "Review Jira update", body: { action: "push-jira-evidence", contextItemId: opportunityId, approvalConfirmed: true }, done: "Posted." },
      ],
    });
    const actions = quickActionsFor(value, null);
    expect(actions.map((action) => action.label)).toEqual(["Yes, add demand to KAN-6", "No, keep them apart", "Nothing to do"]);
    expect(defaultPicks(value, actions)).toEqual(["primary", "secondary-0"]);
  });

  test("the agent's picks are kept only when they are two real, different actions", () => {
    const actions = quickActionsFor(card({}), problem);
    expect(acceptPicks([{ id: "commit", label: "Build it" }, { id: "decline", label: "Skip it" }], actions)).toEqual([{ id: "commit", label: "Build it" }, { id: "decline", label: "Skip it" }]);
    expect(acceptPicks([{ id: "commit", label: "Build it" }, { id: "delete-everything", label: "Boom" }], actions)).toBeNull();
    expect(acceptPicks([{ id: "commit", label: "x".repeat(80) }, { id: "defer", label: "Later" }], actions)?.[0]?.label).toBe("Work on it now");
  });

  test("the context sent to the model is bounded", () => {
    const bounded = boundContext({ card: { question: "q".repeat(5_000), quotes: Array.from({ length: 20 }, () => ({ text: "t", who: "w" })) }, actions: Array.from({ length: 30 }, (_, index) => ({ id: String(index), label: "a", consequence: "c" })) });
    expect(bounded.card.question.length).toBe(400);
    expect(bounded.card.quotes.length).toBe(5);
    expect(bounded.actions.length).toBe(16);
    expect(bounded.problem).toBeNull();
  });

  test("Jira work questions find the problem linked to that work and can write a PRD", () => {
    const value = card({
      kind: "work_demand", category: "existing_work",
      primary: { kind: "open_work", label: "Review work item", contextItemId: "work-1" },
      secondary: [{ kind: "request", label: "Not now", placement: "keep", body: { action: "dismiss-decision-card", cardId: "card-1", fingerprint: "fp" }, done: "Hidden." }],
    });
    const linked = { ...problem, feedbackCount: 3, linkedWork: { id: "work-1" } } as OpportunityView;
    const other = { ...problem, id: "other", linkedWork: null } as OpportunityView;
    expect(cardOpportunity(value, [other, linked])).toBe(linked);
    const actions = quickActionsFor(value, linked);
    const hide = actions.find((action) => action.id === "secondary-0")!;
    expect(hide.label).toBe("Hide for now");
    expect(hide.consequence).not.toContain("different");
    expect(actions.some((action) => action.id === "doc-prd")).toBe(true);
    expect(defaultPicks(value, actions)).toEqual(["commit", "secondary-0"]);
  });
});

describe("Jira work with no Customer Problem", () => {
  const work = card({
    kind: "work_demand", category: "existing_work",
    primary: { kind: "open_work", label: "Review work item", contextItemId: "work-1" },
    secondary: [{ kind: "request", label: "Not now", placement: "keep", body: { action: "dismiss-decision-card", cardId: "card-1", fingerprint: "fp" }, done: "Hidden." }],
  });
  const report = (id: string, opportunity: { id: string } | null) => ({ id, matchedContext: [{ id: "work-1" }], opportunity }) as unknown as FeedbackView;

  test("finds the problem most of the work's reports belong to", () => {
    const target = { ...problem, linkedWork: null } as OpportunityView;
    expect(cardOpportunity(work, [target], [report("f1", { id: opportunityId }), report("f2", null)])).toBe(target);
  });

  test("offers to track the reports as a problem and to write a PRD from them", () => {
    expect(cardOpportunity(work, [], [report("f1", null)])).toBeNull();
    const actions = quickActionsFor(work, null, ["f1", "f2"]);
    expect(actions.map((action) => action.id)).toEqual(["secondary-0", "track", "doc-prd", "doc-brief", "doc-stories", "doc-criteria", "doc-bug"]);
    expect(actions.find((action) => action.id === "doc-prd")!.run).toEqual({ type: "document", opportunityId: null, feedbackIds: ["f1", "f2"], artifactType: "PRD" });
    expect(defaultPicks(work, actions)).toEqual(["track", "secondary-0"]);
  });
});
