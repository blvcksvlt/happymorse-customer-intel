// Shapes shared by the Forge functions and the UI. They mirror packages/integrations/src/jira.ts.

export type JiraIssueRecord = {
  id: string;
  key: string;
  summary: string;
  description: string;
  issueType: string;
  status: string;
  statusCategory: string;
  projectKey: string;
  projectName: string;
  priority: string | null;
  labels: string[];
  created: string;
  updated: string;
};

export type BackendEvidence = {
  id: string;
  feedbackText: string;
  customerName: string;
  company: string;
  source: string;
  occurredAt: string;
  accountId: string | null;
  arr: number | null;
  currency: string | null;
  segment: string | null;
  severity: string | null;
  urgency: string | null;
  confidence: number | null;
  via: "direct" | "problem";
};

export type BackendProblem = {
  id: string;
  title: string;
  problemStatement: string;
  summary: string;
  status: string;
  impactScore: number;
  trend: string;
  accountCount: number;
  totalArr: number;
  feedbackCount: number;
};

export type HealthView = {
  strength: "solid" | "mixed" | "thin";
  summary: string;
  findings: Array<{ id: string; level: "caution" | "note"; title: string; detail: string }>;
};

export type ScoreView = {
  score: number;
  trend: string;
  attentionLevel: string;
  accountCount: number;
  feedbackCount: number;
  totalArr: number;
  arrLabel: string | null;
  explanation: string[];
  segments: Record<string, number>;
};

export type Quote = { key: string; company: string; segment: string | null; arrLabel: string | null; occurredAt: string; text: string; severity: string | null };

export type IssueInsight = {
  issueId: string;
  key: string;
  summary: string;
  status: string;
  url: string;
  tracked: boolean;
  score: ScoreView | null;
  health: HealthView | null;
  fingerprint: string | null;
  quotes: Quote[];
  problems: Array<{ id: string; title: string }>;
};

export type CounterCase = {
  caseAgainst: string;
  risks: Array<{ point: string; citations: string[] }>;
  questions: string[];
  whatWouldChangeIt: string;
  evidenceIsStrong: boolean;
  droppedCitations: number;
};

export type ChallengeRecord = {
  fingerprint: string;
  health: HealthView;
  counterCase: CounterCase | null;
  aiStatus: "ok" | "unavailable" | "skipped";
  aiError: string | null;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  createdAt: string;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
};
