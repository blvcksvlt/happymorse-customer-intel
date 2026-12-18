import type { ArtifactType, DecisionCard, DecisionCardAction, OpportunityView, WorkflowAction } from "../../shared/contracts";

// The fixed set of real actions a Decision Inbox card can lead to. The agent only ever picks from this
// list (for the two Quick decision buttons, or when asked in the chat), so it can never invent an action.

export type QuickRun =
  | { type: "request"; body: WorkflowAction; done: string; undo?: { body: WorkflowAction; done: string } }
  | { type: "decide"; opportunityId: string; choice: "accepted" | "deferred" | "rejected" }
  | { type: "send_to_jira"; opportunityId: string }
  | { type: "document"; opportunityId: string; artifactType: ArtifactType };

export type QuickAction = { id: string; label: string; consequence: string; run: QuickRun };

const problemKinds = new Set<DecisionCard["kind"]>(["revisit", "new_problem", "growing", "delivery_canceled"]);
const decided = new Set(["accepted", "rejected", "deferred"]);
// Documents a committed problem can have, drafted from its customer evidence.
const documents: Array<{ id: string; type: ArtifactType; label: string; consequence: string }> = [
  { id: "doc-prd", type: "PRD", label: "Write a PRD", consequence: "Drafts a PRD from the customer reports, every claim cited. You can edit or approve it." },
  { id: "doc-brief", type: "Opportunity Brief", label: "Write a problem brief", consequence: "Drafts a one-page problem brief from the customer reports. You can edit or approve it." },
  { id: "doc-stories", type: "User Stories", label: "Write user stories", consequence: "Drafts user stories from the customer reports. You can edit or approve them." },
  { id: "doc-criteria", type: "Acceptance Criteria", label: "Write acceptance criteria", consequence: "Drafts acceptance criteria from the customer reports. You can edit or approve them." },
  { id: "doc-bug", type: "Bug Report", label: "Write a bug report", consequence: "Drafts a bug report from the customer reports. You can edit or approve it." },
];

const externalPushes = new Set(["push-jira-evidence", "push-linear-evidence"]);

/** The problem a card is about, when it is about one. */
export function cardOpportunityId(card: DecisionCard): string | null {
  for (const action of [card.primary, ...card.secondary]) {
    if (action.kind === "open_problem") return action.opportunityId;
    if (action.kind === "request") {
      const body = action.body as Record<string, unknown>;
      if (typeof body.opportunityId === "string") return body.opportunityId;
    }
  }
  return null;
}

// Plain words for the "no" side of each kind of question.
function secondaryLabel(card: DecisionCard, action: DecisionCardAction) {
  if (action.placement === "keep") {
    if (card.kind === "possible_duplicate") return "No, keep both problems";
    if (card.kind === "confirm_match") return "No, keep them apart";
  }
  if (card.kind === "possible_misplaced") return "Yes, it belongs here";
  if (card.kind === "critical_report") return "No, not worth tracking";
  if (card.kind === "work_demand" || card.kind === "shipped_work_demand") return "Nothing to do";
  return action.label;
}

function primaryLabel(card: DecisionCard, action: DecisionCardAction) {
  if (card.kind === "possible_duplicate") return "Yes, merge them";
  if (card.kind === "possible_misplaced") return "No, take it out";
  if (card.kind === "critical_report") return "Yes, track it as a problem";
  if (card.kind === "confirm_match" && action.kind === "request") return `Yes, ${action.label.charAt(0).toLowerCase()}${action.label.slice(1)}`;
  return action.label;
}

export function quickActionsFor(card: DecisionCard, opportunity: OpportunityView | null): QuickAction[] {
  const actions: QuickAction[] = [];
  if (card.primary.kind === "request" && !externalPushes.has(card.primary.body.action)) {
    actions.push({ id: "primary", label: primaryLabel(card, card.primary), consequence: card.consequence, run: { type: "request", body: card.primary.body, done: card.primary.done, undo: card.primary.undo } });
  }
  card.secondary.forEach((action, index) => {
    if (action.kind !== "request" || externalPushes.has(action.body.action) || action.placement === "utility") return;
    actions.push({
      id: `secondary-${index}`,
      label: secondaryLabel(card, action),
      consequence: action.placement === "keep" ? "Records that these are different. Happy Morse won’t suggest it again." : "Clears this question from the inbox. Nothing else changes.",
      run: { type: "request", body: action.body, done: action.done, undo: action.undo },
    });
  });
  if (opportunity) {
    const open = !decided.has(opportunity.status) || card.kind === "revisit";
    if (open) {
      actions.push({ id: "commit", label: "Work on it now", consequence: "Shows the strongest case against it first, then records the decision and drafts a problem brief.", run: { type: "decide", opportunityId: opportunity.id, choice: "accepted" } });
      actions.push({ id: "defer", label: "Not now", consequence: "Saves it as Not now. It comes back when more customers ask.", run: { type: "decide", opportunityId: opportunity.id, choice: "deferred" } });
      actions.push({ id: "decline", label: "Decline", consequence: "Records why it won’t be done, so it isn’t reopened without new evidence.", run: { type: "decide", opportunityId: opportunity.id, choice: "rejected" } });
    }
    if (opportunity.status === "accepted") {
      actions.push({ id: "send_to_jira", label: "Create Jira work", consequence: "Plans a parent issue and child issues on your Jira board with the customer evidence. You review them before anything is created.", run: { type: "send_to_jira", opportunityId: opportunity.id } });
      for (const document of documents) {
        actions.push({ id: document.id, label: document.label, consequence: document.consequence, run: { type: "document", opportunityId: opportunity.id, artifactType: document.type } });
      }
    }
  }
  if (!actions.some((action) => action.run.type === "request" && action.run.body.action === "dismiss-decision-card")) {
    actions.push({
      id: "dismiss",
      label: "Nothing to do",
      consequence: "Clears this question from the inbox. Nothing else changes.",
      run: { type: "request", body: { action: "dismiss-decision-card", cardId: card.id, fingerprint: card.fingerprint }, done: "Cleared from your inbox.", undo: { body: { action: "restore-decision-card", cardId: card.id }, done: "Back in your inbox." } },
    });
  }
  return actions;
}

/** The two buttons shown before the agent answers, or when it can't. */
export function defaultPicks(card: DecisionCard, actions: QuickAction[]): string[] {
  const ids = actions.map((action) => action.id);
  const has = (id: string) => ids.includes(id);
  if (problemKinds.has(card.kind) && has("commit")) return ["commit", "defer"];
  if (has("send_to_jira") && card.kind === "delivery_canceled") return ["send_to_jira", "defer"];
  const first = has("primary") ? "primary" : ids[0]!;
  const second = ids.find((id) => id !== first && (id.startsWith("secondary") || id === "dismiss")) ?? ids.find((id) => id !== first);
  return second ? [first, second] : [first];
}

/** Keeps the agent's picks only when they are two different actions from the list. */
export function acceptPicks(raw: unknown, actions: QuickAction[]): Array<{ id: string; label: string }> | null {
  if (!Array.isArray(raw)) return null;
  const picks: Array<{ id: string; label: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { id, label } = item as { id?: unknown; label?: unknown };
    const action = actions.find((candidate) => candidate.id === id);
    if (!action || picks.some((pick) => pick.id === action.id)) continue;
    const text = typeof label === "string" ? label.replace(/\s+/g, " ").trim() : "";
    picks.push({ id: action.id, label: text.length >= 2 && text.length <= 40 ? text : action.label });
  }
  return picks.length === 2 ? picks : null;
}
