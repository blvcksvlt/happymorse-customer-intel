import React, { useEffect, useState } from "react";
import { Box, Checkbox, Heading, Inline, ProgressBar, ProgressTracker, SectionMessage, Stack, Text, xcss } from "@forge/react";
import { call } from "../call";
import { plural } from "./format";
import { FeedbackSourcesForm, SampleDataForm } from "./settings";
import { Btn, notify } from "./ui";

// Get started: what an admin sees right after installing, from Jira's Get started button or the first
// time they open Happy Morse. Feedback first (it is what Happy Morse needs to show anything), then the
// Jira projects that hold the work, then done. Everything here can be changed later in Settings.

const narrow = xcss({ maxWidth: "760px" });
const card = xcss({ padding: "space.300", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border" });

type Step = "feedback" | "backlog" | "done";
type SyncState = { settings: { projectKeys: string[] }; projects: Array<{ key: string; name: string }>; error?: string };

function BacklogStep({ onNext }: { onNext: () => void }) {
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
  const toggle = (key: string, on: boolean) => setSelected((current) => on ? [...new Set([...current, key])] : current.filter((item) => item !== key));
  return (
    <Stack space="space.200">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {!state && !error ? <ProgressBar isIndeterminate ariaLabel="Loading your Jira projects" /> : null}
      {state && projects.length === 0 ? <Text color="color.text.subtle">No Jira projects found on this site. You can skip this step.</Text> : null}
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
          onNext();
        }}>{busy ? "Starting…" : selected.length === 0 ? "Choose a project" : `Continue with ${plural(allChecked ? projects.length : selected.length, "project")}`}</Btn>
        <Btn appearance="subtle" onClick={onNext}>Skip for now</Btn>
      </Inline>
    </Stack>
  );
}

/** The Get started setup. `onDone` opens the app; on the Get started page it is a link to Happy Morse. */
export function SetupPage({ onDone, doneLabel = "Open Happy Morse" }: { onDone: () => void; doneLabel?: string }) {
  const [step, setStep] = useState<Step>("feedback");
  const [sample, setSample] = useState(false);
  const order: Step[] = ["feedback", "backlog", "done"];
  const at = order.indexOf(step);
  const finish = async (next: Step) => {
    setStep(next);
    if (next === "done") await call("finishSetup").catch(() => undefined);
  };
  const labels: Record<Step, string> = { feedback: "Customer feedback", backlog: "Your Jira work", done: "Done" };
  return (
    <Box xcss={narrow}>
      <Stack space="space.400">
        <Stack space="space.100">
          <Heading size="large">Set up Happy Morse</Heading>
          <Text color="color.text.subtle">Two quick steps. You can change everything later in Settings.</Text>
        </Stack>
        <ProgressTracker label="Setup steps" items={order.map((item, index) => ({
          id: item, label: labels[item], percentageComplete: index < at ? 100 : 0,
          status: index < at ? "visited" : index === at ? "current" : "unvisited",
        }))} />

        {step === "feedback" ? (
          <Stack space="space.300">
            <Stack space="space.100">
              <Heading size="medium">Where does customer feedback come from?</Heading>
              <Text>Happy Morse groups what customers tell you into problems you can decide on. Choose every place feedback reaches your team.</Text>
            </Stack>
            <FeedbackSourcesForm submitLabel="Continue" onSaved={() => { void finish("backlog"); }} secondary={<Btn appearance="subtle" onClick={() => { void finish("backlog"); }}>Skip for now</Btn>} />
            <Box xcss={card}>
              <Stack space="space.150">
                <Text weight="semibold">Just trying it out?</Text>
                <Text color="color.text.subtle">Load a sample company instead: 60 customer reports, and a sample backlog created in the project you pick.</Text>
                <SampleDataForm onStarted={() => { setSample(true); void finish("done"); }} />
              </Stack>
            </Box>
          </Stack>
        ) : null}

        {step === "backlog" ? (
          <Stack space="space.300">
            <Stack space="space.100">
              <Heading size="medium">Which Jira projects hold your work?</Heading>
              <Text>Happy Morse matches customer feedback to these issues and ranks them by customer demand.</Text>
            </Stack>
            <BacklogStep onNext={() => { void finish("done"); }} />
          </Stack>
        ) : null}

        {step === "done" ? (
          <Stack space="space.200">
            <Heading size="medium">You’re set up</Heading>
            <Text>{sample
              ? "The sample data is loading. It takes about a minute."
              : "Happy Morse is reading your feedback. Problems appear in the Decision Inbox as reports are grouped, usually within a few minutes."}</Text>
            <Inline><Btn appearance="primary" onClick={onDone}>{doneLabel}</Btn></Inline>
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
}
