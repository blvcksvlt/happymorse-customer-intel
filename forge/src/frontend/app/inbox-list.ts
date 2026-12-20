import type { DecisionCard, OpportunityView } from "../../shared/contracts";
import { cardOpportunityId } from "./quick-actions";

// The Decision Inbox list: every customer problem, plus the questions that aren't about one problem
// (Jira work with customer demand, urgent reports, matches to confirm). Pure, so it can be tested.

const decided = new Set(["accepted", "deferred", "rejected"]);
// Questions that are a decision on the problem itself: they open the problem's page.
export const problemCardKinds = new Set<DecisionCard["kind"]>(["revisit", "new_problem", "growing", "delivery_canceled"]);
// Housekeeping about one problem: shown as a check on that problem's page instead of a row of its own.
export const checkCardKinds = new Set<DecisionCard["kind"]>(["possible_duplicate", "possible_misplaced"]);

export type InboxStatus = "needs" | "decided" | "all";
export type InboxSort = "needs" | "revenue" | "companies" | "growing" | "newest";

export type InboxRow = {
  id: string;
  /** Where the row opens: a problem's page, or a question's page. */
  target: { kind: "problem"; opportunityId: string } | { kind: "card"; cardId: string };
  title: string;
  sub: string;
  status: string;
  needsYou: boolean;
  /** Why it is here, in a few words: "Growing", "Revisit", "Check: possible duplicate". */
  reason: string | null;
  companies: number;
  arr: number;
  currency: string | null;
  lastSeenAt: string | null;
  firstSeenAt: string;
  growth: number;
  impact: number;
  /** Position among the open questions, most important first; null when nothing is asked. */
  questionRank: number | null;
  searchText: string;
};

export const sortOptions: Array<{ value: InboxSort; label: string; explain: string }> = [
  { value: "needs", label: "Needs you most", explain: "Most urgent first: open questions, then the revenue at risk, how serious customers say it is, and how fast it’s growing." },
  { value: "revenue", label: "Most revenue", explain: "The most customer revenue (ARR) affected first." },
  { value: "companies", label: "Most companies", explain: "Reported by the most companies first." },
  { value: "growing", label: "Growing fastest", explain: "The most new reports in the last two weeks, compared with the two weeks before, first." },
  { value: "newest", label: "Newest", explain: "Most recently raised first." },
];

export const statusOptions: Array<{ value: InboxStatus; label: string }> = [
  { value: "needs", label: "Needs a decision" },
  { value: "decided", label: "Decided" },
  { value: "all", label: "All" },
];

function checkReason(card: DecisionCard) {
  return card.kind === "possible_duplicate" ? "Check: possible duplicate" : "Check: a report may not belong";
}

/** The problems a check is about: both sides of a possible duplicate, or the problem a report may not fit. */
export function checkOpportunityIds(card: DecisionCard): string[] {
  if (card.primary.kind !== "request") return [];
  const body = card.primary.body as Record<string, unknown>;
  const ids = [body.targetOpportunityId, ...(Array.isArray(body.sourceOpportunityIds) ? body.sourceOpportunityIds : []), body.fromOpportunityId];
  return ids.filter((id): id is string => typeof id === "string");
}

/** The cards that belong on one problem's page: its decision question, and checks such as possible duplicates. */
export function cardsForProblem(opportunityId: string, cards: DecisionCard[]) {
  return {
    question: cards.find((card) => problemCardKinds.has(card.kind) && cardOpportunityId(card) === opportunityId) ?? null,
    checks: cards.filter((card) => checkCardKinds.has(card.kind) && checkOpportunityIds(card).includes(opportunityId)),
  };
}

export function buildInboxRows(opportunities: OpportunityView[], cards: DecisionCard[]): InboxRow[] {
  const rank = new Map(cards.map((card, index) => [card.id, index]));
  const live = opportunities.filter((item) => item.status !== "merged");
  const liveIds = new Set(live.map((item) => item.id));
  const rows: InboxRow[] = live.map((item) => {
    const { question, checks } = cardsForProblem(item.id, cards);
    const ranks = [question, ...checks].filter((card): card is DecisionCard => Boolean(card)).map((card) => rank.get(card.id)!);
    const open = !decided.has(item.status);
    const decision = item.latestDecision;
    const trend = item.trend === "growing" ? "Growing" : item.trend === "new" ? "New" : null;
    return {
      id: item.id,
      target: { kind: "problem", opportunityId: item.id },
      title: item.title,
      sub: !open && decision?.rationale ? decision.rationale
        : item.affectedAccounts.slice(0, 3).join(", ") + (item.affectedAccounts.length > 3 ? ` and ${item.affectedAccounts.length - 3} more` : ""),
      status: item.status,
      needsYou: open || ranks.length > 0,
      reason: question ? question.badge : checks[0] ? checkReason(checks[0]) : open ? trend : null,
      companies: item.affectedAccounts.length,
      arr: item.totalArr,
      currency: item.currency,
      lastSeenAt: item.lastSeenAt,
      firstSeenAt: item.firstSeenAt,
      growth: item.impact.recentEvidence - item.impact.previousEvidence,
      impact: item.impactScore,
      questionRank: ranks.length ? Math.min(...ranks) : null,
      searchText: [item.title, item.headline, item.problemStatement, ...item.affectedAccounts].join(" ").toLowerCase(),
    };
  });
  // Questions that aren't one problem's decision or check get a row of their own.
  for (const card of cards) {
    if (problemCardKinds.has(card.kind) && liveIds.has(cardOpportunityId(card) ?? "")) continue;
    if (checkCardKinds.has(card.kind) && checkOpportunityIds(card).some((id) => liveIds.has(id))) continue;
    rows.push({
      id: card.id,
      target: { kind: "card", cardId: card.id },
      title: card.question,
      sub: card.evidence.slice(0, 3).map((item) => `${item.label}: ${item.value}`).join(" · "),
      status: "question",
      needsYou: true,
      reason: card.badge,
      companies: 0,
      arr: 0,
      currency: null,
      lastSeenAt: card.occurredAt,
      firstSeenAt: card.occurredAt,
      growth: 0,
      impact: 0,
      questionRank: rank.get(card.id)!,
      searchText: [card.question, card.subject, card.summary, card.badge, ...card.quotes.flatMap((quote) => [quote.text, quote.who])].join(" ").toLowerCase(),
    });
  }
  return rows;
}

// Committed, Not now and Declined are all decided. A decided problem that needs another look (its revisit
// condition was met, or its Jira work was canceled) also shows under Needs a decision.
const decidedStatuses = new Set(["accepted", "deferred", "rejected", "reconsider"]);

export function matchesStatus(row: InboxRow, status: InboxStatus) {
  if (status === "all") return true;
  if (status === "needs") return row.needsYou;
  return decidedStatuses.has(row.status);
}

const time = (value: string | null) => (value ? Date.parse(value) || 0 : 0);

export function sortRows(rows: InboxRow[], sort: InboxSort): InboxRow[] {
  const byNeeds = (left: InboxRow, right: InboxRow) => {
    const leftRank = left.questionRank ?? Number.POSITIVE_INFINITY;
    const rightRank = right.questionRank ?? Number.POSITIVE_INFINITY;
    if (leftRank !== rightRank) return leftRank - rightRank;
    return Number(right.needsYou) - Number(left.needsYou) || right.impact - left.impact || right.arr - left.arr;
  };
  const compare: Record<InboxSort, (left: InboxRow, right: InboxRow) => number> = {
    needs: byNeeds,
    revenue: (left, right) => right.arr - left.arr || byNeeds(left, right),
    companies: (left, right) => right.companies - left.companies || byNeeds(left, right),
    growing: (left, right) => right.growth - left.growth || byNeeds(left, right),
    newest: (left, right) => time(right.firstSeenAt) - time(left.firstSeenAt) || byNeeds(left, right),
  };
  return [...rows].sort(compare[sort]);
}
