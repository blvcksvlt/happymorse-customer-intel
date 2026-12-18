import Resolver from "@forge/resolver";
import { api } from "./backend";
import { loadDemo } from "./demo";
import { siteUrl } from "./jira";
import { jobs } from "./resolvers";
import { fullSync, handleIssueEvent, incrementalSync } from "./sync";

export { handler as resolver } from "./resolvers";
export {
  challengeIssueAction,
  challengeProblemAction,
  createIssueForProblemAction,
  issueEvidenceAction,
  rankBacklogAction,
  unplannedProblemsAction,
} from "./actions";

/** App installed or upgraded: register the site with Happy Morse and import the backlog. */
export async function installed() {
  await api.install(await siteUrl());
  await jobs.push({ body: { kind: "full-sync" } });
}

/** Hourly: send Jira issues that changed since the last pass. */
export async function scheduledSync() {
  await incrementalSync();
}

/** A Jira issue was created, updated or deleted. */
export async function issueEvent(event: { eventType?: string; issue?: { id?: string; key?: string } }) {
  await handleIssueEvent(event);
}

/** Long jobs that would not fit in a UI call: a full backlog sync, and loading the demo. */
const consumer = new Resolver();
consumer.define("run", async ({ payload }) => {
  const body = (payload ?? {}) as { kind?: string; projectKey?: string };
  if (body.kind === "demo" && body.projectKey) await loadDemo(body.projectKey);
  else if (body.kind === "full-sync") await fullSync();
});
export const jobConsumer = consumer.getDefinitions();
