import { kvs } from "@forge/kvs";
import { api } from "./backend";
import { adf, createIssue, siteUrl } from "./jira";
import { getSettings, saveSettings } from "./sync";

// One-click demo for judges and trials: copies the processed demo workspace (synthetic customer
// feedback already grouped into customer problems and matched to a backlog) into this site's
// workspace, creates the demo backlog as Jira issues in a project the admin picks, and points each
// backlog item at its new issue. No AI runs, so ranked work shows up at once.

export type DemoStatus = { state: "idle" | "running" | "done" | "failed"; created: number; total: number; projectKey: string | null; error: string | null; updatedAt: string };

const key = "demo-status";

export async function demoStatus(): Promise<DemoStatus> {
  return (await kvs.get<DemoStatus>(key)) ?? { state: "idle", created: 0, total: 0, projectKey: null, error: null, updatedAt: new Date().toISOString() };
}

export async function resetDemoStatus() {
  await kvs.delete(key);
}

async function setStatus(status: Omit<DemoStatus, "updatedAt">) {
  await kvs.set(key, { ...status, updatedAt: new Date().toISOString() });
}

function issueTypesFor(type: string) {
  return type === "known_bug" ? ["Bug", "Task"] : ["Story", "Task"];
}

export async function loadDemo(projectKey: string) {
  await setStatus({ state: "running", created: 0, total: 0, projectKey, error: null });
  try {
    const { backlog } = await api.demoLoad();
    const base = await siteUrl();
    let created = 0;
    for (const item of backlog) {
      const issue = await createIssue("app", {
        projectKey,
        summary: item.title,
        description: adf.doc(adf.paragraph(item.description || item.title), adf.paragraph(`Demo backlog item (${item.status}) loaded by Happy Morse.`)),
        issueTypes: issueTypesFor(item.type),
        labels: ["happy-morse-demo"],
      });
      await api.demoAttach(base, [{ itemId: item.id, issue }]);
      created += 1;
      await setStatus({ state: "running", created, total: backlog.length, projectKey, error: null });
    }
    const settings = await getSettings();
    if (settings.projectKeys.length > 0 && !settings.projectKeys.includes(projectKey)) await saveSettings({ projectKeys: [...settings.projectKeys, projectKey] });
    await setStatus({ state: "done", created, total: backlog.length, projectKey, error: null });
  } catch (error) {
    const current = await demoStatus();
    await setStatus({ ...current, state: "failed", error: error instanceof Error ? error.message.slice(0, 300) : "The demo could not be loaded." });
  }
}
