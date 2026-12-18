import { kvs } from "@forge/kvs";
import { workspace, type ActingUser } from "./backend";
import type { WorkflowAction } from "./shared/contracts";

// Work that can run longer than a Jira page may wait (about 25 seconds): AI documents, the
// challenge's counter-case and delivery plans. The page starts a job, the queue runs it (up to 15
// minutes), and the page polls for the result.

export type RemoteTask =
  | { type: "action"; action: WorkflowAction; user: ActingUser }
  | { type: "challenge"; opportunityId: string; user: ActingUser }
  | { type: "delivery-plan"; entityType: "opportunity" | "artifact"; entityId: string; user: ActingUser };

export type JobState = { state: "running" | "done" | "failed"; result: unknown; error: string | null; updatedAt: string };

/** Workflow actions that call an AI model or touch many records, so they run as jobs. */
export const slowActions = new Set<WorkflowAction["action"]>([
  "generate-artifact", "revise-artifact", "recommend-opportunity", "retry-failed-processing", "add-conversation", "import-feedback",
  // Creating a problem from reports writes its title and summary with AI.
  "move-feedback", "split-opportunity",
]);

export function newJobId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function setJob(jobId: string, state: Omit<JobState, "updatedAt">) {
  await kvs.set(`job:${jobId}`, { ...state, updatedAt: new Date().toISOString() });
}

export async function getJob(jobId: string): Promise<JobState | null> {
  if (!/^[a-z0-9-]{6,40}$/.test(jobId)) return null;
  return (await kvs.get<JobState>(`job:${jobId}`)) ?? null;
}

export async function runRemoteTask(jobId: string, task: RemoteTask) {
  try {
    const result = task.type === "action" ? await workspace.action(task.action, task.user)
      : task.type === "challenge" ? await workspace.runChallenge(task.opportunityId, task.user)
        : await workspace.deliveryPlan(task.entityType, task.entityId, task.user);
    await setJob(jobId, { state: "done", result, error: null });
  } catch (error) {
    await setJob(jobId, { state: "failed", result: null, error: error instanceof Error ? error.message.slice(0, 500) : "That didn’t work. Try again." });
  }
}
