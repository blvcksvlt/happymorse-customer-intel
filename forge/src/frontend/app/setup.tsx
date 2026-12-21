import React, { useState } from "react";
import { Box, Heading, Inline, ProgressTracker, Stack, Text, xcss } from "@forge/react";
import { call } from "../call";
import { BacklogProjectsForm, FeedbackSourcesForm, SampleDataForm } from "./settings";
import { Btn } from "./ui";

// Get started: what an admin sees right after installing, from Jira's Get started button or the first
// time they open Happy Morse. Feedback first (it is what Happy Morse needs to show anything), then the
// Jira projects that hold the work, then done. Everything here can be changed later in Settings.

const narrow = xcss({ maxWidth: "760px" });
const card = xcss({ padding: "space.300", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border" });

type Step = "feedback" | "backlog" | "done";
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
  const labels: Record<Step, string> = { feedback: "What customers tell you", backlog: "What your team is building", done: "Done" };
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
              <Heading size="medium">What customers tell you</Heading>
              <Text>Happy Morse groups customer feedback into problems for you to decide on. Show it where the feedback is.</Text>
            </Stack>
            <FeedbackSourcesForm />
            <Inline space="space.150">
              <Btn appearance="primary" onClick={() => { void finish("backlog"); }}>Continue</Btn>
              <Btn appearance="subtle" onClick={() => { void finish("backlog"); }}>Skip for now</Btn>
            </Inline>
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
              <Heading size="medium">What your team is building</Heading>
              <Text>Pick the Jira projects that hold your work. Happy Morse matches feedback to these issues and ranks them by customer demand.</Text>
            </Stack>
            <BacklogProjectsForm
              submitLabel={(count) => `Continue with ${count === 1 ? "1 project" : `${count} projects`}`}
              onSubmitted={() => { void finish("done"); }}
              secondary={<Btn appearance="subtle" onClick={() => { void finish("done"); }}>Skip for now</Btn>}
            />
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
