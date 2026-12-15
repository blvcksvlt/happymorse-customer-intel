import type {
  ArtifactView,
  DecisionCard,
  DecisionView,
  FeedbackView,
  OpportunityView,
  ProductAreaView,
  ProductContextItemView,
  WorkspaceSnapshot,
} from "@happymorse/product-intelligence/contracts";

/*
 * A small, made-up workspace for the public landing page: a product team at
 * "Northwind" (a CSV import tool) and the feedback its customers send. The
 * landing page renders the real workspace screens from this data, so the
 * screens visitors see are the product itself, not pictures of it.
 */

const now = Date.now();
const day = 86_400_000;
const ago = (days: number, hours = 0) => new Date(now - days * day - hours * 3_600_000).toISOString();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const indexed = {
  semanticStatus: "indexed" as const,
  semanticError: null,
  semanticUpdatedAt: ago(1),
  semanticLastAttemptAt: ago(1),
  semanticIndexedAt: ago(1),
  semanticContentHash: null,
};

const areas: ProductAreaView[] = [
  { ...indexed, id: id(901), name: "Imports", description: "Bringing contacts and records in from files" },
  { ...indexed, id: id(902), name: "Billing", description: "Plans, invoices and payment" },
  { ...indexed, id: id(903), name: "Reporting", description: "Dashboards and exports" },
];

type Account = { name: string; arr: number; segment: string; plan: string };
const accounts: Record<string, Account> = {
  "Atlas Books": { name: "Atlas Books", arr: 48_000, segment: "Mid-market", plan: "Growth" },
  "Northwind Studio": { name: "Northwind Studio", arr: 120_000, segment: "Enterprise", plan: "Enterprise" },
  "Oak & Co.": { name: "Oak & Co.", arr: 18_000, segment: "SMB", plan: "Starter" },
  "Brightline Health": { name: "Brightline Health", arr: 96_000, segment: "Enterprise", plan: "Enterprise" },
  "Kestrel Logistics": { name: "Kestrel Logistics", arr: 36_000, segment: "Mid-market", plan: "Growth" },
  "Juniper Labs": { name: "Juniper Labs", arr: 24_000, segment: "SMB", plan: "Growth" },
  "Harbor Freight Co.": { name: "Harbor Freight Co.", arr: 72_000, segment: "Enterprise", plan: "Enterprise" },
};

const csvProblem = { id: id(101), title: "CSV imports do not finish", inboxState: true };
const exportProblem = { id: id(102), title: "Reports cannot be exported to Excel", inboxState: true };
const ssoProblem = { id: id(103), title: "Single sign-on for larger teams", inboxState: false };
const invoiceProblem = { id: id(104), title: "Invoices show the wrong tax rate", inboxState: false };

const importWork = { id: id(301), title: "Improve import reliability", type: "backlog_item" as const, status: "Planned", productArea: "Imports", source: "linear", identifier: "NW-142", url: null };
const rowErrorsWork = { id: id(302), title: "Add row-level import errors", type: "backlog_item" as const, status: "Backlog", productArea: "Imports", source: "jira", identifier: "NW-88", url: null };

type Seed = {
  n: number;
  text: string;
  who: string;
  company: string;
  source: string;
  days: number;
  type: string;
  severity: string;
  problem: string;
  outcome: string;
  area: string;
  opportunity: typeof csvProblem | null;
  work?: (typeof importWork)[];
};

const seeds: Seed[] = [
  { n: 1, text: "The CSV upload stops halfway through and never tells me which row failed.", who: "Maya Chen", company: "Atlas Books", source: "Intercom", days: 0, type: "bug", severity: "high", problem: "Large CSV imports stop before completion without an error.", outcome: "Imports finish, or show which row failed.", area: "Imports", opportunity: csvProblem, work: [importWork, rowErrorsWork] },
  { n: 2, text: "I tried importing our contacts twice, but neither upload finished.", who: "Jon Bell", company: "Northwind Studio", source: "Slack", days: 1, type: "bug", severity: "high", problem: "Contact imports never complete.", outcome: "Contact imports complete reliably.", area: "Imports", opportunity: csvProblem, work: [importWork] },
  { n: 3, text: "The file starts uploading, then nothing happens. We had to enter 300 records by hand.", who: "Ava Singh", company: "Oak & Co.", source: "CSV", days: 2, type: "bug", severity: "medium", problem: "Imports stall after the upload starts.", outcome: "Imports finish without manual re-entry.", area: "Imports", opportunity: csvProblem, work: [importWork] },
  { n: 4, text: "Our ops team needs the monthly report in Excel. Copying the table loses all the formatting.", who: "Priya Raman", company: "Brightline Health", source: "Notion", days: 3, type: "feature_request", severity: "medium", problem: "Reports cannot be exported in a format finance can use.", outcome: "Export reports to Excel with formatting.", area: "Reporting", opportunity: exportProblem },
  { n: 5, text: "Imports of more than 5,000 rows just time out for us.", who: "Luis Ortega", company: "Kestrel Logistics", source: "Intercom", days: 4, type: "bug", severity: "high", problem: "Large imports time out.", outcome: "Large imports complete.", area: "Imports", opportunity: csvProblem, work: [importWork] },
  { n: 6, text: "Is there a way to download the dashboard as a spreadsheet? Our board pack is built in Excel.", who: "Hannah Lee", company: "Harbor Freight Co.", source: "Slack", days: 5, type: "feature_request", severity: "medium", problem: "Dashboards cannot be downloaded as spreadsheets.", outcome: "Download dashboards as spreadsheets.", area: "Reporting", opportunity: exportProblem },
  { n: 7, text: "We can't roll this out to 400 people without SSO.", who: "Tom Becker", company: "Northwind Studio", source: "Notion", days: 8, type: "feature_request", severity: "high", problem: "Large teams need single sign-on.", outcome: "Sign in with the company identity provider.", area: "Billing", opportunity: ssoProblem },
  { n: 8, text: "The March invoice charged 20% VAT, but we're in Ireland.", who: "Sofia Marino", company: "Juniper Labs", source: "Intercom", days: 9, type: "bug", severity: "high", problem: "Invoices apply the wrong tax rate.", outcome: "Invoices use the customer's tax rate.", area: "Billing", opportunity: invoiceProblem },
  { n: 9, text: "Import got stuck at 62% again. Same file worked last month.", who: "Maya Chen", company: "Atlas Books", source: "Intercom", days: 12, type: "bug", severity: "high", problem: "Imports stall partway through.", outcome: "Imports finish.", area: "Imports", opportunity: csvProblem, work: [importWork] },
  { n: 10, text: "Love the new dashboard. Exporting it is the only thing missing.", who: "Grace Kim", company: "Juniper Labs", source: "CSV", days: 14, type: "feature_request", severity: "low", problem: "Dashboards cannot be exported.", outcome: "Export dashboards.", area: "Reporting", opportunity: exportProblem },
  { n: 11, text: "The uploader froze on a 2 MB file. Support said to split it into smaller files.", who: "Ravi Patel", company: "Harbor Freight Co.", source: "Slack", days: 18, type: "bug", severity: "medium", problem: "Imports freeze on medium-sized files.", outcome: "Import whole files without splitting.", area: "Imports", opportunity: csvProblem, work: [importWork] },
  { n: 12, text: "Can we get a heads-up before invoices go out? Ours had the wrong VAT twice.", who: "Sofia Marino", company: "Juniper Labs", source: "Intercom", days: 21, type: "bug", severity: "medium", problem: "Invoices apply the wrong tax rate.", outcome: "Invoices use the right tax rate.", area: "Billing", opportunity: invoiceProblem },
];

const demoFeedback: FeedbackView[] = seeds.map((s) => {
  const account = accounts[s.company];
  return {
    ...indexed,
    id: id(s.n),
    feedbackText: s.text,
    customerName: s.who,
    company: s.company,
    source: s.source,
    occurredAt: ago(s.days, 2),
    customerValue: null,
    notes: null,
    intakeMethod: s.source === "CSV" ? "csv" : "integration",
    analysisStatus: "completed",
    analysisError: null,
    analysis: {
      productRelevant: true,
      feedbackType: s.type,
      sentiment: "negative",
      severity: s.severity,
      urgency: s.severity,
      underlyingProblem: s.problem,
      requestedOutcome: s.outcome,
      productArea: s.area,
      confidence: 0.92,
      pmExplanation: s.problem,
      relationshipExplanation: s.opportunity ? `Matches “${s.opportunity.title}”.` : null,
    },
    opportunity: s.opportunity,
    attentionDismissedAt: null,
    sourceDocument: null,
    account: { id: `acct-${s.company}`, name: account.name, arr: account.arr, currency: "USD", segment: account.segment, plan: account.plan },
    matchedContext: (s.work ?? []).map((w) => ({ ...w, matchConfidence: 0.88, matchReason: "Describes the same import failure." })),
    relevantMemory: [],
  };
});

function supporting(problemId: string) {
  return seeds.filter((s) => s.opportunity?.id === problemId).map((s) => {
    const account = accounts[s.company];
    return { id: id(s.n), customerName: s.who, company: s.company, feedbackText: s.text, occurredAt: ago(s.days, 2), arr: account.arr, segment: account.segment, severity: s.severity, urgency: s.severity };
  });
}

function opportunity(base: typeof csvProblem, rest: {
  statement: string;
  summary: string;
  impact: number;
  trend: OpportunityView["trend"];
  headline: string;
  attention: string;
  linked?: typeof importWork;
  related?: (typeof importWork)[];
  decision?: OpportunityView["latestDecision"];
  status?: string;
}): OpportunityView {
  const evidence = supporting(base.id);
  const companies = [...new Set(evidence.map((e) => e.company))];
  return {
    ...indexed,
    id: base.id,
    title: base.title,
    problemStatement: rest.statement,
    summary: rest.summary,
    status: rest.status ?? "open",
    attentionLevel: rest.attention,
    inboxState: base.inboxState,
    surfacedReason: rest.headline,
    firstSeenAt: evidence.at(-1)?.occurredAt ?? ago(20),
    lastSeenAt: evidence[0]?.occurredAt ?? ago(1),
    createdAt: evidence.at(-1)?.occurredAt ?? ago(20),
    feedbackCount: evidence.length,
    affectedAccounts: companies,
    impactScore: rest.impact,
    impact: {
      explanation: [`${companies.length} companies reported it`, `${evidence.filter((e) => e.severity === "high").length} high-severity reports`, "Reports are increasing"],
      components: { reach: 0.7, severity: 0.8, revenue: 0.6, recency: 0.9 },
      segments: { Enterprise: 2, "Mid-market": 2, SMB: 2 },
      recentEvidence: Math.ceil(evidence.length / 2),
      previousEvidence: Math.floor(evidence.length / 2),
      daysSinceLastEvidence: Math.round((now - new Date(evidence[0]?.occurredAt ?? ago(0)).getTime()) / day),
    },
    trend: rest.trend,
    totalArr: companies.reduce((sum, c) => sum + accounts[c].arr, 0),
    currency: "USD",
    headline: rest.headline,
    origin: "clustered",
    linkedWork: rest.linked ? { id: rest.linked.id, title: rest.linked.title, status: rest.linked.status, source: rest.linked.source, identifier: rest.linked.identifier, url: null, planningSummary: "Planned for the next cycle" } : null,
    planningGap: rest.linked ? "Planned work covers retries, but not row-level errors." : null,
    delivery: [],
    supportingFeedback: evidence,
    latestDecision: rest.decision ?? null,
    relatedContext: (rest.related ?? []).map((w) => ({ ...w })),
  };
}

const demoOpportunities: OpportunityView[] = [
  opportunity(csvProblem, {
    statement: "Customers report that CSV imports stop before completion and do not say which row failed.",
    summary: "Imports stall or time out on medium and large files, so teams re-enter records by hand.",
    impact: 74,
    trend: "growing",
    headline: "Reports grew from 2 to 7 companies in 3 weeks",
    attention: "high",
    linked: importWork,
    related: [importWork, rowErrorsWork],
  }),
  opportunity(exportProblem, {
    statement: "Teams cannot export reports and dashboards to Excel for finance and board packs.",
    summary: "Ops and finance teams copy tables by hand and lose formatting.",
    impact: 58,
    trend: "new",
    headline: "New problem from 3 companies, 2 of them enterprise",
    attention: "medium",
  }),
  opportunity(ssoProblem, {
    statement: "Larger teams need single sign-on before rolling out.",
    summary: "Enterprise rollouts are blocked without SSO.",
    impact: 41,
    trend: "steady",
    headline: "Blocking one enterprise rollout",
    attention: "medium",
    status: "deferred",
    decision: { decision: "deferred", createdAt: ago(6), rationale: "Revisit when three enterprise accounts ask for it.", decisionMakerName: "Dana Wu", reconsiderationCondition: "3 enterprise companies", needsReview: false },
  }),
  opportunity(invoiceProblem, {
    statement: "Invoices apply the wrong VAT rate for customers outside the default region.",
    summary: "One company reported it twice.",
    impact: 33,
    trend: "cooling",
    headline: "Fixed in billing release 4.2",
    attention: "low",
    status: "accepted",
    decision: { decision: "accepted", createdAt: ago(10), rationale: "Wrong tax on invoices is a compliance risk.", decisionMakerName: "Dana Wu", reconsiderationCondition: null, needsReview: false },
  }),
];

function contextItem(w: typeof importWork, description: string, feedbackIds: number[]): ProductContextItemView {
  const companies = [...new Set(seeds.filter((s) => feedbackIds.includes(s.n)).map((s) => s.company))];
  return {
    ...indexed,
    id: w.id,
    type: w.type,
    title: w.title,
    description,
    status: w.status,
    productArea: areas[0],
    source: w.source,
    externalId: w.identifier,
    url: null,
    sourceCreatedAt: ago(30),
    sourceUpdatedAt: ago(2),
    processingStatus: "completed",
    processingError: null,
    feedbackCount: feedbackIds.length,
    affectedAccounts: companies,
    demand: {
      accountCount: companies.length,
      totalArr: companies.reduce((sum, c) => sum + accounts[c].arr, 0),
      currency: "USD",
      lastEvidenceAt: ago(0, 2),
      identifier: w.identifier,
      completed: false,
      newDemandSinceCompletion: 0,
      pushedAt: null,
      pushedFeedbackCount: null,
      evidenceChangedSincePush: false,
    },
    planning: null,
    planningSummary: null,
    createdAt: ago(30),
    updatedAt: ago(2),
  };
}

function plainContext(n: number, title: string, type: ProductContextItemView["type"], status: string, source: string, identifier: string, area: number, description: string, feedbackIds: number[]): ProductContextItemView {
  return { ...contextItem({ ...importWork, id: id(n), title, status, source, identifier }, description, feedbackIds), type, productArea: areas[area] };
}

const demoProductContext: ProductContextItemView[] = [
  contextItem(importWork, "Retry failed chunks and resume interrupted uploads.", [1, 2, 3, 5, 9, 11]),
  contextItem(rowErrorsWork, "Show the row number and reason when a row cannot be imported.", [1]),
  plainContext(303, "Excel export for reports", "roadmap_item", "Exploring", "linear", "NW-201", 2, "Export any report as .xlsx.", [4, 6, 10]),
  plainContext(304, "SAML single sign-on", "backlog_item", "Backlog", "jira", "NW-57", 1, "Okta and Azure AD sign-in.", [7]),
  plainContext(305, "Tax rates by billing country", "known_bug", "Done", "linear", "NW-133", 1, "Apply the customer's VAT rate on invoices.", [8, 12]),
];


const demoDecisionCards: DecisionCard[] = [
  {
    id: `growing:${csvProblem.id}`,
    fingerprint: "growing-csv-1",
    kind: "growing",
    category: "product_decision",
    badge: "Growing",
    question: "What should we do about CSV imports not finishing?",
    subject: csvProblem.title,
    summary: "Reports grew from 2 to 7 companies in 3 weeks, faster than the planned import work covers.",
    view: { text: "The planned retry work (NW-142) covers stalled uploads, but 4 reports also ask which row failed." },
    recommendation: "recommended",
    evidence: [
      { label: "Reports", value: "7" },
      { label: "Companies", value: "6" },
      { label: "ARR affected", value: "$390k" },
      { label: "Trend", value: "Growing" },
    ],
    quotes: [
      { text: "The CSV upload stops halfway through and never tells me which row failed.", who: "Maya Chen, Atlas Books" },
      { text: "Imports of more than 5,000 rows just time out for us.", who: "Luis Ortega, Kestrel Logistics" },
    ],
    explanation: { title: "Why this needs you", bullets: ["6 companies, 2 of them enterprise", "High severity in 5 of 7 reports", "Planned work covers only part of the problem"], detail: null },
    consequence: "Committing moves this problem to planned work and lets you draft a PRD from the evidence.",
    outcome: { source: csvProblem.title, verb: "becomes", destination: "planned work", destinationKind: "work" },
    primaryRecommended: true,
    rank: 1,
    occurredAt: ago(0, 1),
    primary: { kind: "request", label: "Commit", body: { action: "dismiss-decision-card", cardId: `growing:${csvProblem.id}`, fingerprint: "growing-csv-1" }, done: "Committed. “CSV imports do not finish” is now planned work." },
    secondary: [
      { kind: "open_problem", opportunityId: csvProblem.id, label: "Not now", placement: "keep" },
      { kind: "open_problem", opportunityId: csvProblem.id, label: "Decline", placement: "dismiss" },
    ],
  },
  {
    id: `new:${exportProblem.id}`,
    fingerprint: "new-export-1",
    kind: "new_problem",
    category: "product_decision",
    badge: "New problem",
    question: "Should Excel export be on the roadmap?",
    subject: exportProblem.title,
    summary: "3 companies asked for it in two weeks, 2 of them enterprise.",
    view: { text: "Matches the roadmap item “Excel export for reports” (NW-201), still in exploration." },
    recommendation: "neutral",
    evidence: [
      { label: "Reports", value: "3" },
      { label: "Companies", value: "3" },
      { label: "ARR affected", value: "$192k" },
      { label: "Trend", value: "New" },
    ],
    quotes: [{ text: "Our ops team needs the monthly report in Excel.", who: "Priya Raman, Brightline Health" }],
    explanation: { title: "Why this needs you", bullets: ["New this month", "Two enterprise companies"], detail: null },
    consequence: "Committing links the evidence to NW-201.",
    outcome: { source: exportProblem.title, verb: "links to", destination: "NW-201", destinationKind: "work" },
    primaryRecommended: false,
    rank: 2,
    occurredAt: ago(3),
    primary: { kind: "open_problem", opportunityId: exportProblem.id, label: "Commit" },
    secondary: [{ kind: "open_problem", opportunityId: exportProblem.id, label: "Not now", placement: "keep" }],
  },
  {
    id: `revisit:${ssoProblem.id}`,
    fingerprint: "revisit-sso-1",
    kind: "revisit",
    category: "product_decision",
    badge: "Revisit",
    question: "Single sign-on was deferred. Revisit it?",
    subject: ssoProblem.title,
    summary: "You asked to revisit at 3 enterprise companies. 1 has asked so far.",
    view: { text: "Deferred 6 days ago by Dana Wu." },
    recommendation: "uncertain",
    evidence: [{ label: "Companies", value: "1 of 3" }],
    quotes: [],
    explanation: { title: "Why this needs you", bullets: ["Condition not met yet"], detail: null },
    consequence: "",
    outcome: { source: ssoProblem.title, verb: "stays", destination: "deferred", destinationKind: "decision" },
    primaryRecommended: false,
    rank: 3,
    occurredAt: ago(6),
    primary: { kind: "open_problem", opportunityId: ssoProblem.id, label: "Open problem" },
    secondary: [],
  },
];

const demoDecisions: DecisionView[] = [
  {
    ...indexed,
    id: id(501),
    opportunityId: invoiceProblem.id,
    opportunityTitle: invoiceProblem.title,
    mergedInto: null,
    decision: "accepted",
    decisionMakerName: "Dana Wu",
    rationale: "Wrong tax on invoices is a compliance risk. Fix before the next billing run.",
    reconsiderationType: "none",
    reconsiderationThreshold: null,
    reconsiderationDate: null,
    reconsiderationCondition: null,
    evidenceSnapshot: { feedbackCount: 2, affectedAccounts: ["Juniper Labs"], feedbackIds: [id(8), id(12)], evidence: [{ feedbackId: id(8), customerName: "Sofia Marino", company: "Juniper Labs", text: seeds[7].text, occurredAt: ago(9) }] },
    needsReview: false,
    reviewReason: null,
    createdAt: ago(10),
  },
  {
    ...indexed,
    id: id(502),
    opportunityId: ssoProblem.id,
    opportunityTitle: ssoProblem.title,
    mergedInto: null,
    decision: "deferred",
    decisionMakerName: "Dana Wu",
    rationale: "One enterprise request so far. Revisit when three enterprise accounts ask for it.",
    reconsiderationType: "enterprise_count",
    reconsiderationThreshold: 3,
    reconsiderationDate: null,
    reconsiderationCondition: "3 enterprise companies",
    evidenceSnapshot: { feedbackCount: 1, affectedAccounts: ["Northwind Studio"], feedbackIds: [id(7)], evidence: [{ feedbackId: id(7), customerName: "Tom Becker", company: "Northwind Studio", text: seeds[6].text, occurredAt: ago(8) }] },
    needsReview: false,
    reviewReason: null,
    createdAt: ago(6),
  },
];

const prd = `# CSV imports do not finish — PRD

## Problem
CSV imports stop before completion for six reporting companies, and the importer does not say which row failed. [1] [2] [3]

## Goals
- Valid imports finish, whatever the file size.
- When a row cannot be imported, the customer sees the row number and the reason.

## Requirements
1. Upload large files in chunks and resume an interrupted upload. [4]
2. Show an actionable error for each row that cannot be processed.
3. Email the importer when a long import finishes.

## Open questions
- Which file conditions trigger the interruption?
`;

const demoArtifacts: ArtifactView[] = [
  {
    id: id(601),
    opportunityId: csvProblem.id,
    opportunityTitle: csvProblem.title,
    title: "CSV imports do not finish — PRD",
    type: "PRD",
    status: "draft",
    currentVersion: 3,
    updatedAt: ago(0, 1),
    approvedAt: null,
    content: prd,
    citations: {
      "1": { kind: "feedback", id: id(1), label: "Maya Chen, Atlas Books", detail: "Intercom", quote: seeds[0].text },
      "2": { kind: "feedback", id: id(2), label: "Jon Bell, Northwind Studio", detail: "Slack", quote: seeds[1].text },
      "3": { kind: "feedback", id: id(5), label: "Luis Ortega, Kestrel Logistics", detail: "Intercom", quote: seeds[4].text },
      "4": { kind: "work", id: importWork.id, label: "NW-142 Improve import reliability", detail: "Linear · Planned" },
    },
    versions: [
      { id: id(613), version: 3, content: prd, revisionInstruction: null, createdByName: "Dana Wu", generationType: "manual_edit", createdAt: ago(0, 1) },
      { id: id(612), version: 2, content: prd, revisionInstruction: "Add a requirement for row-level import errors", createdByName: "Happy Morse", generationType: "ai_revision", createdAt: ago(0, 3) },
      { id: id(611), version: 1, content: prd, revisionInstruction: null, createdByName: "Happy Morse", generationType: "ai_generated", createdAt: ago(1) },
    ],
  },
];

/** The ids the tour's scripts act on. */
export const demoIds = { csvProblem: csvProblem.id, csvCard: `growing:${csvProblem.id}`, importWork: importWork.id, newestReport: id(1) };

/** The decision Dana records when she commits the CSV problem in the tour. */
export function csvCommitDecision(): DecisionView {
  return {
    ...indexed,
    id: id(503),
    opportunityId: csvProblem.id,
    opportunityTitle: csvProblem.title,
    mergedInto: null,
    decision: "accepted",
    decisionMakerName: "Dana Wu",
    rationale: "Six companies are blocked, two of them enterprise. Ship retries and row-level errors together.",
    reconsiderationType: "none",
    reconsiderationThreshold: null,
    reconsiderationDate: null,
    reconsiderationCondition: null,
    evidenceSnapshot: { feedbackCount: 7, affectedAccounts: demoOpportunities[0]!.affectedAccounts, feedbackIds: demoOpportunities[0]!.supportingFeedback.map((item) => item.id), evidence: [] },
    needsReview: false,
    reviewReason: null,
    createdAt: new Date().toISOString(),
  };
}

/** The PRD section Happy Morse adds when asked for success metrics. */
export const successMetrics = `## Success metrics
- 99% of valid imports finish on the first try.
- Every failed row shows its row number and reason.
- No import support tickets for 30 days after release.
`;

export const demoWorkspace: WorkspaceSnapshot = {
  decisionCards: demoDecisionCards,
  organizing: { active: false, lastOrganizedAt: ago(0, 1) },
  processingIssues: { count: 0, message: null },
  clustering: null,
  unassignedFeedbackCount: 0,
  feedback: demoFeedback,
  opportunities: demoOpportunities,
  inbox: demoOpportunities.filter((o) => o.inboxState),
  matchReviews: [],
  productAreas: areas,
  productContext: demoProductContext,
  decisions: demoDecisions,
  artifacts: demoArtifacts,
};
