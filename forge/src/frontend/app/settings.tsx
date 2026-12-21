import React, { useContext, useEffect, useState } from "react";
import { Box, Inline, ProgressBar, SectionMessage, Select, Stack, Text, xcss } from "@forge/react";
import { router } from "@forge/bridge";
import { call } from "../call";
import { WorkspaceContext, useWorkspace } from "./workspace";
import { Btn, PageHeader, Section, notify } from "./ui";

// Settings, and the pieces the Get started setup shares with it: where customer feedback comes from,
// and sample data. Which Jira projects hold the backlog is chosen with Sync Jira in Product Backlog.
// These forms also run on the Get started page, outside the app, so the workspace is optional here.

const fieldBox = xcss({ width: "480px", maxWidth: "100%" });
const pickerBox = xcss({ width: "320px" });
const stepsBox = xcss({ paddingInlineStart: "space.200" });

type Project = { id: string; key: string; name: string; projectTypeKey?: string };
type Option = { label: string; value: string };
type Intake = {
  settings: { serviceProjects: string[]; feedbackProjects: string[] };
  status: { state: "idle" | "running" | "done" | "failed"; sent: number; found: number; error: string | null; updatedAt: string };
  serviceProjects: Project[];
  otherProjects: Project[];
  siteUrl: string;
  error?: string;
};
type Demo = { state: "idle" | "running" | "done" | "failed"; created: number; total: number; projectKey: string | null; error: string | null };

const optionsFor = (projects: Project[]) => projects.map((project) => ({ label: `${project.name} (${project.key})`, value: project.key }));
const picked = (keys: string[], projects: Project[]) => keys.map((key) => ({ label: projects.find((project) => project.key === key)?.name ?? key, value: key }));

/** Refreshes the app's data when the form runs inside the app; does nothing on the Get started page. */
function useOptionalRefresh() {
  const workspace = useContext(WorkspaceContext);
  return () => { void workspace?.refresh().catch(() => undefined); };
}

function Choice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Stack space="space.100">
      <Text weight="semibold">{title}</Text>
      {children}
    </Stack>
  );
}

/**
 * Where customer feedback comes from: a feedback project, the label, a spreadsheet, and a help desk when
 * the site has one. Saving starts importing the last year of feedback.
 */
export function FeedbackSourcesForm({ submitLabel = "Save and import", onSaved, secondary }: { submitLabel?: string; onSaved?: () => void; secondary?: React.ReactNode }) {
  const refresh = useOptionalRefresh();
  const workspace = useContext(WorkspaceContext);
  const [intake, setIntake] = useState<Intake | null>(null);
  const [feedbackProjects, setFeedbackProjects] = useState<Option[]>([]);
  const [serviceProjects, setServiceProjects] = useState<Option[]>([]);
  const [showFormSteps, setShowFormSteps] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const result = await call<Intake>("getIntake").catch(() => ({ error: "Feedback sources could not be loaded. Try again." } as Intake));
    if (result.error) { setError(result.error); return; }
    setIntake(result);
    setFeedbackProjects(picked(result.settings.feedbackProjects ?? [], result.otherProjects));
    setServiceProjects(picked(result.settings.serviceProjects, result.serviceProjects));
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (intake?.status.state !== "running") return;
    const timer = setTimeout(() => { void load(); refresh(); }, 4000);
    return () => clearTimeout(timer);
  }, [intake?.status]);

  const running = intake?.status.state === "running";
  const open = (path: string) => { if (intake?.siteUrl) void router.open(`${intake.siteUrl}${path}`); };
  return (
    <Stack space="space.300">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {!intake && !error ? <ProgressBar isIndeterminate ariaLabel="Loading your Jira projects" /> : null}

      <Choice title="A Jira project for feedback">
        <Text color="color.text.subtle">Every issue in the projects you pick counts as customer feedback.</Text>
        <Box xcss={fieldBox}><Select isMulti inputId="feedback-projects" placeholder="Choose projects" options={optionsFor(intake?.otherProjects ?? [])} value={feedbackProjects} onChange={(value: Option[] | null) => setFeedbackProjects(value ?? [])} /></Box>
        {showFormSteps ? (
          <Box xcss={stepsBox}>
            <Stack space="space.100">
              <Text>1. Create a Jira project, for example “Customer Feedback”.</Text>
              <Text>2. In that project, open Forms and create a form with a title and a description.</Text>
              <Text>3. Share the form with support, sales or customers. Each answer becomes an issue in the project.</Text>
              <Text>4. Come back here and pick the project above.</Text>
              <Inline><Btn iconBefore="shortcut" onClick={() => open("/jira/projects")}>Open Jira projects</Btn></Inline>
            </Stack>
          </Box>
        ) : (
          <Inline><Btn appearance="subtle" spacing="compact" onClick={() => setShowFormSteps(true)}>No feedback project yet? Set one up with a Jira form</Btn></Inline>
        )}
      </Choice>

      <Choice title="A label on any issue">
        <Text color="color.text.subtle">Add the label customer-feedback to any Jira issue that holds what a customer said. Nothing to set up.</Text>
      </Choice>

      <Choice title="A spreadsheet">
        <Text color="color.text.subtle">Import a CSV of customer feedback from the Customer Feedback page.</Text>
        {workspace ? <Inline><Btn appearance="subtle" spacing="compact" iconBefore="upload" onClick={() => workspace.navigate("feedback")}>Go to Customer Feedback</Btn></Inline> : null}
      </Choice>

      {intake && intake.serviceProjects.length > 0 ? (
        <Choice title="Your help desk">
          <Text color="color.text.subtle">Every request in the Jira Service Management projects you pick counts as feedback.</Text>
          <Box xcss={fieldBox}><Select isMulti inputId="service-projects" placeholder="Choose projects" options={optionsFor(intake.serviceProjects)} value={serviceProjects} onChange={(value: Option[] | null) => setServiceProjects(value ?? [])} /></Box>
        </Choice>
      ) : null}

      {running ? <ProgressBar isIndeterminate ariaLabel="Importing customer feedback" /> : null}
      {intake?.status.state === "failed" ? <SectionMessage appearance="error"><Text>{intake.status.error ?? "The import failed. Try again."}</Text></SectionMessage> : null}
      <Inline space="space.150" alignBlock="center">
        <Btn appearance="primary" isDisabled={busy || !intake || running} onClick={async () => {
          setBusy(true);
          setError(null);
          const result = await call<{ error?: string }>("saveIntake", {
            serviceProjects: serviceProjects.map((option) => option.value),
            feedbackProjects: feedbackProjects.map((option) => option.value),
          }).catch(() => ({ error: "That didn’t save. Try again." }));
          setBusy(false);
          if (result.error) { setError(result.error); return; }
          notify("Saved. Importing the last year of customer feedback.");
          void load();
          onSaved?.();
        }}>{busy ? "Saving…" : submitLabel}</Btn>
        {secondary}
        {running ? <Text color="color.text.subtle">{`Importing…${intake?.status.found ? ` ${intake.status.found} found` : ""}`}</Text> : null}
        {intake?.status.state === "done" && intake.status.sent > 0 ? <Text color="color.text.subtle">{`Last import: ${intake.status.sent} reports.`}</Text> : null}
      </Inline>
    </Stack>
  );
}

/** Loads the sample company: 60 reports grouped into problems, and its backlog as issues in a project. */
export function SampleDataForm({ onStarted }: { onStarted?: (projectKey: string) => void }) {
  const refresh = useOptionalRefresh();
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
      if (result.demo.state !== "running") refresh();
    }, 3000);
    return () => clearTimeout(timer);
  }, [demo]);

  const running = demo?.state === "running";
  return (
    <Stack space="space.150">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {running ? <ProgressBar value={demo.total ? demo.created / demo.total : 0} isIndeterminate={!demo.total} ariaLabel="Loading sample data" /> : null}
      {demo?.state === "done" ? <SectionMessage appearance="success"><Text>{demo.created > 0 ? `Sample data is loaded. ${demo.created} issues were created in ${demo.projectKey}.` : "Sample data is loaded."}</Text></SectionMessage> : null}
      {demo?.state === "failed" ? <SectionMessage appearance="error"><Text>{demo.error ?? "Loading the sample data failed. Try again."}</Text></SectionMessage> : null}
      <Inline space="space.150" alignBlock="center">
        <Box xcss={pickerBox}><Select inputId="sample-project" placeholder="Choose a project" options={optionsFor(projects)} value={project} onChange={(value: Option | null) => setProject(value)} /></Box>
        <Btn isDisabled={!project || running} onClick={async () => {
          setError(null);
          const result = await call<{ demo?: Demo; error?: string }>("loadDemo", { projectKey: project?.value }).catch(() => ({ error: "That didn’t start. Try again." } as { demo?: Demo; error?: string }));
          if (result.error) { setError(result.error); return; }
          if (result.demo) setDemo(result.demo);
          notify("Loading the sample data. This takes about a minute.");
          if (project) onStarted?.(project.value);
        }}>{running ? "Loading…" : "Load sample data"}</Btn>
      </Inline>
    </Stack>
  );
}

export function SettingsPage() {
  const { user } = useWorkspace();
  return (
    <Stack space="space.300">
      <PageHeader title="Settings" description="Change where Happy Morse finds customer feedback. To change which Jira projects fill your backlog, use Sync Jira in Product Backlog." />
      {user.admin ? (
        <Stack space="space.500">
          <Section title="Where customer feedback comes from" description="Use any of these. You can change them anytime.">
            <FeedbackSourcesForm />
          </Section>
          <Section title="Try it with sample data" description="Adds 60 sample customer reports, and creates a sample backlog in the Jira project you pick.">
            <SampleDataForm />
          </Section>
        </Stack>
      ) : (
        <SectionMessage appearance="information" title="Only Jira admins can change settings">
          <Text>Ask a Jira admin on your site.</Text>
        </SectionMessage>
      )}
    </Stack>
  );
}
