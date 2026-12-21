import React, { useEffect, useState } from "react";
import { Box, Button, Heading, Inline, Label, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, ProgressBar, SectionMessage, Select, Stack, Text, TextArea, Textfield, UserPicker, xcss } from "@forge/react";
import type { DeliveryPlan } from "../../shared/contracts";
import type { CreateOptions } from "../../jira";
import { call } from "../call";
import { useWorkspace, waitForJob } from "./workspace";
import { Btn, notify, panel } from "./ui";
import { documentChoices, noDocument, parseDocumentValue } from "./attach-options";

// Send an approved customer problem to Jira: Happy Morse plans a parent issue and child issues from
// the problem and its documents, the PM reviews and edits the plan, then picks the project.

type Project = { key: string; name: string; projectTypeKey: string };
type Option = { label: string; value: string };
type Choices = { topTypeId: string; parentKey: string; priority: string; assigneeId: string; sprintId: string; componentIds: string[]; labels: string[] };
const noChoices: Choices = { topTypeId: "", parentKey: "", priority: "", assigneeId: "", sprintId: "", componentIds: [], labels: [] };
const priorityName = { urgent: "Highest", high: "High", medium: "Medium", low: "Low" } as const;
const half = xcss({ width: "100%", flexGrow: 1, minWidth: "0px" });

/** Fields side by side, two to a row. */
function FieldRows({ fields }: { fields: React.ReactNode[] }) {
  const rows: React.ReactNode[][] = [];
  for (let index = 0; index < fields.length; index += 2) rows.push(fields.slice(index, index + 2));
  return (
    <Stack space="space.200">
      {rows.map((row, index) => (
        <Inline key={index} space="space.200" alignBlock="end">
          {row.map((field, position) => <Box key={position} xcss={half}>{field}</Box>)}
          {row.length === 1 ? <Box xcss={half}>{null}</Box> : null}
        </Inline>
      ))}
    </Stack>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return <Stack space="space.050"><Label labelFor={id}>{label}</Label>{children}</Stack>;
}
export type Published = { parent: { key: string; url: string | null }; children: Array<{ key: string; title: string; url: string | null }>; failed: string[]; document?: string | null; documentError?: string | null };

/** Where the document went, for the message after the issues are created. */
export function attachNote(published: Published) {
  if (published.document) return ` The ${published.document} is in ${published.parent.key}’s description.`;
  if (published.documentError) return ` The document couldn’t be added to ${published.parent.key}: ${published.documentError}`;
  return "";
}

export function PlanModal({ entityType, entityId, version, onClose }: { entityType: "opportunity" | "artifact"; entityId: string; version?: number; onClose: (published?: Published) => void }) {
  const { refresh, snapshot } = useWorkspace();
  const [documents] = useState(() => documentChoices(snapshot.artifacts, entityType, entityId));
  const [documentChoice, setDocumentChoice] = useState(documents.initial);
  const [plan, setPlan] = useState<DeliveryPlan | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectKey, setProjectKey] = useState("");
  const [jiraOptions, setJiraOptions] = useState<CreateOptions | null>(null);
  const [choices, setChoices] = useState<Choices>(noChoices);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    call<{ projects?: Project[] }>("getProjects").then((result) => {
      const usable = (result.projects ?? []).filter((project) => project.projectTypeKey !== "service_desk");
      setProjects(usable);
      if (usable[0]) setProjectKey(usable[0].key);
    }).catch(() => undefined);
  }, []);

  // The plan comes from the chosen document version, so the issues match the file attached in Jira.
  useEffect(() => {
    let current = true;
    setPlan(null);
    setError("");
    const document = parseDocumentValue(documentChoice);
    call<{ jobId?: string; error?: string }>("startDeliveryPlan", { entityType, entityId, ...(document ? { document } : {}) })
      .then((started) => {
        if (started.error || !started.jobId) throw new Error(started.error ?? "The plan could not be prepared.");
        return waitForJob<DeliveryPlan>(started.jobId);
      })
      .then((ready) => { if (current) setPlan(ready); })
      .catch((reason: unknown) => { if (current) setError(reason instanceof Error ? reason.message : "The plan could not be prepared."); });
    return () => { current = false; };
  }, [entityType, entityId, documentChoice]);

  // What the chosen project offers. Changing project starts the choices again.
  useEffect(() => {
    setJiraOptions(null);
    setChoices(noChoices);
    if (!projectKey) return;
    let current = true;
    call<{ options?: CreateOptions }>("getCreateOptions", { projectKey }).then((result) => {
      if (!current || !result.options) return;
      const options = result.options;
      setJiraOptions(options);
      const epic = options.types.find((type) => type.level >= 1);
      setChoices({ ...noChoices, topTypeId: (epic ?? options.types[0])?.id ?? "" });
    }).catch(() => undefined);
    return () => { current = false; };
  }, [projectKey]);

  async function publish() {
    if (!plan || !projectKey) return;
    setBusy(true);
    setError("");
    try {
      const result = await call<Published & { error?: string }>("publishDelivery", {
        entityType, entityId, version, projectKey, plan: { priority: plan.priority, parent: plan.parent, children: plan.children },
        ...(parseDocumentValue(documentChoice) ? { attach: parseDocumentValue(documentChoice) } : {}),
        choices: {
          ...(choices.topTypeId ? { topTypeId: choices.topTypeId } : {}),
          ...(choices.parentKey && !topIsParent ? { parentKey: choices.parentKey } : {}),
          ...(choices.priority ? { priority: choices.priority } : {}),
          ...(choices.assigneeId ? { assigneeId: choices.assigneeId } : {}),
          ...(choices.sprintId ? { sprintId: Number(choices.sprintId) } : {}),
          componentIds: choices.componentIds,
          labels: choices.labels,
        },
      });
      if (result.error) throw new Error(result.error);
      await refresh();
      onClose(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The issues could not be created.");
    } finally { setBusy(false); }
  }

  const options = projects.map((project) => ({ label: `${project.name} (${project.key})`, value: project.key }));
  const set = (change: Partial<Choices>) => setChoices({ ...choices, ...change });
  const onScreen = (field: string) => Boolean(jiraOptions?.fields[choices.topTypeId]?.includes(field));
  const top = jiraOptions?.types.find((type) => type.id === choices.topTypeId);
  const topIsParent = (top?.level ?? 0) >= 1;
  const subtasks = Boolean(jiraOptions && top && !topIsParent && jiraOptions.subtasks);
  const suggested = plan ? priorityName[plan.priority] : "";
  const pick = (list: Option[], value: string) => list.find((item) => item.value === value) ?? null;
  const typeOptions = (jiraOptions?.types ?? []).map((type) => ({ label: type.name, value: type.id }));
  const epicOptions = (jiraOptions?.epics ?? []).map((epic) => ({ label: `${epic.key} ${epic.title}`, value: epic.key }));
  const priorityOptions = (jiraOptions?.priorities ?? []).map((name) => ({ label: name === suggested ? `${name} (suggested)` : name, value: name }));
  const sprintOptions = (jiraOptions?.sprints ?? []).map((sprint) => ({ label: sprint.state === "active" ? `${sprint.name} (active)` : sprint.name, value: String(sprint.id) }));
  const componentOptions = (jiraOptions?.components ?? []).map((component) => ({ label: component.name, value: component.id }));
  const labelOptions = (jiraOptions?.labels ?? []).map((label) => ({ label, value: label }));
  const whereFields: React.ReactNode[] = [
    <Field key="project" id="jira-project" label="Project">
      <Select inputId="jira-project" options={options} value={pick(options, projectKey)} onChange={(value: Option | null) => setProjectKey(value?.value ?? "")} />
    </Field>,
  ];
  if (jiraOptions && typeOptions.length > 1) whereFields.push(
    <Field key="type" id="jira-type" label="Work type">
      <Select inputId="jira-type" options={typeOptions} value={pick(typeOptions, choices.topTypeId)} onChange={(value: Option | null) => set({ topTypeId: value?.value ?? choices.topTypeId })} />
    </Field>,
  );
  if (jiraOptions && !topIsParent && onScreen("parent") && epicOptions.length) whereFields.push(
    <Field key="under" id="jira-under" label="Put it under">
      <Select inputId="jira-under" isClearable placeholder="No epic" options={epicOptions} value={pick(epicOptions, choices.parentKey)} onChange={(value: Option | null) => set({ parentKey: value?.value ?? "" })} />
    </Field>,
  );
  if (jiraOptions && onScreen("priority") && priorityOptions.length) whereFields.push(
    <Field key="priority" id="jira-priority" label="Priority">
      <Select inputId="jira-priority" options={priorityOptions} value={pick(priorityOptions, choices.priority || suggested)} onChange={(value: Option | null) => set({ priority: value?.value ?? "" })} />
    </Field>,
  );
  if (jiraOptions && onScreen("assignee")) whereFields.push(
    <UserPicker key="assignee" name="assignee" label="Assignee" placeholder="Unassigned" onChange={(user) => set({ assigneeId: user?.id ?? "" })} />,
  );
  const sprintShown = jiraOptions && sprintOptions.length > 0 && (topIsParent
    ? Object.entries(jiraOptions.fields).some(([id, fields]) => id !== choices.topTypeId && fields.includes("sprint"))
    : onScreen("sprint"));
  if (sprintShown) whereFields.push(
    <Field key="sprint" id="jira-sprint" label="Sprint">
      <Select inputId="jira-sprint" isClearable placeholder="Backlog" options={sprintOptions} value={pick(sprintOptions, choices.sprintId)} onChange={(value: Option | null) => set({ sprintId: value?.value ?? "" })} />
    </Field>,
  );
  if (jiraOptions && onScreen("components") && componentOptions.length) whereFields.push(
    <Field key="components" id="jira-components" label="Components">
      <Select inputId="jira-components" isMulti placeholder="None" options={componentOptions} value={componentOptions.filter((item) => choices.componentIds.includes(item.value))} onChange={(value: Option[] | null) => set({ componentIds: (value ?? []).map((item) => item.value) })} />
    </Field>,
  );
  if (jiraOptions && onScreen("labels") && labelOptions.length) whereFields.push(
    <Field key="labels" id="jira-labels" label="Labels">
      <Select inputId="jira-labels" isMulti placeholder="happy-morse is always added" options={labelOptions} value={labelOptions.filter((item) => choices.labels.includes(item.value))} onChange={(value: Option[] | null) => set({ labels: (value ?? []).map((item) => item.value) })} />
    </Field>,
  );
  return (
    <Modal onClose={() => onClose()} width="x-large">
      <ModalHeader><ModalTitle>Create Jira work</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          {documents.options.length > 1 ? (
            <Field id="jira-document" label="Document to add">
              <Select inputId="jira-document" options={documents.options} value={documents.options.find((item) => item.value === documentChoice)} isDisabled={busy} onChange={(value: Option | null) => setDocumentChoice(value?.value ?? noDocument)} />
              <Text size="small" color="color.text.subtle">{documentChoice === noDocument
                ? "Happy Morse plans the issues from the problem and its documents. No document is added."
                : "Happy Morse plans the issues from this version and adds it to the top issue’s description as formatted text."}</Text>
            </Field>
          ) : null}
          {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
          {!plan && !error ? (
            <Stack space="space.100">
              <Text>{documentChoice !== noDocument ? "Happy Morse is planning the Jira issues from this document version…" : "Happy Morse is planning the Jira issues from this problem and its documents…"}</Text>
              <ProgressBar isIndeterminate ariaLabel="Planning issues" />
            </Stack>
          ) : null}
          {plan ? (
            <Stack space="space.200">
              <Text color="color.text.subtle">{`Suggested Jira priority: ${plan.priority.charAt(0).toUpperCase()}${plan.priority.slice(1)}. Review and edit the issues, then choose where they go in Jira.`}</Text>
              <Box xcss={panel}>
                <Stack space="space.100">
                  <Heading size="xsmall">{top?.name ?? "Parent issue"}</Heading>
                  <Textfield value={plan.parent.title} onChange={(event) => setPlan({ ...plan, parent: { ...plan.parent, title: event.target.value } })} />
                  <TextArea value={plan.parent.description} minimumRows={6} onChange={(event) => setPlan({ ...plan, parent: { ...plan.parent, description: event.target.value } })} />
                </Stack>
              </Box>
              {plan.children.map((ticket, index) => (
                <Box key={ticket.key} xcss={panel}>
                  <Stack space="space.100">
                    <Inline spread="space-between" alignBlock="center">
                      <Heading size="xsmall">{subtasks ? "Sub-task" : ticket.kind === "bug" ? "Bug" : ticket.kind === "task" ? "Task" : "Story"}</Heading>
                      <Btn appearance="subtle" spacing="compact" onClick={() => setPlan({ ...plan, children: plan.children.filter((_, position) => position !== index) })}>Remove</Btn>
                    </Inline>
                    <Textfield value={ticket.title} onChange={(event) => setPlan({ ...plan, children: plan.children.map((item, position) => position === index ? { ...item, title: event.target.value } : item) })} />
                    <Text size="small" color="color.text.subtle">{ticket.description.slice(0, 400)}</Text>
                    {ticket.acceptanceCriteria.map((line) => <Text key={line} size="small">{`• ${line}`}</Text>)}
                  </Stack>
                </Box>
              ))}
              {plan.openQuestions.length > 0 ? (
                <SectionMessage appearance="information" title="Open questions">
                  {plan.openQuestions.map((question) => <Text key={question}>{`• ${question}`}</Text>)}
                </SectionMessage>
              ) : null}
              <Box xcss={panel}>
                <Stack space="space.200">
                  <Heading size="xsmall">Where it goes in Jira</Heading>
                  <FieldRows fields={whereFields} />
                  {projectKey && !jiraOptions ? <ProgressBar isIndeterminate ariaLabel="Loading the project’s options" /> : null}
                </Stack>
              </Box>
            </Stack>
          ) : null}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Btn appearance="subtle" onClick={() => onClose()}>Cancel</Btn>
        <Btn appearance="primary" isDisabled={!plan || !projectKey || !jiraOptions || busy} onClick={() => { void publish(); }}>
          {busy ? "Creating issues…" : plan && plan.children.length === 0 ? "Create the issue in Jira" : `Create ${plan ? plan.children.length + 1 : ""} issues in Jira`}
        </Btn>
      </ModalFooter>
    </Modal>
  );
}

export function SendToJira({ entityType, entityId }: { entityType: "opportunity" | "artifact"; entityId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Box xcss={panel}>
      <Stack space="space.100">
        <Heading size="small">Send to Jira</Heading>
        <Text>Creates a parent issue with child issues from this problem and its documents, including the customer evidence. You review everything first.</Text>
        <Inline><Btn appearance="discovery" onClick={() => setOpen(true)}>Plan the Jira issues</Btn></Inline>
      </Stack>
      <ModalTransition>
        {open ? <PlanModal entityType={entityType} entityId={entityId} onClose={(published) => {
          setOpen(false);
          if (published) {
            notify(`Created ${published.parent.key} with ${published.children.length} child ${published.children.length === 1 ? "issue" : "issues"}${published.failed.length ? `; ${published.failed.length} could not be created` : ""}.${attachNote(published)}`);
          }
        }} /> : null}
      </ModalTransition>
    </Box>
  );
}
