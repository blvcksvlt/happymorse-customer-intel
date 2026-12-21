import React, { useEffect, useState } from "react";
import { Box, Inline, ProgressBar, SectionMessage, Select, Stack, Text, xcss } from "@forge/react";
import { call } from "../call";
import { useWorkspace } from "./workspace";
import { Btn, PageHeader, Section, notify } from "./ui";

const fieldBox = xcss({ width: "480px", maxWidth: "100%" });
const pickerBox = xcss({ width: "320px" });

// Settings: where customer feedback comes from, and sample data. Which Jira projects hold the backlog
// is chosen with Sync Jira in Product Backlog, and CSV import is in Customer Feedback, so each thing
// has one home.

type Project = { id: string; key: string; name: string; projectTypeKey?: string };
type Option = { label: string; value: string };
type Intake = {
  settings: { serviceProjects: string[] };
  status: { state: "idle" | "running" | "done" | "failed"; sent: number; found: number; error: string | null; updatedAt: string };
  serviceProjects: Project[];
  error?: string;
};
type Demo = { state: "idle" | "running" | "done" | "failed"; created: number; total: number; projectKey: string | null; error: string | null };

function FeedbackSources() {
  const { refresh } = useWorkspace();
  const [intake, setIntake] = useState<Intake | null>(null);
  const [sources, setSources] = useState<Option[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const result = await call<Intake>("getIntake").catch(() => ({ error: "Feedback sources could not be loaded. Try again." } as Intake));
    if (result.error) { setError(result.error); return; }
    setIntake(result);
    setSources(result.settings.serviceProjects.map((key) => ({ label: result.serviceProjects.find((project) => project.key === key)?.name ?? key, value: key })));
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (intake?.status.state !== "running") return;
    const timer = setTimeout(() => { void load(); void refresh().catch(() => undefined); }, 4000);
    return () => clearTimeout(timer);
  }, [intake?.status]);

  const running = intake?.status.state === "running";
  return (
    <Section title="Customer feedback sources" description="Happy Morse reads customer feedback where your team already receives it in Jira.">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      <Stack space="space.100">
        <Text weight="semibold">Jira Service Management projects</Text>
        <Text color="color.text.subtle">Every request in these projects is treated as customer feedback. The reporter’s organization (or email domain) is used as the company.</Text>
        {intake && intake.serviceProjects.length === 0 ? <Text color="color.text.subtle">No Jira Service Management projects on this site yet.</Text> : null}
        <Box xcss={fieldBox}><Select isMulti placeholder="Choose service projects" options={(intake?.serviceProjects ?? []).map((project) => ({ label: `${project.name} (${project.key})`, value: project.key }))} value={sources} onChange={(value: Option[] | null) => setSources(value ?? [])} /></Box>
      </Stack>
      <Stack space="space.100">
        <Text weight="semibold">Customer feedback issues in any project</Text>
        <Text color="color.text.subtle">Issues of the type “Customer feedback”, or with the label customer-feedback, are read as customer reports too. Add the issue type in Project settings → Issue types, and put it on a Jira form so customers or support can file feedback directly.</Text>
      </Stack>
      {running ? <ProgressBar isIndeterminate ariaLabel="Importing customer feedback" /> : null}
      {intake?.status.state === "failed" ? <SectionMessage appearance="error"><Text>{intake.status.error ?? "The import failed. Try again."}</Text></SectionMessage> : null}
      <Inline space="space.150" alignBlock="center">
        <Btn appearance="primary" isDisabled={busy || !intake || running} onClick={async () => {
          setBusy(true);
          setError(null);
          const result = await call<{ error?: string }>("saveIntake", { serviceProjects: sources.map((option) => option.value) }).catch(() => ({ error: "That didn’t save. Try again." }));
          setBusy(false);
          if (result.error) { setError(result.error); return; }
          notify("Saved. Importing the last year of customer feedback from Jira.");
          void load();
        }}>Save and import</Btn>
        {running ? <Text color="color.text.subtle">{`Importing…${intake?.status.found ? ` ${intake.status.found} reports found` : ""}`}</Text> : null}
        {intake?.status.state === "done" ? <Text color="color.text.subtle">{`Last import: ${intake.status.sent} reports sent for analysis.`}</Text> : null}
      </Inline>
    </Section>
  );
}

function SampleData() {
  const { refresh } = useWorkspace();
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Option | null>(null);
  const [demo, setDemo] = useState<Demo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call<{ projects?: Project[] }>("getProjects").then((result) => setProjects((result.projects ?? []).filter((item) => item.projectTypeKey !== "service_desk"))).catch(() => undefined);
    call<{ demo: Demo }>("getDemoStatus").then((result) => setDemo(result.demo)).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (demo?.state !== "running") return;
    const timer = setTimeout(async () => {
      const result = await call<{ demo: Demo }>("getDemoStatus").catch(() => null);
      if (!result) return;
      setDemo(result.demo);
      if (result.demo.state !== "running") void refresh().catch(() => undefined);
    }, 3000);
    return () => clearTimeout(timer);
  }, [demo]);

  const running = demo?.state === "running";
  return (
    <Section title="Sample data" description="A sample field-service company: 60 customer reports already grouped into problems, and its backlog created as Jira issues in the project you pick.">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {running ? <ProgressBar value={demo.total ? demo.created / demo.total : 0} isIndeterminate={!demo.total} ariaLabel="Loading sample data" /> : null}
      {demo?.state === "done" ? <SectionMessage appearance="success"><Text>{`Sample data loaded: ${demo.created} issues created in ${demo.projectKey}.`}</Text></SectionMessage> : null}
      {demo?.state === "failed" ? <SectionMessage appearance="error"><Text>{demo.error ?? "Loading the sample data failed. Try again."}</Text></SectionMessage> : null}
      <Inline space="space.150" alignBlock="center">
        <Box xcss={pickerBox}><Select placeholder="Project for the sample backlog" options={projects.map((item) => ({ label: `${item.name} (${item.key})`, value: item.key }))} value={project} onChange={(value: Option | null) => setProject(value)} /></Box>
        <Btn isDisabled={!project || running} onClick={async () => {
          setError(null);
          const result = await call<{ demo?: Demo; error?: string }>("loadDemo", { projectKey: project?.value }).catch(() => ({ error: "That didn’t start. Try again." } as { demo?: Demo; error?: string }));
          if (result.error) { setError(result.error); return; }
          if (result.demo) setDemo(result.demo);
          notify("Loading the sample data. This takes about a minute.");
        }}>Load sample data</Btn>
      </Inline>
    </Section>
  );
}

export function SettingsPage() {
  const { user } = useWorkspace();
  return (
    <Stack space="space.300">
      <PageHeader title="Settings" description="Where Happy Morse reads customer feedback. Choose the Jira projects it reads with Sync Jira in Product Backlog." />
      {user.admin ? (
        <Stack space="space.500">
          <FeedbackSources />
          <SampleData />
        </Stack>
      ) : (
        <SectionMessage appearance="information" title="Only Jira administrators can change settings">
          <Text>Ask a Jira administrator on your site to change where Happy Morse reads customer feedback.</Text>
        </SectionMessage>
      )}
    </Stack>
  );
}
