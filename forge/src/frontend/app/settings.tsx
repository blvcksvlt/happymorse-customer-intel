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
  const services = intake?.serviceProjects ?? [];
  return (
    <Section title="Customer feedback" description="Happy Morse reads customer feedback from Jira. Use one or both of these.">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      <Stack space="space.100">
        <Text weight="semibold">1. Service desk requests</Text>
        <Text color="color.text.subtle">Pick your Jira Service Management projects. Each customer request becomes a feedback report.</Text>
        {intake && services.length === 0
          ? <Text color="color.text.subtle">You have no Jira Service Management projects. Use option 2 instead.</Text>
          : <Box xcss={fieldBox}><Select isMulti placeholder="Choose projects" options={services.map((project) => ({ label: `${project.name} (${project.key})`, value: project.key }))} value={sources} onChange={(value: Option[] | null) => setSources(value ?? [])} /></Box>}
      </Stack>
      <Stack space="space.100">
        <Text weight="semibold">2. Feedback issues in any project</Text>
        <Text color="color.text.subtle">Add the label customer-feedback to any Jira issue. Happy Morse reads it on its own. Nothing to set up here.</Text>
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
          notify("Saved. Importing the last year of customer feedback.");
          void load();
        }}>{busy ? "Saving…" : "Save and import"}</Btn>
        {running ? <Text color="color.text.subtle">{`Importing…${intake?.status.found ? ` ${intake.status.found} found` : ""}`}</Text> : null}
        {intake?.status.state === "done" && intake.status.sent > 0 ? <Text color="color.text.subtle">{`Last import: ${intake.status.sent} reports.`}</Text> : null}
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
    <Section title="Try it with sample data" description="Adds 60 sample customer reports, and creates a sample backlog in the Jira project you pick.">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {running ? <ProgressBar value={demo.total ? demo.created / demo.total : 0} isIndeterminate={!demo.total} ariaLabel="Loading sample data" /> : null}
      {demo?.state === "done" ? <SectionMessage appearance="success"><Text>{demo.created > 0 ? `Sample data is loaded. ${demo.created} issues were created in ${demo.projectKey}.` : "Sample data is loaded."}</Text></SectionMessage> : null}
      {demo?.state === "failed" ? <SectionMessage appearance="error"><Text>{demo.error ?? "Loading the sample data failed. Try again."}</Text></SectionMessage> : null}
      <Inline space="space.150" alignBlock="center">
        <Box xcss={pickerBox}><Select placeholder="Choose a project" options={projects.map((item) => ({ label: `${item.name} (${item.key})`, value: item.key }))} value={project} onChange={(value: Option | null) => setProject(value)} /></Box>
        <Btn isDisabled={!project || running} onClick={async () => {
          setError(null);
          const result = await call<{ demo?: Demo; error?: string }>("loadDemo", { projectKey: project?.value }).catch(() => ({ error: "That didn’t start. Try again." } as { demo?: Demo; error?: string }));
          if (result.error) { setError(result.error); return; }
          if (result.demo) setDemo(result.demo);
          notify("Loading the sample data. This takes about a minute.");
        }}>{running ? "Loading…" : "Load sample data"}</Btn>
      </Inline>
    </Section>
  );
}

export function SettingsPage() {
  const { user } = useWorkspace();
  return (
    <Stack space="space.300">
      <PageHeader title="Settings" description="Tell Happy Morse where your customer feedback is. To choose which Jira projects fill your backlog, use Sync Jira in Product Backlog." />
      {user.admin ? (
        <Stack space="space.500">
          <FeedbackSources />
          <SampleData />
        </Stack>
      ) : (
        <SectionMessage appearance="information" title="Only Jira admins can change settings">
          <Text>Ask a Jira admin on your site.</Text>
        </SectionMessage>
      )}
    </Stack>
  );
}
