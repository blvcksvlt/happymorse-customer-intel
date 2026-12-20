import { noCommitDocuments, type ArtifactType, type ArtifactView, type DecisionCard, type DecisionCardAction, type FeedbackView, type OpportunityView, type WorkflowAction } from "../../shared/contracts";

// The fixed set of real actions a Decision Inbox card can lead to. Ask Happy Morse only ever leads to one
// of these, whether a command matched it (commands.ts) or the AI proposed it, so nothing can be invented.

export type QuickRun =
  | { type: "request"; body: WorkflowAction; done: string; undo?: { body: WorkflowAction; done: string } }
  | { type: "decide"; opportunityId: string; choice: "accepted" | "deferred" | "rejected" }
  | { type: "send_to_jira"; opportunityId: string }
  // Moves every report of this problem into another one, picked in the chat before confirming.
  | { type: "combine"; opportunityId: string }
  // With no problem yet, `feedbackIds` are the customer reports to turn into one before committing and drafting.
  | { type: "document"; opportunityId: string | null; feedbackIds?: string[]; artifactType: ArtifactType }
  // Adds a document already written for this problem to its Jira work, as a comment.
  | { type: "attach"; artifactId: string; issueKey: string; issueUrl: string | null; opportunityId: string };

export type QuickAction = { id: string; label: string; consequence: string; run: QuickRun };

const decided = new Set(["accepted", "rejected", "deferred"]);
// Documents a committed problem can have, drafted from its customer evidence.
const documents: Array<{ id: string; type: ArtifactType; label: string; consequence: string }> = [
  { id: "doc-prd", type: "PRD", label: "Write a PRD", consequence: "Drafts a PRD from the customer reports, every claim cited. You can edit it or send it to Jira." },
  { id: "doc-brief", type: "Opportunity Brief", label: "Write a problem brief", consequence: "Drafts a one-page problem brief from the customer reports. You can edit it or send it to Jira." },
  { id: "doc-stories", type: "User Stories", label: "Write user stories", consequence: "Drafts user stories from the customer reports. You can edit them or send them to Jira." },
  { id: "doc-criteria", type: "Acceptance Criteria", label: "Write acceptance criteria", consequence: "Drafts acceptance criteria from the customer reports. You can edit them or send them to Jira." },
  { id: "doc-bug", type: "Bug Report", label: "Write a bug report", consequence: "Drafts a bug report from the customer reports. You can edit it or send it to Jira." },
  { id: "doc-business", type: "Business Case", label: "Write a business case", consequence: "Drafts a business case for leadership: the revenue at stake, the cost of waiting and a recommendation, every number cited." },
  { id: "doc-update", type: "Customer Update", label: "Write a customer update", consequence: "Drafts one email for each company that asked, saying where it stands. Nothing is sent: you review and send them." },
  { id: "doc-support", type: "Support Article", label: "Write a support article", consequence: "Drafts a customer-facing help article with symptoms, any workaround and agreed wording for support agents. No customer names." },
  { id: "doc-release", type: "Release Notes", label: "Write release notes", consequence: "Drafts customer-facing release notes and a short announcement for marketing. No customer names." },
  { id: "doc-sales", type: "Sales Talk Track", label: "Write a sales talk track", consequence: "Drafts honest wording for sales when prospects ask about this, and what not to promise." },
];

const problemQuestionKinds = new Set<DecisionCard["kind"]>(["revisit", "new_problem", "growing", "delivery_canceled"]);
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

/** The Jira issue a problem's work lives in: the parent Happy Morse created, or the Jira work it's linked to. */
export function problemJiraIssue(opportunity: OpportunityView): { key: string; url: string | null } | null {
  const sent = (opportunity.delivery ?? []).find((item) => item.provider === "jira" && item.parent?.key);
  if (sent?.parent?.key) return { key: sent.parent.key, url: sent.parent.url };
  const work = opportunity.linkedWork;
  if (work && work.source === "jira" && work.identifier) return { key: work.identifier, url: work.url };
  return null;
}

/** How a document is named in a sentence: "the PRD", "the problem brief". */
export function documentNoun(type: ArtifactType) {
  if (type === "PRD") return "PRD";
  if (type === "Opportunity Brief") return "problem brief";
  return type.toLowerCase();
}

/** The latest document of each type written for a problem. */
function latestDocuments(documents: ArtifactView[]) {
  const seen = new Set<ArtifactType>();
  return [...documents].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)).filter((item) => !seen.has(item.type) && seen.add(item.type));
}

export function quickActionsFor(card: DecisionCard, opportunity: OpportunityView | null, workFeedbackIds: string[] = [], problemDocuments: ArtifactView[] = []): QuickAction[] {
  const actions: QuickAction[] = [];
  if (card.primary.kind === "request") {
    actions.push({ id: "primary", label: primaryLabel(card, card.primary), consequence: card.consequence, run: { type: "request", body: card.primary.body, done: card.primary.done, undo: card.primary.undo } });
  }
  card.secondary.forEach((action, index) => {
    if (action.kind !== "request" || action.placement === "utility") return;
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
    // Only on a problem's own question: from a Jira work question, "combine" would be about the wrong thing.
    if (problemQuestionKinds.has(card.kind) && opportunity.status !== "merged") {
      actions.push({ id: "combine", label: "Combine with another problem", consequence: "Moves all of this problem’s reports into the problem you pick. Its decisions and documents stay in history.", run: { type: "combine", opportunityId: opportunity.id } });
    }
    const accepted = opportunity.status === "accepted";
    if (accepted) {
      actions.push({ id: "send_to_jira", label: "Create Jira work", consequence: "Plans a parent issue and child issues on your Jira board with the customer evidence. You review them before anything is created.", run: { type: "send_to_jira", opportunityId: opportunity.id } });
    }
    const issue = problemJiraIssue(opportunity);
    if (issue) {
      for (const written of latestDocuments(problemDocuments)) {
        const kind = documents.find((item) => item.type === written.type);
        if (!kind) continue;
        actions.push({
          id: `attach-${kind.id}`, label: `Add the ${documentNoun(written.type)} to ${issue.key}`,
          consequence: `Adds the latest version of “${written.title}” to ${issue.key} in Jira as a comment. Nothing else in Jira changes.`,
          run: { type: "attach", artifactId: written.id, issueKey: issue.key, issueUrl: issue.url, opportunityId: opportunity.id },
        });
      }
    }
    if (accepted || open) {
      for (const document of documents) {
        actions.push({
          id: document.id, label: document.label,
          consequence: accepted || noCommitDocuments.includes(document.type) ? document.consequence : `Commits to this problem first, then ${document.consequence.charAt(0).toLowerCase()}${document.consequence.slice(1)}`,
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
        consequence: noCommitDocuments.includes(document.type)
          ? `Turns these customer reports into a problem, then ${document.consequence.charAt(0).toLowerCase()}${document.consequence.slice(1)}`
          : `Turns these customer reports into a problem and commits to it, then ${document.consequence.charAt(0).toLowerCase()}${document.consequence.slice(1)}`,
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
