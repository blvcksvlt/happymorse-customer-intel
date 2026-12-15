import type { ProductIconName } from "@happymorse/design-system";

export const workspaceNavigation = [
  { label: "Home", icon: "home", description: "See customer-demand analytics, product coverage, and workspace setup." },
  { label: "Decision Inbox", icon: "inbox", description: "Review product decisions that need your attention." },
  { label: "Customer Feedback", icon: "feedback", description: "Browse every customer report and Happy Morse’s analysis." },
  { label: "Customer Problems", icon: "opportunity", description: "See customer problems grouped and ranked by business impact." },
  { label: "Product Backlog", icon: "context", description: "Track features, bugs, roadmap items, and delivery work." },
  { label: "Decision History", icon: "memory", description: "Review past decisions with their rationale and evidence." },
  { label: "Integrations", icon: "integrations", description: "Connect the tools Happy Morse learns from and sends work to." },
  { label: "Walkthrough", icon: "walkthrough", description: "Learn how every workspace section and control works." },
] as const satisfies ReadonlyArray<{ label: string; icon: ProductIconName; description: string }>;

export type WorkspaceSectionName = (typeof workspaceNavigation)[number]["label"];

const sectionAliases: Record<string, WorkspaceSectionName> = {
  "Decision Inbox": "Decision Inbox",
  Decisions: "Decision Inbox",
  Home: "Home",
  "Product Inbox": "Decision Inbox",
  "Customer Problems": "Customer Problems",
  Problems: "Customer Problems",
  Opportunities: "Customer Problems",
  Artifacts: "Customer Problems",
  "Customer Feedback": "Customer Feedback",
  Feedback: "Customer Feedback",
  "Product Backlog": "Product Backlog",
  "Existing work": "Product Backlog",
  "Product Context": "Product Backlog",
  Documents: "Product Backlog",
  "Decision History": "Decision History",
  History: "Decision History",
  "Product Memory": "Decision History",
  Integrations: "Integrations",
  Settings: "Integrations",
  Walkthrough: "Walkthrough",
  Tour: "Walkthrough",
  Help: "Walkthrough",
};

export function resolveWorkspaceSection(
  section: string | null | undefined,
  fallback: WorkspaceSectionName = "Home",
): WorkspaceSectionName {
  return section ? sectionAliases[section] ?? fallback : fallback;
}
