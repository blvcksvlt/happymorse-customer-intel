import React, { useContext, useEffect, useState } from "react";
import { Box, Checkbox, Heading, Inline, Label, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ProgressBar, SectionMessage, Select, Spinner, Stack, Text, Textfield, xcss } from "@forge/react";
import { router } from "@forge/bridge";
import { call } from "../call";
import { WorkspaceContext, useWorkspace } from "./workspace";
import { DetailTabs } from "./detail-tabs";
import { formatDate, plural } from "./format";
import { Btn, PageHeader, Segmented, notify, openUrl, panel, sampleCsvUrl } from "./ui";

// Settings, and the pieces the Get started setup shares with it: where customer feedback comes from, which
// Jira projects hold the work, and sample data. These forms also run on the Get started page, outside the
// app, so the workspace is optional here.

const fieldBox = xcss({ width: "480px", maxWidth: "100%" });
const pickerBox = xcss({ width: "320px" });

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

type Source = "project" | "label" | "helpdesk" | "spreadsheet";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box xcss={panel}>
      <Stack space="space.200">
        <Heading size="small">{title}</Heading>
        {children}
      </Stack>
    </Box>
  );
}

function Steps({ items }: { items: string[] }) {
  return <Stack space="space.050">{items.map((item, index) => <Text key={item}>{`${index + 1}. ${item}`}</Text>)}</Stack>;
}

/**
 * Where customer feedback comes from, as one question: where is it today? Each answer has its own card
 * with what to do. Saving starts importing the last year of feedback.
 */
export function FeedbackSourcesForm({ onSaved }: { onSaved?: () => void }) {
  const refresh = useOptionalRefresh();
  const workspace = useContext(WorkspaceContext);
  const [intake, setIntake] = useState<Intake | null>(null);
  const [source, setSource] = useState<Source>("project");
  const [feedbackProjects, setFeedbackProjects] = useState<Option[]>([]);
  const [serviceProjects, setServiceProjects] = useState<Option[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const result = await call<Intake>("getIntake").catch(() => ({ error: "Your Jira projects could not be loaded. Try again." } as Intake));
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
  const hasHelpDesk = (intake?.serviceProjects.length ?? 0) > 0;
  const openJira = (path: string) => { if (intake?.siteUrl) void router.open(`${intake.siteUrl}${path}`); };
  const save = async () => {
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
  };
  const saveButton = (label: string, disabled = false) => (
    <Inline><Btn appearance="primary" isDisabled={busy || !intake || running || disabled} onClick={() => { void save(); }}>{busy ? "Saving…" : label}</Btn></Inline>
  );
  const options = [
    { label: "In its own Jira project", value: "project" },
    { label: "Mixed in with work", value: "label" },
    { label: "In a help desk", value: "helpdesk" },
    { label: "In a spreadsheet", value: "spreadsheet" },
  ];

  return (
    <Stack space="space.250">
      <Stack space="space.100">
        <Text weight="semibold">Where is your customer feedback today?</Text>
        <Segmented options={options} value={source} onChange={(value) => setSource(value as Source)} />
      </Stack>
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {!intake && !error ? <ProgressBar isIndeterminate ariaLabel="Loading your Jira projects" /> : null}

      {source === "project" ? (
        <Card title="Feedback in its own Jira project">
          <Text>Every issue in the project you pick is read as customer feedback.</Text>
          <Box xcss={fieldBox}><Select isMulti inputId="feedback-projects" placeholder="Choose the feedback project" options={optionsFor(intake?.otherProjects ?? [])} value={feedbackProjects} onChange={(value: Option[] | null) => setFeedbackProjects(value ?? [])} /></Box>
          {saveButton("Save and import", feedbackProjects.length === 0)}
          <Text size="small" color="color.text.subtle">No feedback project yet? Create one in Jira, then add a Jira form to it so anyone can send feedback. Each answer becomes an issue there.</Text>
          <Inline><Btn appearance="subtle" spacing="compact" iconBefore="shortcut" onClick={() => openJira("/jira/projects")}>Open Jira projects</Btn></Inline>
        </Card>
      ) : null}

      {source === "label" ? (
        <Card title="Feedback mixed in with work">
          <Text>Add the label customer-feedback to the issues that are feedback. Happy Morse reads them on its own. You don’t need to create the label first.</Text>
          <Text weight="semibold">To label many issues at once</Text>
          <Steps items={["In Jira, search for the feedback issues.", "Select them all, then choose Bulk change.", "Choose Edit issues, then add the label customer-feedback."]} />
          {saveButton("Import labelled issues now")}
        </Card>
      ) : null}

      {source === "helpdesk" && (hasHelpDesk || !intake) ? (
        <Card title="Feedback in your help desk">
          <Text>Every request customers send through Jira Service Management is read as feedback. The customer’s organization is used as the company.</Text>
          <Box xcss={fieldBox}><Select isMulti inputId="service-projects" placeholder="Choose help desk projects" options={optionsFor(intake?.serviceProjects ?? [])} value={serviceProjects} onChange={(value: Option[] | null) => setServiceProjects(value ?? [])} /></Box>
          {saveButton("Save and import", serviceProjects.length === 0)}
        </Card>
      ) : null}

      {source === "helpdesk" && intake && !hasHelpDesk ? (
        <Card title="Set up a help desk">
          <Text>This site has no Jira Service Management project yet. Create one, and the requests customers send to it become feedback here.</Text>
          <Steps items={[
            "If Jira Service Management isn’t on this site, a site admin adds it in Atlassian Administration under Apps. It’s free for up to 3 agents.",
            "In Jira, open Projects, choose Create project, then pick a Service management template.",
            "Come back here and choose Check again. Your new project appears in a list to pick from.",
          ]} />
          <Inline space="space.100">
            <Btn iconBefore="shortcut" onClick={() => openJira("/jira/projects")}>Open Jira projects</Btn>
            <Btn appearance="subtle" iconBefore="refresh" onClick={() => { void load(); }}>Check again</Btn>
          </Inline>
        </Card>
      ) : null}

      {source === "spreadsheet" ? (
        <Card title="Feedback in a spreadsheet or another tool">
          <Text>Save it as a CSV with one piece of feedback per row. It needs three columns: Feedback, Customer name and Company. Date, ARR, Segment and the rest are optional.</Text>
          <Inline><Btn iconBefore="download" onClick={() => openUrl(sampleCsvUrl)}>Download a sample CSV</Btn></Inline>
          {workspace
            ? <Inline><Btn appearance="primary" iconBefore="upload" onClick={() => workspace.navigate("feedback")}>Go to Customer Feedback to import</Btn></Inline>
            : <Text color="color.text.subtle">After setup, open Customer Feedback and choose Import CSV.</Text>}
        </Card>
      ) : null}

      {running ? <Inline space="space.100" alignBlock="center"><Spinner size="small" label="Importing" /><Text color="color.text.subtle">{`Importing feedback…${intake?.status.found ? ` ${intake.status.found} found` : ""}`}</Text></Inline> : null}
      {intake?.status.state === "done" && intake.status.sent > 0 ? <Text size="small" color="color.text.subtle">{`Last import: ${intake.status.sent} reports.`}</Text> : null}
      {intake?.status.state === "failed" ? <SectionMessage appearance="error"><Text>{intake.status.error ?? "The import failed. Try again."}</Text></SectionMessage> : null}
    </Stack>
  );
}

type SyncState = { settings: { projectKeys: string[] }; projects: Array<{ key: string; name: string }>; lastSyncAt?: string | null; error?: string };

/** The Jira projects that hold the team's work. Starts a backlog sync. */
export function BacklogProjectsForm({ submitLabel, onSubmitted, secondary }: { submitLabel?: (count: number) => string; onSubmitted?: () => void; secondary?: React.ReactNode }) {
  const [state, setState] = useState<SyncState | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    call<SyncState>("getBacklogSync").then((result) => {
      if (result.error) { setError(result.error); return; }
      setState(result);
      setSelected(result.settings.projectKeys);
    }).catch(() => setError("Your Jira projects could not be loaded. Try again."));
  }, []);
  const projects = state?.projects ?? [];
  const allChecked = projects.length > 0 && projects.every((project) => selected.includes(project.key));
  const count = allChecked ? projects.length : selected.length;
  const toggle = (key: string, on: boolean) => setSelected((current) => on ? [...new Set([...current, key])] : current.filter((item) => item !== key));
  return (
    <Stack space="space.200">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {!state && !error ? <ProgressBar isIndeterminate ariaLabel="Loading your Jira projects" /> : null}
      {state && projects.length === 0 ? <Text color="color.text.subtle">No Jira projects found on this site.</Text> : null}
      {projects.length > 1 ? <Checkbox label="All projects" isChecked={allChecked} onChange={(event) => setSelected(event.target.checked ? projects.map((project) => project.key) : [])} /> : null}
      <Stack space="space.050">
        {projects.map((project) => <Checkbox key={project.key} label={`${project.name} (${project.key})`} isChecked={selected.includes(project.key)} onChange={(event) => toggle(project.key, Boolean(event.target.checked))} />)}
      </Stack>
      <Inline space="space.150" alignBlock="center">
        <Btn appearance="primary" isDisabled={busy || !state || selected.length === 0} onClick={async () => {
          setBusy(true);
          const result = await call<{ error?: string }>("syncBacklog", { projectKeys: allChecked ? [] : selected }).catch(() => ({ error: "The sync could not start. Try again." }));
          setBusy(false);
          if (result.error) { setError(result.error); return; }
          notify("Reading your Jira work. It appears in Product Backlog in a few minutes.");
          onSubmitted?.();
        }}>{busy ? "Starting…" : selected.length === 0 ? "Choose a project" : (submitLabel ?? ((n: number) => `Sync ${plural(n, "project")}`))(count)}</Btn>
        {secondary}
        {state?.lastSyncAt ? <Text size="small" color="color.text.subtle">{`Last synced ${formatDate(state.lastSyncAt)}.`}</Text> : null}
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

const confirmWord = "CLEAR";

/** Removes everything Happy Morse stored for this site, after the admin types CLEAR. Jira issues stay. */
export function ClearDataForm() {
  const workspace = useContext(WorkspaceContext);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => { if (busy) return; setOpen(false); setTyped(""); setError(null); };
  const clear = async () => {
    setBusy(true);
    setError(null);
    const result = await call<{ cleared?: boolean; error?: string }>("clearWorkspace").catch(() => ({ error: "That didn’t work. Try again." }));
    setBusy(false);
    if (result.error) { setError(result.error); return; }
    setOpen(false);
    setTyped("");
    notify("All Happy Morse data was cleared.");
    if (workspace) {
      await workspace.refresh().catch(() => undefined);
      workspace.navigate("home");
    }
  };
  return (
    <Stack space="space.200">
      <Text>Start again with an empty Happy Morse. This removes all customer feedback, problems, decisions, documents and the Jira work Happy Morse has read, for everyone on this site.</Text>
      <Text>Your Jira issues and projects are not changed. Afterwards, Get started opens so you can choose your sources again.</Text>
      <Inline><Btn appearance="danger" iconBefore="trash" onClick={() => setOpen(true)}>Clear all data</Btn></Inline>
      {open ? (
        <Modal onClose={close}>
          <ModalHeader><ModalTitle appearance="danger">Clear all Happy Morse data?</ModalTitle></ModalHeader>
          <ModalBody>
            <Stack space="space.150">
              <Text>Everything Happy Morse stored for this site is deleted and can’t be brought back. Jira issues are not changed.</Text>
              <Stack space="space.050">
                <Label labelFor="clear-confirm">{`Type ${confirmWord} to confirm`}</Label>
                <Textfield id="clear-confirm" value={typed} onChange={(event) => setTyped(event.target.value)} />
              </Stack>
              {error ? <Text color="color.text.danger">{error}</Text> : null}
            </Stack>
          </ModalBody>
          <ModalFooter>
            <Btn appearance="subtle" isDisabled={busy} onClick={close}>Cancel</Btn>
            <Btn appearance="danger" isDisabled={busy || typed.trim().toUpperCase() !== confirmWord} onClick={() => { void clear(); }}>{busy ? "Clearing…" : "Clear all data"}</Btn>
          </ModalFooter>
        </Modal>
      ) : null}
    </Stack>
  );
}

export function SettingsPage() {
  const { user } = useWorkspace();
  return (
    <Stack space="space.300">
      <PageHeader title="Settings" description="Tell Happy Morse where your customer feedback is and which Jira projects hold your work." />
      {user.admin ? (
        <DetailTabs id="settings" tabs={[
          {
            name: "Customer feedback", count: null,
            content: (
              <Stack space="space.200">
                <Text color="color.text.subtle">What customers tell you. Happy Morse groups it into problems for you to decide on.</Text>
                <FeedbackSourcesForm />
              </Stack>
            ),
          },
          {
            name: "Your Jira work", count: null,
            content: (
              <Stack space="space.200">
                <Text color="color.text.subtle">What your team is building. Happy Morse matches feedback to these issues and ranks them by customer demand.</Text>
                <BacklogProjectsForm />
              </Stack>
            ),
          },
          {
            name: "Sample data", count: null,
            content: (
              <Stack space="space.200">
                <Text color="color.text.subtle">Try Happy Morse with a sample company: 60 customer reports, and a sample backlog created in the project you pick.</Text>
                <SampleDataForm />
              </Stack>
            ),
          },
          { name: "Clear data", count: null, content: <ClearDataForm /> },
        ]} />
      ) : (
        <SectionMessage appearance="information" title="Only Jira admins can change settings">
          <Text>Ask a Jira admin on your site.</Text>
        </SectionMessage>
      )}
    </Stack>
  );
}
