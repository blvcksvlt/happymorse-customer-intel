import type { ArtifactType, DecisionCard, DecisionCardAction, FeedbackView, OpportunityView, WorkflowAction } from "../../shared/contracts";

// The fixed set of real actions a Decision Inbox card can lead to. The agent only ever picks from this
// list (for the two Quick decision buttons, or when asked in the chat), so it can never invent an action.

export type QuickRun =
  | { type: "request"; body: WorkflowAction; done: string; undo?: { body: WorkflowAction; done: string } }
  | { type: "decide"; opportunityId: string; choice: "accepted" | "deferred" | "rejected" }
  | { type: "send_to_jira"; opportunityId: string }
  // With no problem yet, `feedbackIds` are the customer reports to turn into one before committing and drafting.
  | { type: "document"; opportunityId: string | null; feedbackIds?: string[]; artifactType: ArtifactType };

export type QuickAction = { id: string; label: string; consequence: string; run: QuickRun };

const problemKinds = new Set<DecisionCard["kind"]>(["revisit", "new_problem", "growing", "delivery_canceled"]);
const decided = new Set(["accepted", "rejected", "deferred"]);
// Documents a committed problem can have, drafted from its customer evidence.
const documents: Array<{ id: string; type: ArtifactType; label: string; consequence: string }> = [
  { id: "doc-prd", type: "PRD", label: "Write a PRD", consequence: "Drafts a PRD from the customer reports, every claim cited. You can edit it or send it to Jira." },
  { id: "doc-brief", type: "Opportunity Brief", label: "Write a problem brief", consequence: "Drafts a one-page problem brief from the customer reports. You can edit it or send it to Jira." },
  { id: "doc-stories", type: "User Stories", label: "Write user stories", consequence: "Drafts user stories from the customer reports. You can edit them or send them to Jira." },
  { id: "doc-criteria", type: "Acceptance Criteria", label: "Write acceptance criteria", consequence: "Drafts acceptance criteria from the customer reports. You can edit them or send them to Jira." },
  { id: "doc-bug", type: "Bug Report", label: "Write a bug report", consequence: "Drafts a bug report from the customer reports. You can edit it or send it to Jira." },
];

// Posting evidence to an issue is left to the issue's Customer evidence panel, never an inbox button.
const externalPushes = new Set(["push-jira-evidence"]);

const workKinds = new Set<DecisionCard["kind"]>(["work_demand", "shipped_work_demand"]);

function cardWorkIds(card: DecisionCard) {
  return [card.primary, ...card.secondary].flatMap((action) => action.kind === "open_work" ? [action.contextItemId] : []);
}

/** The customer reports matched to the Jira work a card is about. */
export function cardWorkFeedback(card: DecisionCard, feedback: FeedbackView[]): FeedbackView[] {
  const workIds = cardWorkIds(card);
  if (workIds.length === 0) return [];
  return feedback.filter((item) => item.matchedContext.some((match) => workIds.includes(match.id)));
}

/**
 * The problem a card is about: named on the card, or for a Jira work question, the problem linked to
 * that work, or failing that the problem most of the work's customer reports belong to.
 */
export function cardOpportunity(card: DecisionCard, opportunities: OpportunityView[], feedback: FeedbackView[] = []): OpportunityView | null {
  const id = cardOpportunityId(card);
  if (id) return opportunities.find((item) => item.id === id) ?? null;
  const workIds = cardWorkIds(card);
  if (workIds.length === 0) return null;
  const live = opportunities.filter((item) => item.status !== "merged");
  const linked = live.filter((item) => (item.linkedWork && workIds.includes(item.linkedWork.id)) || item.relatedContext?.some((context) => workIds.includes(context.id)));
  if (linked.length) return [...linked].sort((left, right) => right.feedbackCount - left.feedbackCount)[0]!;
  const counts = new Map<string, number>();
  for (const item of cardWorkFeedback(card, feedback)) if (item.opportunity) counts.set(item.opportunity.id, (counts.get(item.opportunity.id) ?? 0) + 1);
  const best = [...counts].sort((left, right) => right[1] - left[1])[0];
  return best ? live.find((item) => item.id === best[0]) ?? null : null;
}

/** The problem id a card names directly. */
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
  if (workKinds.has(card.kind)) return "Hide for now";
  return action.label;
}

function primaryLabel(card: DecisionCard, action: DecisionCardAction) {
  if (card.kind === "possible_duplicate") return "Yes, merge them";
  if (card.kind === "possible_misplaced") return "No, take it out";
  if (card.kind === "critical_report") return "Yes, track it as a problem";
  if (card.kind === "confirm_match" && action.kind === "request") return `Yes, ${action.label.charAt(0).toLowerCase()}${action.label.slice(1)}`;
  return action.label;
}

export function quickActionsFor(card: DecisionCard, opportunity: OpportunityView | null, workFeedbackIds: string[] = []): QuickAction[] {
  const actions: QuickAction[] = [];
  if (card.primary.kind === "request" && !externalPushes.has(card.primary.body.action)) {
    actions.push({ id: "primary", label: primaryLabel(card, card.primary), consequence: card.consequence, run: { type: "request", body: card.primary.body, done: card.primary.done, undo: card.primary.undo } });
  }
  card.secondary.forEach((action, index) => {
    if (action.kind !== "request" || externalPushes.has(action.body.action) || action.placement === "utility") return;
    actions.push({
      id: `secondary-${index}`,
      label: secondaryLabel(card, action),
      consequence: action.placement === "keep" && (card.kind === "possible_duplicate" || card.kind === "confirm_match")
        ? "Records that these are different. Happy Morse won’t suggest it again."
        : workKinds.has(card.kind) ? "Hides this question until customer demand changes. Nothing else changes." : "Clears this question from the inbox. Nothing else changes.",
      run: { type: "request", body: action.body, done: action.done, undo: action.undo },
    });
  });
  if (opportunity) {
    const open = !decided.has(opportunity.status) || card.kind === "revisit";
    if (open) {
      actions.push({ id: "commit", label: "Work on it now", consequence: "Records the decision with today’s customer evidence and drafts a problem brief.", run: { type: "decide", opportunityId: opportunity.id, choice: "accepted" } });
      actions.push({ id: "defer", label: "Not now", consequence: "Saves it as Not now. It comes back when more customers ask.", run: { type: "decide", opportunityId: opportunity.id, choice: "deferred" } });
      actions.push({ id: "decline", label: "Decline", consequence: "Records why it won’t be done, so it isn’t reopened without new evidence.", run: { type: "decide", opportunityId: opportunity.id, choice: "rejected" } });
    }
    const accepted = opportunity.status === "accepted";
    if (accepted) {
      actions.push({ id: "send_to_jira", label: "Create Jira work", consequence: "Plans a parent issue and child issues on your Jira board with the customer evidence. You review them before anything is created.", run: { type: "send_to_jira", opportunityId: opportunity.id } });
    }
    if (accepted || open) {
      for (const document of documents) {
        actions.push({
          id: document.id, label: document.label,
          consequence: accepted ? document.consequence : `Commits to this problem first, then ${document.consequence.charAt(0).toLowerCase()}${document.consequence.slice(1)}`,
          run: { type: "document", opportunityId: opportunity.id, artifactType: document.type },
        });
      }
    }
  }
  if (!opportunity && workFeedbackIds.length > 0) {
    const feedbackIds = workFeedbackIds.slice(0, 500);
    actions.push({
      id: "track", label: "Track as a problem",
      consequence: "Turns these customer reports into a Customer Problem you can decide on. The Jira work stays as it is.",
      run: { type: "request", body: { action: "move-feedback", feedbackIds, to: { type: "new_opportunity" }, reason: "Tracked from customer demand on Jira work." }, done: "Now tracked as a Customer Problem." },
    });
    for (const document of documents) {
      actions.push({
        id: document.id, label: document.label,
        consequence: `Turns these customer reports into a problem and commits to it, then ${document.consequence.charAt(0).toLowerCase()}${document.consequence.slice(1)}`,
        run: { type: "document", opportunityId: null, feedbackIds, artifactType: document.type },
      });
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
  if (workKinds.has(card.kind)) {
    const lead = has("commit") ? "commit" : has("track") ? "track" : has("doc-prd") ? "doc-prd" : null;
    const hide = ids.find((id) => id.startsWith("secondary") || id === "dismiss");
    if (lead && hide) return [lead, hide];
  }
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
