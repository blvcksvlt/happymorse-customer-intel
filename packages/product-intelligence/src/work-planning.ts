// How the team has planned a piece of Jira work: its priority and whether it has started.
// Compared with customer demand, it shows when customers rank something higher than the team does.

export type WorkPlanning = {
  // 1 urgent (Jira Highest or Blocker), 2 high, 3 medium, 4 low (Low, Lowest, Trivial); null when unset.
  priority: number | null;
  priorityLabel: string | null;
  estimate: number | null;
  inProgress: boolean;
};

export type PlanningDescription = {
  summary: string;
  scheduled: boolean;
  lowPriority: boolean;
  slipped: boolean;
};

const jiraPriorities: Record<string, number> = {
  highest: 1, blocker: 1, critical: 1, urgent: 1,
  high: 2, major: 2,
  medium: 3, normal: 3,
  low: 4, lowest: 4, minor: 4, trivial: 4,
};

export function planningFromMetadata(metadata: Record<string, unknown> | null | undefined): WorkPlanning | null {
  // Jira issues synced by the Forge app carry their priority and status category.
  if (!metadata || metadata.sourceType !== "jira" || !metadata.jira || typeof metadata.jira !== "object") return null;
  const jira = metadata.jira as { priority?: unknown; statusCategory?: unknown };
  const label = typeof jira.priority === "string" && jira.priority.trim() ? jira.priority.trim() : null;
  return {
    priority: label ? jiraPriorities[label.toLowerCase()] ?? null : null,
    priorityLabel: label,
    estimate: null,
    inProgress: String(jira.statusCategory ?? "").toLowerCase() === "indeterminate",
  };
}

export function describePlanning(planning: WorkPlanning): PlanningDescription {
  const lowPriority = !planning.priority || planning.priority === 4;
  const priorityText = planning.priorityLabel ? `${planning.priorityLabel} priority` : "No priority";
  return { summary: `${priorityText} · ${planning.inProgress ? "in progress" : "not started"}`, scheduled: planning.inProgress, lowPriority, slipped: false };
}

// Customers rank the problem highly, but the team has the work at a low priority.
export function demandOutpacesPlanning(input: { planning: WorkPlanning | null; impactScore: number; completed: boolean; now?: Date }) {
  if (!input.planning || input.completed || input.impactScore < 50) return null;
  if (!describePlanning(input.planning).lowPriority) return null;
  return `Customers rank this highly (impact ${Math.round(input.impactScore)}), but the work ${input.planning.priorityLabel ? `is marked ${input.planning.priorityLabel} priority` : "has no priority"} in Jira.`;
}
