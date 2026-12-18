import { formatArr } from "./customer-accounts";
import { computeImpact, trendWindowDays } from "./impact";
import { demandOutpacesPlanning } from "./work-planning";
import type {
  DecisionCard,
  DecisionCardAction,
  DecisionCardRecommendation,
  DieMatchReviewView,
  FeedbackView,
  OpportunityView,
  ProductContextItemView,
} from "./contracts";

// The PM's decision list. Every card asks one question, says what Happy Morse thinks of the facts, and
// offers actions whose wording matches what they do.
//
// The split of responsibility is deliberate and must stay this way:
//   * Analysis (AI) supplies meaning: what a report is about, whether two things match, how sure it is.
//   * This file (code) decides everything the product does: which card exists, what it asks, which
//     actions are offered, which one is recommended, what needs confirming, and what can be undone.
//   * The PM decides anything consequential.
// Nothing here reads a model's free text to choose behaviour, and the browser never invents an action.

const dayMs = 86_400_000;
const retiredWork = /^(cancel+ed|duplicate|won'?t (do|fix)|not planned|obsolete)$/i;
const severityRank: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };

// Words that describe how Happy Morse works rather than what it found. Model text containing any of
// them is dropped instead of being shown to a PM.
const internalVocabulary = /\b(die|verifier|verification|semantic|retrieval|retrieve[ds]?|embedding|threshold|policy|policies|matcher|pipeline|workflow|candidate|product[- ]context|confidence score)\b/i;

export type SimilarOpportunityPair = { leftId: string; rightId: string; similarity: number };
export type EvidenceFit = { opportunityId: string; feedbackId: string; similarity: number };

export type DecisionCardInput = {
  now: Date;
  opportunities: OpportunityView[];
  feedback: FeedbackView[];
  productContext: ProductContextItemView[];
  matchReviews: DieMatchReviewView[];
  similarPairs: SimilarOpportunityPair[];
  evidenceFit: EvidenceFit[];
  dismissals: Map<string, string>;
  // Every boundary the inbox uses is configured policy, loaded and passed in by the caller. The card
  // builder owns no cutoffs of its own.
  policies: {
    minimumImpact: number;
    urgentReportRecencyDays: number;
    duplicateSimilarity: number;
    outlierSimilarity: number;
    misplacedMinimumGap: number;
    duplicateRecommendationSimilarity: number;
    misplacedRecommendationDelta: number;
  };
};

type Evidence = DecisionCard["evidence"];

// The only place that turns a recommendation state into visual emphasis. "none" means no judgement was
// involved — a rule fired on recorded facts — so the card may still lead with its action.
function leads(recommendation: DecisionCardRecommendation) {
  return recommendation === "recommended" || recommendation === "none";
}

function money(value: number | null | undefined, currency: string | null) {
  return value ? formatArr(value, currency) : null;
}

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

function workSourceLabel(source: string) {
  const normalized = source.trim().toLowerCase();
  if (normalized.includes("linear")) return "Linear";
  if (normalized.includes("jira")) return "Jira";
  if (normalized.includes("azure")) return "Azure DevOps";
  if (normalized.includes("github")) return "GitHub";
  if (normalized.includes("trello")) return "Trello";
  return source || "product board";
}

function normalizeTitle(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function percent(value: number) {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

function decisionLabel(value: string) {
  if (value === "accepted") return "Committed";
  if (value === "deferred") return "Not now";
  if (value === "rejected") return "Declined";
  return value;
}

function whenText(value: string | null | undefined, now: Date) {
  if (!value) return null;
  const days = Math.floor((now.getTime() - new Date(value).getTime()) / dayMs);
  if (!Number.isFinite(days)) return null;
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  return new Date(value).toISOString().slice(0, 10);
}

// Model wording is only ever passed through when it reads like something a PM would say.
function pmSafe(text: string | null | undefined) {
  const value = (text ?? "").trim();
  if (value.length < 12 || internalVocabulary.test(value)) return null;
  return value;
}

function quotesFrom(items: Array<{ feedbackText: string; customerName: string; company: string }>) {
  return items.map((item) => ({ text: item.feedbackText, who: `${item.customerName} · ${item.company}` }));
}

// Hiding is always reversible, so it never asks and always offers Undo.
function dismiss(card: { id: string; fingerprint: string }, label: string, placement: "keep" | "dismiss" = "dismiss"): DecisionCardAction {
  return {
    kind: "request",
    label,
    placement,
    body: { action: "dismiss-decision-card", cardId: card.id, fingerprint: card.fingerprint },
    done: "Hidden until something changes.",
    undo: { body: { action: "restore-decision-card", cardId: card.id }, done: "Back in your inbox." },
  };
}

// The quotes a PM should read first: biggest customers, most severe, most recent.
export function strongestEvidence<T extends { arr: number | null; severity?: string | null; occurredAt: string; company: string }>(items: T[], limit: number) {
  const seen = new Set<string>();
  return [...items]
    .sort((left, right) => (right.arr ?? 0) - (left.arr ?? 0)
      || (severityRank[right.severity ?? ""] ?? 0) - (severityRank[left.severity ?? ""] ?? 0)
      || right.occurredAt.localeCompare(left.occurredAt))
    .filter((item) => {
      const key = item.company.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}

function workPhrase(item: ProductContextItemView) {
  const status = item.status.toLowerCase();
  switch (item.type) {
    case "roadmap_item": return `on the roadmap (${status})`;
    case "backlog_item": return `in the backlog (${status})`;
    case "known_bug": return `a known bug (${status})`;
    case "feature": return `an existing feature (${status})`;
    default: return `already tracked (${status})`;
  }
}

function workLabel(item: ProductContextItemView) {
  return item.demand.identifier ? `${item.demand.identifier} ${item.title}` : item.title;
}

function linearEvidencePreview(item: ProductContextItemView, linked: FeedbackView[], now: Date) {
  const headline = `**${item.feedbackCount} customer ${item.feedbackCount === 1 ? "request" : "requests"} from ${item.demand.accountCount} ${item.demand.accountCount === 1 ? "account" : "accounts"}${item.demand.totalArr > 0 ? ` totalling ${formatArr(item.demand.totalArr, item.demand.currency)} ARR` : ""}.**`;
  const quotes = [...linked]
    .sort((left, right) => (right.account?.arr ?? 0) - (left.account?.arr ?? 0) || right.occurredAt.localeCompare(left.occurredAt))
    .slice(0, 5)
    .map((feedback) => `> ${feedback.feedbackText.replace(/\s+/g, " ").slice(0, 280)}\n> — ${feedback.customerName}, ${feedback.company}${feedback.account?.arr ? ` (${formatArr(feedback.account.arr, item.demand.currency)} ARR)` : ""}`)
    .join("\n\n");
  return `## Customer evidence (Happy Morse)\n\n${headline}\n\n${quotes}\n\n_Updated ${now.toISOString().slice(0, 10)} after PM approval._`;
}

// Countable facts only. Interpretation belongs in the card's view, never here.
function problemEvidence(opportunity: OpportunityView, now: Date): Evidence {
  const arr = money(opportunity.totalArr, opportunity.currency);
  const worst = opportunity.supportingFeedback.reduce((max, item) => Math.max(max, severityRank[item.severity ?? ""] ?? 0), 0);
  const urgent = opportunity.supportingFeedback.some((item) => item.urgency === "immediate");
  const last = whenText(opportunity.lastSeenAt, now);
  return [
    { label: "Companies", value: String(opportunity.affectedAccounts.length) },
    ...(arr ? [{ label: "ARR affected", value: arr }] : []),
    { label: "Reports", value: String(opportunity.feedbackCount) },
    ...(worst >= 2 || urgent ? [{ label: "Worst report", value: urgent ? "Urgent" : worst === 3 ? "Critical" : "High severity" }] : []),
    ...(last ? [{ label: "Last report", value: last }] : []),
  ];
}

function workEvidence(item: ProductContextItemView, now: Date): Evidence {
  const arr = money(item.demand.totalArr, item.demand.currency);
  const last = whenText(item.demand.lastEvidenceAt, now);
  return [
    { label: "Companies asking", value: String(item.demand.accountCount) },
    ...(arr ? [{ label: "ARR asking", value: arr }] : []),
    { label: "Reports", value: String(item.feedbackCount) },
    { label: "Work status", value: item.status },
    ...(item.planningSummary ? [{ label: "Team plan", value: item.planningSummary }] : []),
    ...(last ? [{ label: "Last report", value: last }] : []),
  ];
}

function opportunityCards(input: DecisionCardInput): DecisionCard[] {
  const cards: DecisionCard[] = [];
  for (const opportunity of input.opportunities) {
    const decided = ["accepted", "rejected", "deferred"].includes(opportunity.status);
    const quotes = quotesFrom(strongestEvidence(opportunity.supportingFeedback, 2));
    const evidence = problemEvidence(opportunity, input.now);
    if (opportunity.status === "reconsider") {
      const card = { id: `revisit:${opportunity.id}`, fingerprint: `evidence:${opportunity.feedbackCount}` };
      const previous = opportunity.latestDecision;
      cards.push({
        ...card,
        kind: "revisit",
        category: "product_decision",
        badge: "Revisit a decision",
        question: `Should we reconsider “${opportunity.title}”?`,
        subject: opportunity.title,
        summary: opportunity.surfacedReason ?? "The condition you set when you chose Not now has now been met.",
        view: { text: "What you were waiting for has happened, so this decision is worth another look." },
        recommendation: "none",
        evidence,
        quotes,
        explanation: {
          title: "What changed",
          bullets: [
            ...(previous ? [`You chose “${decisionLabel(previous.decision)}” on ${previous.createdAt.slice(0, 10)}${previous.rationale ? `: ${previous.rationale}` : ""}`] : []),
            ...(previous?.reconsiderationCondition ? [`You asked to revisit ${previous.reconsiderationCondition}`] : []),
            opportunity.headline,
          ],
          detail: null,
        },
        consequence: "Opens the problem, where you can keep your decision or change it. Nothing is sent outside Happy Morse.",
        outcome: { source: "Current decision", verb: "Review", destination: "Decision workspace", destinationKind: "decision", note: "Nothing changes until you choose." },
        primaryRecommended: leads("none"),
        rank: 200 + opportunity.impactScore,
        occurredAt: opportunity.lastSeenAt,
        primary: { kind: "open_problem", label: "Review decision", opportunityId: opportunity.id },
        secondary: [dismiss(card, "Keep current decision", "keep")],
      });
      continue;
    }
    if (decided || !opportunity.inboxState) continue;
    // The same two-week window impact scoring uses for trends, rather than a second definition of "new".
    const isNew = input.now.getTime() - new Date(opportunity.createdAt).getTime() <= trendWindowDays * dayMs;
    const growing = opportunity.trend === "growing";
    const card = { id: `problem:${opportunity.id}`, fingerprint: `evidence:${opportunity.feedbackCount}` };
    cards.push({
      ...card,
      kind: growing ? "growing" : "new_problem",
      category: "product_decision",
      badge: growing ? "Growing problem" : isNew ? "New problem" : "Needs a decision",
      question: growing ? `Does “${opportunity.title}” need attention now?` : `Should we work on “${opportunity.title}”?`,
      subject: opportunity.title,
      summary: opportunity.headline,
      view: {
        text: growing
          ? `More customers are reporting this than two weeks ago${opportunity.planningGap ? ", and it is planned lower than the demand suggests" : ""}.`
          : isNew
            ? "This is new, and enough customers have reported it that it is worth a decision."
            : "Enough customers have reported this that it is worth a decision.",
      },
      recommendation: "none",
      evidence: growing
        ? [{ label: "Reports (2 weeks)", value: `${opportunity.impact.recentEvidence} vs ${opportunity.impact.previousEvidence} before` }, ...evidence]
        : evidence,
      quotes,
      explanation: {
        title: "Why this needs attention",
        bullets: [...(opportunity.planningGap ? [opportunity.planningGap] : []), ...opportunity.impact.explanation],
        detail: null,
      },
      consequence: "Opens the problem, where you choose Commit, Not now, or Decline. Nothing is sent outside Happy Morse.",
      outcome: { source: "Customer problem", verb: "Review", destination: "Decision workspace", destinationKind: "decision", note: "Nothing changes until you choose." },
      primaryRecommended: leads("none"),
      rank: opportunity.impactScore + (growing ? 15 : isNew ? 10 : 0) + (opportunity.planningGap ? 10 : 0),
      occurredAt: isNew ? opportunity.createdAt : opportunity.lastSeenAt,
      primary: { kind: "open_problem", label: "Review problem", opportunityId: opportunity.id },
      secondary: [dismiss(card, "Decide later", "keep")],
    });
  }
  return cards;
}

function criticalReportCards(input: DecisionCardInput): DecisionCard[] {
  return input.feedback.flatMap((feedback) => {
    const analysis = feedback.analysis;
    const critical = analysis?.productRelevant && (analysis.severity === "critical" || analysis.urgency === "immediate");
    if (!critical || feedback.opportunity || feedback.matchedContext.length || feedback.attentionDismissedAt || feedback.analysisStatus !== "completed") return [];
    // How long an unmatched urgent report keeps asking for a decision is configured, not decided here.
    if (input.now.getTime() - new Date(feedback.occurredAt).getTime() > input.policies.urgentReportRecencyDays * dayMs) return [];
    const arr = money(feedback.account?.arr, feedback.account?.currency ?? null);
    const when = whenText(feedback.occurredAt, input.now);
    return [{
      id: `critical:${feedback.id}`,
      fingerprint: "once",
      kind: "critical_report" as const,
      category: "product_decision" as const,
      badge: "Urgent report",
      question: "Should we track this as a new problem?",
      subject: analysis!.underlyingProblem,
      summary: `${feedback.customerName} at ${feedback.company} reported this, and it does not match any problem or work you already track.`,
      view: { text: "This reads as urgent, and nothing you track covers it yet." },
      recommendation: "none" as const,
      evidence: [
        { label: "Company", value: feedback.company },
        ...(arr ? [{ label: "ARR", value: arr }] : []),
        { label: "Reported severity", value: analysis!.severity },
        { label: "Reported urgency", value: analysis!.urgency },
        ...(when ? [{ label: "Reported", value: when }] : []),
      ],
      quotes: [{ text: feedback.feedbackText, who: `${feedback.customerName} · ${feedback.company}` }],
      explanation: {
        title: "Why this was flagged",
        bullets: [`Nothing in your problems or backlog matched it.`],
        detail: pmSafe(analysis!.pmExplanation),
      },
      consequence: "Creates a problem with this report as its first evidence, so later reports can join it. Nothing is sent outside Happy Morse.",
      outcome: { source: "Urgent report", verb: "Create", destination: "New customer problem", destinationKind: "problem", note: "Later matching reports can join it." },
      primaryRecommended: leads("none"),
      rank: 150,
      occurredAt: feedback.occurredAt,
      primary: {
        kind: "request" as const,
        label: "Create problem",
        body: { action: "move-feedback" as const, feedbackIds: [feedback.id], to: { type: "new_opportunity" as const }, reason: "Tracked from an urgent report." },
        done: "Now tracked as a problem.",
      },
      secondary: [dismiss({ id: `critical:${feedback.id}`, fingerprint: "once" }, "Leave ungrouped", "keep")],
    }];
  });
}

function workCards(input: DecisionCardInput): DecisionCard[] {
  const linkedFeedbackFor = (item: ProductContextItemView) => input.feedback.filter((feedback) => feedback.matchedContext.some((context) => context.id === item.id));
  const cards: DecisionCard[] = [];
  for (const item of input.productContext) {
    if (["product_area", "product_strategy"].includes(item.type) || item.feedbackCount === 0 || retiredWork.test(item.status.trim())) continue;
    const linked = linkedFeedbackFor(item);
    const quotes = quotesFrom(strongestEvidence(linked.map((feedback) => ({ ...feedback, arr: feedback.account?.arr ?? null, severity: feedback.analysis?.severity })), 2));
    const arr = money(item.demand.totalArr, item.demand.currency);
    // Linear and Jira issues can receive the evidence as a comment, after the PM confirms it.
    const tracker = item.source === "linear" ? "Linear" : item.source === "jira" ? "Jira" : null;
    const isLinear = tracker !== null;
    const pushAction = tracker === "Jira" ? "push-jira-evidence" as const : "push-linear-evidence" as const;
    const label = workLabel(item);
    if (item.demand.completed && item.demand.newDemandSinceCompletion > 0) {
      const count = item.demand.newDemandSinceCompletion;
      const card = { id: `shipped:${item.id}`, fingerprint: `after-completion:${count}` };
      cards.push({
        ...card,
        kind: "shipped_work_demand",
        category: "existing_work",
        badge: "Reported after shipping",
        question: `Are customers still hitting “${item.title}” after it shipped?`,
        subject: label,
        summary: `${plural(count, "customer report")} arrived after this was marked ${item.status.toLowerCase()}.`,
        view: { text: "The fix may not have covered what these customers need." },
        recommendation: "none",
        evidence: [
          { label: "Reports since shipping", value: String(count) },
          { label: "Companies", value: String(item.demand.accountCount) },
          ...(arr ? [{ label: "ARR affected", value: arr }] : []),
          { label: "Marked", value: `${item.status}${item.sourceUpdatedAt ? ` on ${item.sourceUpdatedAt.slice(0, 10)}` : ""}` },
        ],
        quotes,
        explanation: {
          title: "What happened after it shipped",
          bullets: [
            `Marked ${item.status.toLowerCase()}${item.sourceUpdatedAt ? ` on ${item.sourceUpdatedAt.slice(0, 10)}` : ""}`,
            `${plural(count, "report")} from ${plural(item.demand.accountCount, "company", "companies")} since then`,
          ],
          detail: null,
        },
        consequence: isLinear
          ? `Prepares a comment on ${label} in ${tracker} with these reports. You see the exact comment and confirm before anything is posted.`
          : "Opens the work item so you can read the reports. Nothing is sent outside Happy Morse.",
        outcome: isLinear
          ? { source: `${plural(count, "new report")}`, verb: "Preview update", destination: `${tracker} · ${item.demand.identifier ?? item.title}`, destinationKind: "external", note: "Posts only after confirmation." }
          : { source: `${plural(count, "new report")}`, verb: "Review", destination: label, destinationKind: "work", note: "Nothing is sent outside Happy Morse." },
        primaryRecommended: leads("none"),
        rank: 120 + count * 5,
        occurredAt: item.demand.lastEvidenceAt ?? item.updatedAt,
        primary: isLinear
          ? {
            kind: "request",
            label: `Review ${tracker} update`,
            body: { action: pushAction, contextItemId: item.id, approvalConfirmed: true },
            confirm: `Post a summary of these ${plural(count, "customer report")} as a comment on ${label} in ${tracker}?`,
            preview: { title: `Comment on ${label}`, body: linearEvidencePreview(item, linked, input.now) },
            confirmLabel: `Post to ${tracker}`,
            done: `Shared in ${tracker}.`,
          }
          : { kind: "open_work", label: "Review work item", contextItemId: item.id },
        secondary: [
          ...(item.url ? [{ kind: "open_url" as const, label: "Open work item", url: item.url, placement: "utility" as const }] : []),
          dismiss(card, "Not now", "keep"),
        ],
      });
      continue;
    }
    if (item.demand.completed || item.demand.accountCount < 2) continue;
    if (isLinear && item.demand.pushedAt && !item.demand.evidenceChangedSincePush) continue;
    const impact = computeImpact(linked.map((feedback) => ({
      occurredAt: new Date(feedback.occurredAt), company: feedback.company, accountId: feedback.account?.id ?? null, arr: feedback.account?.arr ?? null,
      currency: feedback.account?.currency ?? null, segment: feedback.account?.segment ?? null, severity: feedback.analysis?.severity ?? null, urgency: feedback.analysis?.urgency ?? null,
    })), input.now);
    if (impact.score < input.policies.minimumImpact) continue;
    const segments = Object.entries(impact.factors.segments).filter(([segment]) => segment !== "Unknown").sort((left, right) => right[1] - left[1]);
    const who = segments[0] && segments[0][1] === impact.accountCount ? `${segments[0][0]} customers` : "Customers";
    const gap = demandOutpacesPlanning({ planning: item.planning, impactScore: impact.score, completed: item.demand.completed, now: input.now });
    const shared = Boolean(item.demand.pushedAt);
    // A change in priority or schedule is new information, so it brings back a dismissed card.
    const card = { id: `demand:${item.id}`, fingerprint: `evidence:${item.feedbackCount}${item.planningSummary ? `|${item.planningSummary}` : ""}` };
    const copyText = [
      `Customer demand for ${label}`,
      `${plural(item.demand.accountCount, "company", "companies")}${arr ? ` · ${arr} ARR` : ""}: ${item.affectedAccounts.join(", ")}`,
      ...quotes.map((quote) => `“${quote.text}” — ${quote.who}`),
    ].join("\n");
    cards.push({
      ...card,
      kind: "work_demand",
      category: "existing_work",
      badge: gap ? "Demand vs plan" : "Customer demand",
      question: gap
        ? `Is “${item.title}” planned lower than customers need?`
        : shared
          ? `Should the team see the new demand for “${item.title}”?`
          : `Should the team see the customer demand for “${item.title}”?`,
      subject: label,
      summary: `${who} are asking for this: ${plural(item.demand.accountCount, "company", "companies")}${arr ? ` worth ${arr} ARR` : ""}. It is ${workPhrase(item)}.`,
      view: {
        text: gap
          ? "Customer demand looks higher than the priority or schedule this work has."
          : shared
            ? "New customer evidence has arrived since you last shared it."
            : "Customers are pushing on work you already track, so the team may not know how much demand there is.",
      },
      recommendation: "none",
      evidence: workEvidence(item, input.now),
      quotes,
      explanation: {
        title: "Why this may need attention",
        bullets: [
          ...(gap ? [gap] : []),
          ...(item.planning?.estimate ? [`Estimated at ${item.planning.estimate} points.`] : []),
          ...(shared && item.demand.pushedFeedbackCount ? [`You last shared ${plural(item.demand.pushedFeedbackCount, "report")} on ${item.demand.pushedAt!.slice(0, 10)}.`] : []),
          ...impact.factors.explanation,
        ],
        detail: null,
      },
      consequence: isLinear
        ? `Prepares a customer demand comment on ${label} in ${tracker}. You see the exact comment and confirm before anything is posted.`
        : `Opens ${label} with its linked customer evidence. Nothing is sent outside Happy Morse.`,
      outcome: isLinear
        ? { source: "Customer demand", verb: "Preview update", destination: `${tracker} · ${item.demand.identifier ?? item.title}`, destinationKind: "external", note: "Posts only after confirmation." }
        : { source: "Customer demand", verb: "Review", destination: label, destinationKind: "work", note: "Nothing is sent outside Happy Morse." },
      primaryRecommended: leads("none"),
      rank: impact.score + (gap ? 25 : 0),
      occurredAt: item.demand.lastEvidenceAt ?? item.updatedAt,
      primary: isLinear
        ? {
          kind: "request",
          label: `Review ${tracker} update`,
          body: { action: pushAction, contextItemId: item.id, approvalConfirmed: true },
          confirm: `Post a customer demand summary as a comment on ${label} in ${tracker}?`,
          preview: { title: `Comment on ${label}`, body: linearEvidencePreview(item, linked, input.now) },
          confirmLabel: shared ? `Update ${tracker}` : `Post to ${tracker}`,
          done: `Shared in ${tracker}.`,
        }
        : { kind: "open_work", label: "Review work item", contextItemId: item.id },
      secondary: [
        { kind: "open_work", label: "View evidence", contextItemId: item.id, placement: "utility" },
        { kind: "copy", label: "Copy update", text: copyText, placement: "utility" },
        dismiss(card, "Not now", "keep"),
      ],
    });
  }
  return cards;
}

function duplicateCards(input: DecisionCardInput): DecisionCard[] {
  // A decided problem with no evidence left still counts: new reports of it belong under that decision.
  const active = input.opportunities.filter((item) => item.status !== "merged" && (item.feedbackCount > 0 || item.latestDecision));
  const byId = new Map(active.map((item) => [item.id, item]));
  const pairs = new Map<string, { left: OpportunityView; right: OpportunityView; similarity: number | null }>();
  const add = (left: OpportunityView, right: OpportunityView, similarity: number | null) => {
    const [a, b] = [left, right].sort((x, y) => x.id.localeCompare(y.id));
    const key = `${a!.id}:${b!.id}`;
    const existing = pairs.get(key);
    if (!existing || (similarity ?? 0) > (existing.similarity ?? 0)) pairs.set(key, { left: a!, right: b!, similarity });
  };
  for (const pair of input.similarPairs) {
    const left = byId.get(pair.leftId);
    const right = byId.get(pair.rightId);
    if (left && right && pair.similarity >= input.policies.duplicateSimilarity) add(left, right, pair.similarity);
  }
  for (let index = 0; index < active.length; index += 1) {
    for (let other = index + 1; other < active.length; other += 1) {
      if (normalizeTitle(active[index]!.title) === normalizeTitle(active[other]!.title)) add(active[index]!, active[other]!, null);
    }
  }
  for (const [key, pair] of pairs) if (pair.left.feedbackCount + pair.right.feedbackCount === 0) pairs.delete(key);
  const decidedRank = (item: OpportunityView) => (["accepted", "deferred", "rejected", "reconsider"].includes(item.status) ? 1 : 0);
  return [...pairs.values()].map(({ left, right, similarity }) => {
    // Keep the one with a decision, then the one with more evidence, then the older one.
    const [keep, fold] = [left, right].sort((x, y) => decidedRank(y) - decidedRank(x) || y.feedbackCount - x.feedbackCount || x.createdAt.localeCompare(y.createdAt));
    const sameTitle = normalizeTitle(keep!.title) === normalizeTitle(fold!.title);
    // Two problems with the same title are the same problem. Otherwise the configured recommendation
    // boundary decides whether this is a recommendation or an even choice.
    const recommendation: DecisionCardRecommendation = sameTitle || (similarity ?? 0) >= input.policies.duplicateRecommendationSimilarity
      ? "recommended"
      : "neutral";
    const card = { id: `duplicate:${left.id}:${right.id}`, fingerprint: `${left.feedbackCount}:${right.feedbackCount}` };
    const total = keep!.feedbackCount + fold!.feedbackCount;
    return {
      ...card,
      kind: "possible_duplicate" as const,
      category: "evidence" as const,
      badge: "Possible duplicate",
      question: sameTitle ? `Is “${keep!.title}” being tracked twice?` : `Are “${fold!.title}” and “${keep!.title}” the same problem?`,
      subject: keep!.title,
      summary: keep!.latestDecision && !fold!.latestDecision
        ? `You already chose ${decisionLabel(keep!.latestDecision.decision)} for “${keep!.title}”, and “${fold!.title}” now holds ${plural(fold!.feedbackCount, "report")}.`
        : `Two problems are being tracked separately, with ${plural(total, "report")} between them.`,
      view: {
        text: recommendation === "recommended"
          ? "Happy Morse thinks these are the same problem."
          : "Happy Morse thinks these may be the same problem, but not clearly enough to say so.",
      },
      recommendation,
      evidence: [
        { label: "Similar wording", value: similarity === null ? "Same title" : percent(similarity) },
        { label: "Reports together", value: String(total) },
        { label: "Companies", value: String(new Set([...keep!.affectedAccounts, ...fold!.affectedAccounts]).size) },
      ],
      quotes: quotesFrom([...strongestEvidence(keep!.supportingFeedback, 1), ...strongestEvidence(fold!.supportingFeedback, 1)]),
      explanation: {
        title: "Why these look the same",
        bullets: [
          similarity === null ? "Both problems have the same title." : `${percent(similarity)} of what customers describe overlaps.`,
          `${keep!.title}: ${keep!.headline}`,
          `${fold!.title}: ${fold!.headline}`,
        ],
        detail: null,
      },
      consequence: `Moves every report, linked work item and document from “${fold!.title}” into “${keep!.title}”. Past decisions stay in Decision History. You confirm first, and this cannot be undone in one step. Nothing is sent outside Happy Morse.`,
      outcome: { source: fold!.title, verb: "Merge evidence", destination: keep!.title, destinationKind: "problem", note: "Past decisions stay in Decision History." },
      primaryRecommended: leads(recommendation),
      rank: 90 + Math.max(keep!.impactScore, fold!.impactScore) / 5,
      occurredAt: [keep!.lastSeenAt, fold!.lastSeenAt].sort().at(-1)!,
      primary: {
        kind: "request" as const,
        label: `Merge into “${keep!.title}”`,
        body: { action: "merge-opportunities" as const, targetOpportunityId: keep!.id, sourceOpportunityIds: [fold!.id], reason: "Combined from a duplicate suggestion." },
        confirm: `Combine “${fold!.title}” into “${keep!.title}”? This cannot be undone in one step.`,
        done: "Combined into one problem.",
      },
      secondary: [dismiss(card, "Keep separate", "keep")],
    };
  });
}

function misplacedCards(input: DecisionCardInput): DecisionCard[] {
  const cards: DecisionCard[] = [];
  const byOpportunity = new Map<string, EvidenceFit[]>();
  for (const fit of input.evidenceFit) byOpportunity.set(fit.opportunityId, [...(byOpportunity.get(fit.opportunityId) ?? []), fit]);
  for (const opportunity of input.opportunities) {
    const fits = byOpportunity.get(opportunity.id) ?? [];
    // With two reports the centre sits between them, so neither can be singled out.
    if (fits.length < 3 || opportunity.status === "merged") continue;
    const sorted = fits.map((fit) => fit.similarity).sort((left, right) => left - right);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    for (const fit of fits) {
      const distance = median - fit.similarity;
      // Both boundaries are configured: how poorly a report must fit, and how far it must sit below the
      // rest of its problem, before the suggestion is worth raising at all.
      if (fit.similarity >= input.policies.outlierSimilarity || distance < input.policies.misplacedMinimumGap) continue;
      const feedback = opportunity.supportingFeedback.find((item) => item.id === fit.feedbackId);
      if (!feedback) continue;
      // How far below the rest of its problem a report must sit before this becomes a recommendation
      // rather than an even choice is configured policy, like the suggestion boundary above it.
      const recommendation: DecisionCardRecommendation = distance >= input.policies.misplacedRecommendationDelta ? "recommended" : "neutral";
      const card = { id: `misplaced:${opportunity.id}:${feedback.id}`, fingerprint: "once" };
      cards.push({
        ...card,
        kind: "possible_misplaced",
        category: "evidence",
        badge: "Report may not fit",
        question: `Does this report belong in “${opportunity.title}”?`,
        subject: opportunity.title,
        summary: `${feedback.customerName} at ${feedback.company} describes something different from the other ${plural(fits.length - 1, "report")} in this problem.`,
        view: {
          text: recommendation === "recommended"
            ? "Happy Morse thinks this report is about something else."
            : "Happy Morse thinks this report may be about something else, but is not certain.",
        },
        recommendation,
        evidence: [
          { label: "Fits this problem", value: percent(fit.similarity) },
          { label: "Other reports fit", value: `about ${percent(median)}` },
          { label: "Reports in problem", value: String(fits.length) },
        ],
        quotes: [{ text: feedback.feedbackText, who: `${feedback.customerName} · ${feedback.company}` }],
        explanation: {
          title: "Why this may not belong here",
          bullets: [
            `This report overlaps ${percent(fit.similarity)} with the problem; the others sit around ${percent(median)}.`,
            "Taking it out lets Happy Morse match it against everything else you track.",
          ],
          detail: null,
        },
        consequence: "Takes the report out of this problem so Happy Morse can re-file it. You can undo this. Nothing is sent outside Happy Morse.",
        outcome: { source: `Report in “${opportunity.title}”`, verb: "Remove", destination: "Unassigned feedback", destinationKind: "feedback", note: "Happy Morse will try to match it again." },
        primaryRecommended: leads(recommendation),
        rank: 70,
        occurredAt: feedback.occurredAt,
        primary: {
          kind: "request",
          label: `Remove from “${opportunity.title}”`,
          body: { action: "move-feedback", feedbackIds: [feedback.id], fromOpportunityId: opportunity.id, to: { type: "none" }, reason: "Separated from a misplaced-report suggestion." },
          done: "Moved out. Happy Morse will find it a better home.",
          undo: { body: { action: "move-feedback", feedbackIds: [feedback.id], to: { type: "opportunity", id: opportunity.id }, reason: "Undo of a misplaced-report move." }, done: "Put back." },
        },
        secondary: [dismiss(card, `Keep in “${opportunity.title}”`, "keep")],
      });
    }
  }
  return cards;
}

// The pipeline's policy outcome already says whether this match may be recommended; a group is only as
// strong as its weakest review. No confidence number is read here.
function groupRecommendation(reviews: DieMatchReviewView[]): DecisionCardRecommendation {
  if (reviews.some((review) => review.recommendation === "uncertain")) return "uncertain";
  if (reviews.some((review) => review.recommendation === "neutral")) return "neutral";
  return reviews.length > 0 ? "recommended" : "neutral";
}

// Puts that state into PM language. Wording only — it never changes what the state is.
function matchViewText(recommendation: DecisionCardRecommendation, checkUnavailable: boolean) {
  if (recommendation === "recommended") return "Happy Morse is confident these describe the same problem, and is only asking before it files them.";
  if (recommendation === "neutral") return "Happy Morse thinks these may be the same problem, but not clearly enough to file them on its own.";
  return checkUnavailable
    ? "Happy Morse could not check this properly when the reports arrived, so it needs your eyes."
    : "Happy Morse is unsure whether these describe the same problem.";
}

function matchConfirmationCards(input: DecisionCardInput): DecisionCard[] {
  const groups = new Map<string, { label: string; reviews: DieMatchReviewView[] }>();
  for (const review of input.matchReviews) {
    const group = groups.get(review.groupKey) ?? { label: review.groupLabel, reviews: [] };
    group.reviews.push(review);
    groups.set(review.groupKey, group);
  }
  return [...groups.entries()].map(([key, group]) => {
    const reviewIds = group.reviews.map((review) => review.id);
    const count = reviewIds.length;
    const quotes = group.reviews.slice(0, 3).map((review) => ({ text: review.feedback.feedbackText, who: `${review.feedback.customerName} · ${review.feedback.company}` }));
    const companies = [...new Set(group.reviews.map((review) => review.feedback.company))];
    const card = { id: `confirm:${key}`, fingerprint: reviewIds.slice().sort().join(",") };
    const oldest = group.reviews.map((review) => review.createdAt).sort()[0]!;
    if (key === "unmatched") {
      return {
        ...card,
        kind: "confirm_match" as const,
        category: "evidence" as const,
        badge: "Couldn’t place",
        question: `Happy Morse couldn’t place ${plural(count, "report")}`,
        subject: `${plural(count, "unplaced report")}`,
        summary: `${count === 1 ? "It" : "They"} did not clearly match any problem or work you track. ${count === 1 ? "It stays" : "They stay"} in Customer Feedback either way.`,
        view: { text: "Happy Morse would rather leave these than file them somewhere wrong." },
        // The unplaced reports are the fact in the headline; the action offered is a deferral, so there
        // is no match judgement here to be confident or unsure about.
        recommendation: "none" as const,
        evidence: [
          { label: "Reports", value: String(count) },
          { label: "Companies", value: String(companies.length) },
          ...(whenText(oldest, input.now) ? [{ label: "Waiting since", value: whenText(oldest, input.now)! }] : []),
        ],
        quotes,
        explanation: {
          title: "Why Happy Morse couldn’t place them",
          bullets: [
            "Nothing you already track was close enough to file them under.",
            "Automatic grouping runs regularly and will pick them up as soon as similar reports arrive.",
          ],
          detail: null,
        },
        consequence: "Clears these from your inbox. The reports stay in Customer Feedback and stay eligible for automatic grouping — nothing is grouped now, and nothing is sent outside Happy Morse.",
        outcome: { source: `${plural(count, "unplaced report")}`, verb: "Review", destination: "Customer Feedback", destinationKind: "feedback", note: "No reports are changed or removed." },
        primaryRecommended: leads("none"),
        rank: 40 + count * 3,
        occurredAt: oldest,
        primary: {
          kind: "open_feedback" as const,
          label: "Review reports",
          ...(count === 1 ? { feedbackId: group.reviews[0]!.feedback.id } : {}),
        },
        secondary: [{
          kind: "request" as const,
          label: "Leave ungrouped",
          placement: "keep" as const,
          body: { action: "resolve-match-reviews" as const, reviewIds, resolution: "ignore" as const },
          done: "Left for automatic grouping.",
        }],
      };
    }
    const recommendation = groupRecommendation(group.reviews);
    const isWork = key.startsWith("work:");
    const suggestedWork = isWork ? group.reviews.find((review) => review.suggestedContext)?.suggestedContext ?? null : null;
    const conflicts = [...new Set(group.reviews.flatMap((review) => review.verifierResult.conflictingEvidence ?? []))]
      .map((line) => pmSafe(line)).filter((line): line is string => Boolean(line)).slice(0, 2);
    return {
      ...card,
      kind: "confirm_match" as const,
      category: "evidence" as const,
      badge: "Possible match",
      question: count === 1
        ? `Does this report belong to “${group.label}”?`
        : `Do these ${count} reports belong to “${group.label}”?`,
      subject: group.label,
      summary: `${plural(count, "report")} from ${companies.slice(0, 3).join(", ")}${companies.length > 3 ? ` and ${companies.length - 3} more` : ""}.`,
      view: { text: matchViewText(recommendation, group.reviews.some((review) => review.retrievalUnavailable)) },
      recommendation,
      evidence: [
        { label: "Reports", value: String(count) },
        { label: "Companies", value: String(companies.length) },
        ...(whenText(oldest, input.now) ? [{ label: "Waiting since", value: whenText(oldest, input.now)! }] : []),
      ],
      quotes,
      explanation: {
        title: "Why Happy Morse matched these",
        bullets: [
          `${count === 1 ? "The report" : "The reports"} read like ${isWork ? "work you already track" : "an existing problem"}: “${group.label}”.`,
          ...conflicts.map((line) => `Against it: ${line}`),
          ...(recommendation === "recommended" ? []
            : recommendation === "uncertain" ? ["Happy Morse needs your judgement before these are filed anywhere."]
              : ["Not close enough for Happy Morse to file them on its own."]),
        ],
        detail: pmSafe(group.reviews[0]?.verifierResult.explanation),
      },
      consequence: isWork
        ? `Files ${count === 1 ? "this report" : "these reports"} under “${group.label}” as customer demand. Nothing is sent outside Happy Morse.`
        : `Adds ${count === 1 ? "this report" : "these reports"} to “${group.label}” as evidence, which changes its impact score. Nothing is sent outside Happy Morse.`,
      outcome: {
        source: plural(count, "report"),
        verb: isWork ? "Add demand" : "Add evidence",
        destination: isWork ? (suggestedWork?.identifier ? `${suggestedWork.identifier} ${suggestedWork.title}` : suggestedWork?.title ?? group.label) : group.label,
        destinationKind: isWork ? "work" : "problem",
        note: isWork ? "The work item’s demand totals update." : "The problem’s impact score updates.",
      },
      primaryRecommended: leads(recommendation),
      rank: 50 + count * 5,
      occurredAt: oldest,
      primary: {
        kind: "request" as const,
        label: isWork
          ? `Add demand to ${suggestedWork?.identifier ?? suggestedWork?.title ?? group.label}`
          : `Add to “${group.label}”`,
        body: { action: "resolve-match-reviews" as const, reviewIds, resolution: "same_problem" as const },
        done: isWork ? "Filed under that work." : "Added to that problem.",
      },
      secondary: [
        ...(suggestedWork?.url ? [{
          kind: "open_url" as const,
          label: `Open ${suggestedWork.identifier ?? "ticket"} in ${workSourceLabel(suggestedWork.source)}`,
          url: suggestedWork.url,
          placement: "utility" as const,
        }] : suggestedWork ? [{
          kind: "open_work" as const,
          label: `Open ${suggestedWork.identifier ?? "work item"}`,
          contextItemId: suggestedWork.id,
          placement: "utility" as const,
        }] : []),
        {
          kind: "request" as const,
          label: "Keep separate",
          placement: "keep" as const,
          body: { action: "resolve-match-reviews" as const, reviewIds, resolution: "different_problem" as const },
          done: "Kept separate. Happy Morse won’t suggest this match again.",
        },
      ],
    };
  });
}

// The PM committed to a problem, but the team cancelled (or deleted) the work created for it.
function cancelledDeliveryCards(input: DecisionCardInput): DecisionCard[] {
  return input.opportunities.flatMap((opportunity) => {
    if (opportunity.status !== "accepted") return [];
    return opportunity.delivery.filter((delivery) => delivery.overall === "canceled").map((delivery) => {
      const tool = "Linear";
      const label = delivery.parent?.key ?? delivery.parent?.title ?? "the ticket";
      const card = { id: `delivery-canceled:${opportunity.id}:${delivery.provider}`, fingerprint: `${label}|${delivery.parent?.stateName ?? "canceled"}` };
      const arr = money(opportunity.totalArr, opportunity.currency);
      return {
        ...card,
        kind: "delivery_canceled" as const,
        category: "product_decision" as const,
        badge: "Work cancelled",
        question: `Does this cancellation change your decision on “${opportunity.title}”?`,
        subject: opportunity.title,
        summary: `${label} was ${delivery.parent?.stateType === "deleted" ? "deleted" : `marked “${delivery.parent?.stateName ?? "cancelled"}”`} in ${tool}, after you committed to this problem.`,
        view: { text: "The customers who reported this are still waiting, so your decision and the team's plan no longer agree." },
        recommendation: "none" as const,
        evidence: [
          { label: "Cancelled tickets", value: `${delivery.tickets.canceled} of ${delivery.tickets.total}` },
          { label: "Finished tickets", value: String(delivery.tickets.done) },
          { label: "Companies waiting", value: String(opportunity.affectedAccounts.length) },
          ...(arr ? [{ label: "ARR waiting", value: arr }] : []),
        ],
        quotes: quotesFrom(strongestEvidence(opportunity.supportingFeedback, 1)),
        explanation: {
          title: "What changed",
          bullets: [`${delivery.tickets.canceled} of ${delivery.tickets.total} tickets cancelled, ${delivery.tickets.done} done.`, opportunity.headline],
          detail: null,
        },
        consequence: "Opens the problem so you can keep or change your decision. Nothing is sent outside Happy Morse.",
        outcome: { source: `${tool} cancellation`, verb: "Review", destination: "Decision workspace", destinationKind: "decision", note: "Nothing changes until you choose." },
        primaryRecommended: leads("none"),
        rank: 110 + opportunity.impactScore / 5,
        occurredAt: delivery.updatedAt,
        primary: { kind: "open_problem" as const, label: "Review decision", opportunityId: opportunity.id },
        secondary: [
          ...(delivery.parent?.url ? [{ kind: "open_url" as const, label: `Open in ${tool}`, url: delivery.parent.url, placement: "utility" as const }] : []),
          dismiss(card, "Keep current decision", "keep"),
        ],
      };
    });
  });
}

export function buildDecisionCards(input: DecisionCardInput): DecisionCard[] {
  return [
    ...cancelledDeliveryCards(input),
    ...opportunityCards(input),
    ...criticalReportCards(input),
    ...workCards(input),
    ...duplicateCards(input),
    ...misplacedCards(input),
    ...matchConfirmationCards(input),
  ]
    .filter((card) => input.dismissals.get(card.id) !== card.fingerprint)
    .sort((left, right) => right.rank - left.rank);
}
