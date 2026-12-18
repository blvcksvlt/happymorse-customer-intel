import React, { useEffect, useState } from "react";
import { Box, Button, Heading, Inline, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, ProgressBar, SectionMessage, Select, Stack, Text, TextArea, Textfield } from "@forge/react";
import type { DeliveryPlan } from "../../shared/contracts";
import { call } from "../call";
import { useWorkspace, waitForJob } from "./workspace";
import { Btn, notify, panel } from "./ui";

// Send an approved customer problem to Jira: Happy Morse plans a parent issue and child issues from
// the problem and its documents, the PM reviews and edits the plan, then picks the project.

type Project = { key: string; name: string; projectTypeKey: string };
export type Published = { parent: { key: string; url: string | null }; children: Array<{ key: string; title: string; url: string | null }>; failed: string[] };

export function PlanModal({ entityType, entityId, version, onClose }: { entityType: "opportunity" | "artifact"; entityId: string; version?: number; onClose: (published?: Published) => void }) {
  const { refresh } = useWorkspace();
  const [plan, setPlan] = useState<DeliveryPlan | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectKey, setProjectKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    call<{ projects?: Project[] }>("getProjects").then((result) => {
      const usable = (result.projects ?? []).filter((project) => project.projectTypeKey !== "service_desk");
      setProjects(usable);
      if (usable[0]) setProjectKey(usable[0].key);
    }).catch(() => undefined);
    call<{ jobId?: string; error?: string }>("startDeliveryPlan", { entityType, entityId })
      .then((started) => {
        if (started.error || !started.jobId) throw new Error(started.error ?? "The plan could not be prepared.");
        return waitForJob<DeliveryPlan>(started.jobId);
      })
      .then(setPlan)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "The plan could not be prepared."));
  }, [entityType, entityId]);

  async function publish() {
    if (!plan || !projectKey) return;
    setBusy(true);
    setError("");
    try {
      const result = await call<Published & { error?: string }>("publishDelivery", {
        entityType, entityId, version, projectKey, plan: { priority: plan.priority, parent: plan.parent, children: plan.children },
      });
      if (result.error) throw new Error(result.error);
      await refresh();
      onClose(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The issues could not be created.");
    } finally { setBusy(false); }
  }

  const options = projects.map((project) => ({ label: `${project.name} (${project.key})`, value: project.key }));
  return (
    <Modal onClose={() => onClose()} width="x-large">
      <ModalHeader><ModalTitle>Create Jira work</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
          {!plan && !error ? (
            <Stack space="space.100">
              <Text>{entityType === "artifact" ? "Happy Morse is planning the Jira issues from this document…" : "Happy Morse is planning the Jira issues from this problem and its documents…"}</Text>
              <ProgressBar isIndeterminate ariaLabel="Planning issues" />
            </Stack>
          ) : null}
          {plan ? (
            <Stack space="space.200">
              <Text color="color.text.subtle">{`Suggested Jira priority: ${plan.priority.charAt(0).toUpperCase()}${plan.priority.slice(1)}. Review and edit the issues, then choose the project.`}</Text>
              <Box xcss={panel}>
                <Stack space="space.100">
                  <Heading size="xsmall">Parent issue</Heading>
                  <Textfield value={plan.parent.title} onChange={(event) => setPlan({ ...plan, parent: { ...plan.parent, title: event.target.value } })} />
                  <TextArea value={plan.parent.description} minimumRows={6} onChange={(event) => setPlan({ ...plan, parent: { ...plan.parent, description: event.target.value } })} />
                </Stack>
              </Box>
              {plan.children.map((ticket, index) => (
                <Box key={ticket.key} xcss={panel}>
                  <Stack space="space.100">
                    <Inline spread="space-between" alignBlock="center">
                      <Heading size="xsmall">{ticket.kind === "bug" ? "Bug" : ticket.kind === "task" ? "Task" : "Story"}</Heading>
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
              <Stack space="space.050">
                <Heading size="xsmall">Project</Heading>
                <Select options={options} value={options.find((item) => item.value === projectKey)} onChange={(value: { value: string } | null) => setProjectKey(value?.value ?? "")} />
              </Stack>
            </Stack>
          ) : null}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Btn appearance="subtle" onClick={() => onClose()}>Cancel</Btn>
        <Btn appearance="primary" isDisabled={!plan || !projectKey || busy} onClick={() => { void publish(); }}>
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
            notify(`Created ${published.parent.key} with ${published.children.length} child ${published.children.length === 1 ? "issue" : "issues"}${published.failed.length ? `; ${published.failed.length} could not be created` : ""}.`);
          }
        }} /> : null}
      </ModalTransition>
    </Box>
  );
}
