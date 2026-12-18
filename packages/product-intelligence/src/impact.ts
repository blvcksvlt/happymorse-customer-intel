import { formatArr, normalizeAccountName } from "./account-format";

export type ImpactEvidence = {
  occurredAt: Date;
  company: string;
  accountId: string | null;
  arr: number | null;
  currency: string | null;
  segment: string | null;
  severity: string | null;
  urgency: string | null;
};

type OpportunityTrend = "new" | "growing" | "steady" | "cooling";

const severityRank: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const urgencyRank: Record<string, number> = { low: 0, medium: 1, high: 2, immediate: 3 };

/** The worst severity and urgency among the reports, in plain words. */
export function seriousnessText(maxSeverity: number, maxUrgency: number) {
  if (maxSeverity < 2 && maxUrgency < 2) return "No customer says it is serious or urgent";
  const hurt = maxSeverity >= 2 ? `At least one customer finds it ${maxSeverity === 3 ? "critical" : "serious"}` : "No customer finds it serious";
  const soon = maxUrgency >= 2 ? `at least one needs it ${maxUrgency === 3 ? "right away" : "soon"}` : "no one needs it urgently";
  return `${hurt}${(maxSeverity >= 2) === (maxUrgency >= 2) ? ", and " : ", but "}${soon}`;
}
const dayMs = 86_400_000;
export const trendWindowDays = 14;

// Weights sum to 1. Each component is normalized to 0–1 so the score (0–100) stays explainable.
const weights = { reach: 0.35, revenue: 0.3, severity: 0.2, recency: 0.15 };
const trendMultiplier: Record<OpportunityTrend, number> = { growing: 1.2, new: 1.1, steady: 1, cooling: 0.85 };

export function computeImpact(evidence: ImpactEvidence[], now = new Date()) {
  const accounts = new Map<string, { arr: number | null; currency: string | null; segment: string | null }>();
  for (const item of evidence) {
    const key = item.accountId ?? normalizeAccountName(item.company);
    if (!key) continue;
    const current = accounts.get(key);
    accounts.set(key, {
      arr: Math.max(current?.arr ?? 0, item.arr ?? 0) || null,
      currency: current?.currency ?? item.currency,
      segment: current?.segment ?? item.segment,
    });
  }
  const accountValues = [...accounts.values()];
  const totalArr = accountValues.reduce((sum, account) => sum + (account.arr ?? 0), 0);
  const arrKnownAccounts = accountValues.filter((account) => account.arr).length;
  const currency = accountValues.find((account) => account.currency)?.currency ?? null;
  const segments = accountValues.reduce<Record<string, number>>((counts, account) => {
    const key = account.segment ?? "Unknown";
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {});
  const maxSeverity = evidence.reduce((max, item) => Math.max(max, severityRank[item.severity ?? ""] ?? 0), 0);
  const maxUrgency = evidence.reduce((max, item) => Math.max(max, urgencyRank[item.urgency ?? ""] ?? 0), 0);
  const times = evidence.map((item) => item.occurredAt.getTime());
  const lastEvidence = times.length ? Math.max(...times) : now.getTime();
  const firstEvidence = times.length ? Math.min(...times) : now.getTime();
  const daysSinceLastEvidence = Math.max(0, Math.floor((now.getTime() - lastEvidence) / dayMs));
  const recentEvidence = times.filter((time) => now.getTime() - time <= trendWindowDays * dayMs).length;
  const previousEvidence = times.filter((time) => now.getTime() - time > trendWindowDays * dayMs && now.getTime() - time <= 2 * trendWindowDays * dayMs).length;

  let trend: OpportunityTrend = "steady";
  if (evidence.length > 0 && now.getTime() - firstEvidence <= trendWindowDays * dayMs) trend = "new";
  else if (recentEvidence >= 2 && (previousEvidence === 0 ? recentEvidence >= 3 : recentEvidence >= previousEvidence * 2)) trend = "growing";
  else if (daysSinceLastEvidence > 45) trend = "cooling";

  const components = {
    reach: Math.min(1, Math.log2(1 + accounts.size) / Math.log2(11)),
    revenue: totalArr > 0 ? Math.min(1, Math.log10(1 + totalArr / 1_000) / Math.log10(1_001)) : 0,
    severity: Math.max(maxSeverity, maxUrgency) / 3,
    recency: Math.exp(-daysSinceLastEvidence / 45),
  };
  const base = (Object.keys(weights) as Array<keyof typeof weights>).reduce((sum, key) => sum + weights[key] * components[key], 0) * 100;
  const score = Math.min(100, Math.round(base * trendMultiplier[trend] * 10) / 10);

  const severityLabel = Object.keys(severityRank).find((key) => severityRank[key] === maxSeverity) ?? "low";
  const urgencyLabel = Object.keys(urgencyRank).find((key) => urgencyRank[key] === maxUrgency) ?? "low";
  const explanation = [
    `${accounts.size} ${accounts.size === 1 ? "company" : "companies"} affected`,
    totalArr > 0 ? `${formatArr(totalArr, currency)} ARR across ${arrKnownAccounts} ${arrKnownAccounts === 1 ? "company" : "companies"} with known ARR` : "No ARR recorded for these companies",
    seriousnessText(maxSeverity, maxUrgency),
    trend === "growing" ? `Growing: ${recentEvidence} reports in the last ${trendWindowDays} days vs ${previousEvidence} before`
      : trend === "new" ? `New in the last ${trendWindowDays} days`
        : trend === "cooling" ? `Quiet for ${daysSinceLastEvidence} days` : `Last report ${daysSinceLastEvidence === 0 ? "today" : `${daysSinceLastEvidence} days ago`}`,
  ];

  const attentionLevel = maxSeverity >= 3 || maxUrgency >= 3 || score >= 75 ? "critical"
    : score >= 50 ? "high" : score >= 30 ? "medium" : "low";

  return {
    score,
    trend,
    attentionLevel,
    totalArr,
    currency,
    accountCount: accounts.size,
    feedbackCount: evidence.length,
    factors: {
      accounts: accounts.size, totalArr, arrKnownAccounts, maxSeverity: severityLabel, maxUrgency: urgencyLabel,
      daysSinceLastEvidence, recentEvidence, previousEvidence, segments,
      components: Object.fromEntries(Object.entries(components).map(([key, value]) => [key, Math.round(value * 100) / 100])),
      explanation,
    },
  };
}

export type LinkedWorkSummary = { title: string; status: string; source: string; identifier?: string | null; planningSummary?: string | null } | null;

// The one-sentence summary a PM reads first. It is always shown under the title, so it doesn't repeat it.
export function opportunityHeadline(input: { title: string; accountCount: number; totalArr: number; currency: string | null; linkedWork: LinkedWorkSummary; trend: string }) {
  const who = `${input.accountCount} ${input.accountCount === 1 ? "customer" : "customers"}${input.totalArr > 0 ? ` worth ${formatArr(input.totalArr, input.currency)} ARR` : ""}`;
  const work = input.linkedWork
    ? `already tracked in ${input.linkedWork.source === "jira" ? "Jira" : "existing work"}${input.linkedWork.identifier ? ` (${input.linkedWork.identifier})` : ""}, ${input.linkedWork.status.toLowerCase()}${input.linkedWork.planningSummary ? `, ${input.linkedWork.planningSummary.charAt(0).toLowerCase()}${input.linkedWork.planningSummary.slice(1)}` : ""}`
    : "not tracked as work yet";
  const trend = input.trend === "growing" ? " Reports are growing." : input.trend === "new" ? " New in the last two weeks." : "";
  return `${who} affected; ${work}.${trend}`;
}
