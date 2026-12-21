// What a Jira project lets Happy Morse set when it creates issues, read from Jira's create screens.
// Pure, so the rules can be tested without Jira.

export type CreateField = { fieldId: string; custom?: string; allowedValues?: Array<{ id: string; name?: string; value?: string }> };

/** The fields a create screen shows, by id, plus the id of the Sprint field when there is one. */
export function readScreen(fields: CreateField[]) {
  const ids = new Set(fields.map((field) => field.fieldId));
  const sprintFieldId = fields.find((field) => field.custom === "com.pyxis.greenhopper.jira:gh-sprint")?.fieldId ?? null;
  const values = (fieldId: string) => (fields.find((field) => field.fieldId === fieldId)?.allowedValues ?? [])
    .map((value) => ({ id: value.id, name: value.name ?? value.value ?? value.id }));
  return { ids, sprintFieldId, priorities: values("priority"), components: values("components") };
}
export type Screen = ReturnType<typeof readScreen>;

/** The choices made in Create Jira work. Every one is optional. */
export type CreateChoices = {
  topTypeId?: string;
  parentKey?: string;
  priority?: string;
  assigneeId?: string;
  sprintId?: number;
  componentIds?: string[];
  labels?: string[];
};

/** The optional fields for one issue, keeping only those its create screen shows. */
export function optionalFields(screen: Screen, choices: CreateChoices, include: { parent?: string; sprint?: boolean }) {
  const fields: Record<string, unknown> = {};
  const labels = [...new Set(["happy-morse", ...(choices.labels ?? [])])];
  if (screen.ids.has("labels")) fields.labels = labels;
  if (include.parent && screen.ids.has("parent")) fields.parent = { key: include.parent };
  if (choices.priority && screen.ids.has("priority")) fields.priority = { name: choices.priority };
  if (choices.assigneeId && screen.ids.has("assignee")) fields.assignee = { accountId: choices.assigneeId };
  if (choices.componentIds?.length && screen.ids.has("components")) fields.components = choices.componentIds.map((id) => ({ id }));
  if (include.sprint && choices.sprintId && screen.sprintFieldId) fields[screen.sprintFieldId] = choices.sprintId;
  return fields;
}

export type IssueTypeInfo = { id: string; name: string; subtask?: boolean; hierarchyLevel?: number };

/**
 * How the issues hang together. An Epic (or higher) at the top: the tickets go under it and into the
 * sprint. A Story or Task at the top: it can sit under an existing epic and goes into the sprint, and
 * the tickets become its sub-tasks, or stand beside it when the project has no sub-tasks.
 */
export function layout(types: IssueTypeInfo[], topTypeId: string) {
  const top = types.find((type) => type.id === topTypeId);
  const topIsParent = (top?.hierarchyLevel ?? 0) >= 1;
  const subtask = types.find((type) => type.subtask) ?? null;
  return {
    topIsParent,
    topInSprint: !topIsParent,
    childrenAs: topIsParent ? "children" as const : subtask ? "subtasks" as const : "standalone" as const,
    subtaskTypeId: subtask?.id ?? null,
  };
}
