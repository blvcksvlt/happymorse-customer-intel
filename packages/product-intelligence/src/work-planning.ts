// How the team has planned a piece of work (from Linear or Jira): priority, cycle or sprint, due date,
// project or release target.
// Compared with customer demand, it shows when customers rank something higher than the team does.

export type WorkPlanning = {
  // Linear priority: 0 no priority, 1 urgent, 2 high, 3 medium, 4 low.
  priority: number | null;
  priorityLabel: string | null;
  estimate: number | null;
  dueDate: string | null;
  cycle: { number: number; name: string | null; startsAt: string; endsAt: string } | null;
  project: { name: string; targetDate: string | null } | null;
};

export type PlanningDescription = {
  summary: string;
  scheduled: boolean;
  lowPriority: boolean;
  slipped: boolean;
};

const shortDate = (value: string) => new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function planningFromMetadata(metadata: Record<string, unknown> | null | undefined): WorkPlanning | null {
  // Only issues synced with planning fields carry them; older records return null until the next sync.
  if (!metadata || !["linear_issue", "jira_issue"].includes(String(metadata.sourceType)) || !("priority" in metadata)) return null;
  const cycle = metadata.cycle as WorkPlanning["cycle"] | undefined;
  const project = metadata.project as { name?: string; targetDate?: string | null } | null | undefined;
  return {
    priority: typeof metadata.priority === "number" ? metadata.priority : null,
    priorityLabel: typeof metadata.priorityLabel === "string" ? metadata.priorityLabel : null,
    estimate: typeof metadata.estimate === "number" ? metadata.estimate : null,
    dueDate: typeof metadata.dueDate === "string" ? metadata.dueDate : null,
    cycle: cycle && typeof cycle.number === "number" ? cycle : null,
    project: project?.name ? { name: project.name, targetDate: project.targetDate ?? null } : null,
  };
}

export function describePlanning(planning: WorkPlanning, now = new Date()): PlanningDescription {
  const lowPriority = !planning.priority || planning.priority === 4;
  const priorityText = !planning.priority ? "No priority" : `${planning.priorityLabel ?? ["", "Urgent", "High", "Medium", "Low"][planning.priority] ?? "Unknown"} priority`;
  const time = now.getTime();
  let schedule = "not scheduled";
  let scheduled = false;
  let slipped = false;
  const cycle = planning.cycle;
  const cycleName = cycle ? cycle.name?.trim() || `Cycle ${cycle.number}` : "";
  if (cycle && new Date(cycle.startsAt).getTime() <= time && time <= new Date(cycle.endsAt).getTime()) {
    schedule = `in the current cycle (${cycleName}, ends ${shortDate(cycle.endsAt)})`;
    scheduled = true;
  } else if (cycle && new Date(cycle.startsAt).getTime() > time) {
    schedule = `planned for ${cycleName} (starts ${shortDate(cycle.startsAt)})`;
    scheduled = true;
  } else if (cycle) {
    schedule = `was in ${cycleName}, which ended ${shortDate(cycle.endsAt)}`;
    slipped = true;
  } else if (planning.dueDate) {
    scheduled = new Date(planning.dueDate).getTime() >= time;
    slipped = !scheduled;
    schedule = scheduled ? `due ${shortDate(planning.dueDate)}` : `was due ${shortDate(planning.dueDate)}`;
  } else if (planning.project?.targetDate) {
    scheduled = new Date(planning.project.targetDate).getTime() >= time;
    slipped = !scheduled;
    schedule = `${scheduled ? "in" : "in overdue"} project “${planning.project.name}” (target ${shortDate(planning.project.targetDate)})`;
  } else if (planning.project) {
    schedule = `in project “${planning.project.name}”, no target date`;
  }
  return { summary: `${priorityText} · ${schedule}`, scheduled, lowPriority, slipped };
}

// Customers rank the problem highly, but the team hasn't prioritized or scheduled the work.
export function demandOutpacesPlanning(input: { planning: WorkPlanning | null; impactScore: number; completed: boolean; now?: Date }) {
  if (!input.planning || input.completed || input.impactScore < 50) return null;
  const description = describePlanning(input.planning, input.now);
  const gaps = [
    description.lowPriority ? (input.planning.priority ? "is marked Low priority" : "has no priority") : null,
    description.slipped ? "missed its planned date" : !description.scheduled ? "isn't scheduled" : null,
  ].filter(Boolean);
  if (gaps.length === 0) return null;
  return `Customers rank this highly (impact ${Math.round(input.impactScore)}), but the work ${gaps.join(" and ")}.`;
}
