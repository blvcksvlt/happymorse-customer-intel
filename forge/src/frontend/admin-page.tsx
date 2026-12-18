import React, { useEffect, useState } from "react";
import ForgeReconciler, { Button, Heading, Inline, ProgressBar, SectionMessage, Select, Spinner, Stack, Text, TextArea } from "@forge/react";
import { call } from "./call";
import { ErrorMessage } from "./components";

// Admin page: which projects to read, a one-click demo, and feedback import.
type Project = { id: string; key: string; name: string };
type Demo = { state: "idle" | "running" | "done" | "failed"; created: number; total: number; projectKey: string | null; error: string | null };
type AdminState = {
  status: { feedback: number; analyzing: number; problems: number; jiraIssues: number; demoLoaded: boolean; lastBacklogSyncAt: string | null };
  settings: { projectKeys: string[] };
  projects: Project[];
  demo: Demo;
  error?: string;
};
type Option = { label: string; value: string };

function App() {
  const [state, setState] = useState<AdminState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [scope, setScope] = useState<Option[]>([]);
  const [demoProject, setDemoProject] = useState<Option | null>(null);
  const [csv, setCsv] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const result = await call<AdminState>("getAdminState");
    if (result.error) setError(result.error);
    else {
      setState(result);
      setScope(result.settings.projectKeys.map((key) => ({ label: key, value: key })));
    }
  };
  useEffect(() => { void load(); }, []);

  useEffect(() => {
    if (state?.demo.state !== "running") return;
    const timer = setTimeout(async () => {
      const result = await call<{ demo: Demo }>("getDemoStatus");
      setState((current) => (current ? { ...current, demo: result.demo } : current));
      if (result.demo.state !== "running") void load();
    }, 3000);
    return () => clearTimeout(timer);
  }, [state?.demo]);

  if (!state) return error ? <ErrorMessage error={error} /> : <Spinner label="Loading Happy Morse" />;
  const options = state.projects.map((project) => ({ label: `${project.name} (${project.key})`, value: project.key }));

  const act = async (name: string, payload: Record<string, unknown>, success: (result: any) => string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await call<any>(name, payload);
    if (result?.error) setError(result.error);
    else setNotice(success(result));
    if (result?.demo) setState((current) => (current ? { ...current, demo: result.demo } : current));
    setBusy(false);
  };

  return (
    <Stack space="space.300">
      <ErrorMessage error={error} />
      {notice && <SectionMessage appearance="success"><Text>{notice}</Text></SectionMessage>}
      <Text>{`${state.status.feedback} customer reports · ${state.status.problems} customer problems · ${state.status.jiraIssues} Jira issues tracked${state.status.analyzing ? ` · ${state.status.analyzing} being analyzed` : ""}${state.status.lastBacklogSyncAt ? ` · backlog synced ${state.status.lastBacklogSyncAt.slice(0, 16).replace("T", " ")} UTC` : ""}`}</Text>

      <Stack space="space.100">
        <Heading size="small">Try it with demo data</Heading>
        <Text>Loads a sample field-service company: 60 customer reports already grouped into customer problems, and its backlog created as Jira issues in the project you pick. No AI runs, so ranked work appears within a minute.</Text>
        {state.demo.state === "running" && <ProgressBar value={state.demo.total ? state.demo.created / state.demo.total : 0} isIndeterminate={!state.demo.total} ariaLabel="Loading the demo" />}
        {state.demo.state === "done" && <SectionMessage appearance="success"><Text>{`Demo loaded: ${state.demo.created} issues created in ${state.demo.projectKey}. Open that project and choose Customer-ranked backlog.`}</Text></SectionMessage>}
        {state.demo.state === "failed" && <ErrorMessage error={state.demo.error} />}
        <Inline space="space.100" alignBlock="center">
          <Select placeholder="Project for the demo backlog" options={options} value={demoProject} onChange={(value: Option | null) => setDemoProject(value)} />
          <Button appearance="primary" isDisabled={busy || !demoProject || state.demo.state === "running"} onClick={() => act("loadDemo", { projectKey: demoProject?.value }, () => "Loading the demo. This takes about a minute.")}>Load demo</Button>
        </Inline>
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Projects to read</Heading>
        <Text>Happy Morse matches customer feedback to issues in these projects. Leave empty to read every project.</Text>
        <Select isMulti placeholder="All projects" options={options} value={scope} onChange={(value: Option[] | null) => setScope(value ?? [])} />
        <Inline space="space.100">
          <Button isDisabled={busy} onClick={() => act("saveSettings", { projectKeys: scope.map((option) => option.value) }, () => "Saved. The backlog is being synced again.")}>Save</Button>
          <Button appearance="subtle" isDisabled={busy} onClick={() => act("syncNow", {}, () => "Backlog sync started.")}>Sync now</Button>
        </Inline>
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Import customer feedback</Heading>
        <Text>Paste CSV with the columns feedbackText, customerName, company, source and date. Optional: customerValue, arr, segment, plan, notes, externalSourceId. Each report is analyzed, grouped into customer problems, and matched to Jira issues.</Text>
        <TextArea minimumRows={6} value={csv} placeholder="feedbackText,customerName,company,source,date" onChange={(event) => setCsv(String((event.target as { value?: unknown }).value ?? ""))} />
        <Button isDisabled={busy || !csv.trim()} onClick={() => act("importFeedback", { csv }, (result) => `${result.imported} reports imported${result.rejected?.length ? `, ${result.rejected.length} rejected` : ""}. Analysis takes a few minutes.`)}>Import</Button>
      </Stack>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
