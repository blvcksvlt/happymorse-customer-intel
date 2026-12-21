import { describe, expect, test } from "bun:test";
import type { DecisionCard, OpportunityView } from "../src/shared/contracts";
import { matchCommand, reasonFrom } from "../src/frontend/app/commands";
import { quickActionsFor } from "../src/frontend/app/quick-actions";

const opportunityId = "11111111-1111-4111-8111-111111111111";
function card(overrides: Partial<DecisionCard> = {}): DecisionCard {
  return {
    id: "card-1", fingerprint: "fp", kind: "new_problem", category: "product_decision", badge: "New", question: "Work on this?",
    subject: "Site access", summary: "", view: { text: "" }, recommendation: "none", evidence: [], quotes: [],
    explanation: { title: "Why", bullets: [], detail: null }, consequence: "", outcome: { source: "", verb: "", destination: "" },
    primaryRecommended: true, rank: 1, occurredAt: "2026-12-18",
    primary: { kind: "open_problem", label: "Review problem", opportunityId }, secondary: [],
    ...overrides,
  } as DecisionCard;
}
const open = { id: opportunityId, status: "needs_review" } as OpportunityView;
const committed = { id: opportunityId, status: "accepted" } as OpportunityView;
const problemCard = card();
const openActions = quickActionsFor(problemCard, open);
const committedActions = quickActionsFor(card({ kind: "delivery_canceled" }), committed);
const id = (text: string, actions = openActions, value = problemCard) => {
  const match = matchCommand(text, value, actions);
  return match?.kind === "action" ? match.actionId : match?.kind ?? null;
};

describe("plain commands work without the AI", () => {
  test.each([
    ["Commit this", "commit"], ["commit", "commit"], ["Let's do it", "commit"], ["go ahead", "commit"], ["Yes, commit", "commit"],
    ["Please work on it", "commit"], ["approve", "commit"], ["Build it", "commit"], ["prioritize this", "commit"],
    ["Not now", "defer"], ["defer it", "defer"], ["Park this until next quarter", "defer"], ["later", "defer"], ["put it on hold", "defer"],
    ["Decline", "decline"], ["decline, it's out of scope", "decline"], ["reject it", "decline"], ["We won't build this", "decline"], ["out of scope", "decline"], ["kill it", "decline"],
    ["Write a PRD", "doc-prd"], ["can you write a PRD?", "doc-prd"], ["draft the product requirements", "doc-prd"], ["PRD", "doc-prd"],
    ["write user stories", "doc-stories"], ["Acceptance criteria please", "doc-criteria"], ["write a bug report", "doc-bug"], ["problem brief", "doc-brief"],
    ["add it to jira", "commit"], ["Add it to the Jira board", "commit"], ["create tickets", "commit"],
    ["dismiss", "dismiss"], ["nothing to do", "dismiss"], ["ignore this", "dismiss"],
    ["what can you do?", "menu"], ["help", "menu"], ["What else could I do here?", "menu"], ["options", "menu"],
    ["attach the PDF to the Jira issue", "reply"], ["add the PRD to KAN-12 as a Word file", "reply"],
  ])("%p → %p", (text, expected) => {
    expect(id(text)).toBe(expected);
  });

  test("a committed problem goes straight to Jira work", () => {
    expect(id("add it to jira", committedActions)).toBe("send_to_jira");
    expect(id("create the jira work", committedActions)).toBe("send_to_jira");
    expect(id("send to Jira", committedActions)).toBe("send_to_jira");
    expect(id("write a PRD", committedActions)).toBe("doc-prd");
  });

  test("negations, questions and mixed answers go to the AI instead", () => {
    for (const text of ["don't commit", "do not decline this", "never write a PRD", "Should we commit?", "Who is asking, and how much revenue?",
      "What did customers say?", "why is this growing", "is a PRD a good idea?", "decline or maybe not now", "write a PRD and user stories",
      "tell me about the biggest customer", "track it"]) {
      expect(id(text)).toBeNull();
    }
  });

  test("yes and no answer match and duplicate questions", () => {
    const duplicate = card({
      kind: "possible_duplicate", category: "evidence",
      primary: { kind: "request", label: "Merge", body: { action: "merge-opportunities", targetOpportunityId: opportunityId, sourceOpportunityIds: ["x"], reason: "dup" }, done: "Merged." },
      secondary: [{ kind: "request", label: "Keep both", placement: "keep", body: { action: "dismiss-decision-card", cardId: "card-1", fingerprint: "fp" }, done: "Kept." }],
    });
    const actions = quickActionsFor(duplicate, null);
    expect(id("yes", actions, duplicate)).toBe("primary");
    expect(id("no", actions, duplicate)).toBe("secondary-0");
    expect(id("merge them", actions, duplicate)).toBe("primary");
    expect(id("no, keep them separate", actions, duplicate)).toBe("secondary-0");
    expect(id("they're different problems", actions, duplicate)).toBe("secondary-0");
    // A plain yes on a problem question is ambiguous, so the AI asks.
    expect(id("yes")).toBeNull();
  });

  test("a reason typed with the command is kept for the decision", () => {
    expect(reasonFrom("decline, it's out of scope")).toBe("It's out of scope");
    expect(reasonFrom("Not now because we need more evidence.")).toBe("We need more evidence");
    expect(reasonFrom("decline")).toBe("");
    expect(matchCommand("not now: too costly this quarter", problemCard, openActions)).toEqual({ kind: "action", actionId: "defer", reason: "Too costly this quarter" });
  });
});

describe("documents for other teams", () => {
  test.each([
    ["Write a business case", "doc-business"], ["make the case for leadership", "doc-business"],
    ["email the customers", "doc-update"], ["write a customer update", "doc-update"], ["Draft customer emails", "doc-update"],
    ["write a support article", "doc-support"], ["known issue article please", "doc-support"],
    ["release notes", "doc-release"], ["draft the launch announcement", "doc-release"],
    ["sales talk track", "doc-sales"], ["write a battlecard", "doc-sales"],
  ])("%p → %p", (text, expected) => {
    expect(id(text)).toBe(expected);
  });

  test("a business case and a customer update don't commit the problem first", () => {
    const business = openActions.find((action) => action.id === "doc-business")!;
    expect(business.consequence).not.toContain("Commits");
    expect(openActions.find((action) => action.id === "doc-release")!.consequence).toStartWith("Commits to this problem first");
  });
});

describe("chat wording", () => {
  test("action labels read as something to do, and bullets as bullets", async () => {
    const { actionPhrase, chatLines } = await import("../src/frontend/app/commands");
    expect(actionPhrase("Yes, add demand to KAN-6")).toBe("Add demand to KAN-6");
    expect(actionPhrase("No, keep them apart")).toBe("Keep them apart");
    expect(actionPhrase("Write a PRD")).toBe("Write a PRD");
    expect(chatLines("Both match.\n\n- Northpeak: freezes\n* Rural: lost notes")).toEqual(["Both match.", "• Northpeak: freezes", "• Rural: lost notes"]);
  });
});

describe("combining from the chat", () => {
  test("asking to combine offers the combine action, and guesses the problem meant", async () => {
    const { guessProblem } = await import("../src/frontend/app/commands");
    expect(id("combine with another problem")).toBe("combine");
    expect(id("this is the same as the invoice export problem")).toBe("combine");
    expect(id("duplicate of offline mode")).toBe("combine");
    const problems = [{ id: "a", title: "Bulk invoice export" }, { id: "b", title: "Offline mode for the technician app" }, { id: "c", title: "SSO with Okta" }];
    expect(guessProblem("same as the invoice export problem", problems)).toBe("a");
    expect(guessProblem("combine with offline", problems)).toBe("b");
    expect(guessProblem("combine with another problem", problems)).toBeNull();
  });

  test("suggestions follow where the problem stands", async () => {
    const { problemStarters } = await import("../src/frontend/app/starters");
    for (const status of ["needs_review", "accepted", "deferred"]) {
      for (const starter of problemStarters(status)) {
        const match = matchCommand(starter, problemCard, status === "accepted" ? committedActions : openActions);
        // Every suggestion either runs a real action, opens the menu, or is a question for the AI.
        if (!starter.endsWith("?")) expect(match).not.toBeNull();
      }
    }
  });
});

describe("adding a written document to Jira", () => {
  const withJira = {
    id: opportunityId, status: "accepted", linkedWork: null,
    delivery: [{ provider: "jira", parent: { title: "Site access", key: "KAN-12", url: "https://x.atlassian.net/browse/KAN-12", stateName: null, stateType: null }, tickets: { total: 2, done: 0, inProgress: 0, notStarted: 2, canceled: 0 }, overall: "not_started", updatedAt: "2026-12-20" }],
  } as unknown as OpportunityView;
  const prd = { id: "doc-1", opportunityId, type: "PRD", title: "Site access PRD", updatedAt: "2026-12-20", currentVersion: 1, content: "", citations: {} } as unknown as import("../src/shared/contracts").ArtifactView;
  const question = card({ kind: "delivery_canceled" });
  const actions = quickActionsFor(question, withJira, [], [prd]);

  test("an existing PRD is added to the Jira issue, not written again", () => {
    for (const text of ["attach the prd you created to the jira issue", "add the PRD to KAN-12", "send the PRD to Jira", "put the prd on the epic", "attach the document to the ticket"]) {
      expect(id(text, actions, question)).toBe("attach-doc-prd");
    }
    expect(actions.find((action) => action.id === "attach-doc-prd")?.label).toBe("Add the PRD to KAN-12");
  });

  test("writing a new document still writes one", () => {
    expect(id("write a PRD", actions, question)).toBe("doc-prd");
    expect(id("write a new PRD and add it to jira", actions, question)).not.toBe("attach-doc-prd");
  });

  test("a document that isn't written yet goes to the AI instead of being written", () => {
    expect(id("attach the user stories to the jira issue", actions, question)).toBeNull();
    expect(id("attach the prd you created to the jira issue", committedActions)).toBeNull();
  });
});
