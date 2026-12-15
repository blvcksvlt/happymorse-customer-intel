import type { FeedbackView, WorkspaceSnapshot } from "@happymorse/product-intelligence/contracts";
import { csvCommitDecision, demoIds, demoWorkspace, successMetrics } from "./demo-workspace";

/*
 * What the actions in the landing page tour do to the made-up workspace. The real screens call
 * `request` exactly as they would against the API; these give each one a believable result.
 */

type Snapshot = WorkspaceSnapshot;

/** The newest report has not come in yet: Customer Feedback and Customer Problems start without it. */
export function beforeNewestReport(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    feedback: snapshot.feedback.filter((item) => item.id !== demoIds.newestReport),
    opportunities: snapshot.opportunities.map((item) => item.id !== demoIds.csvProblem ? item : {
      ...item,
      feedbackCount: item.feedbackCount - 1,
      impactScore: item.impactScore - 4,
      supportingFeedback: item.supportingFeedback.filter((report) => report.id !== demoIds.newestReport),
    }),
  };
}

const newest = () => demoWorkspace.feedback.find((item) => item.id === demoIds.newestReport)!;

/** The report arrives and Happy Morse starts reading it. */
export function reportArrives(snapshot: Snapshot): Snapshot {
  const reading: FeedbackView = { ...newest(), occurredAt: new Date().toISOString(), analysisStatus: "processing", analysis: null, opportunity: null, matchedContext: [] };
  return { ...snapshot, organizing: { ...snapshot.organizing, active: true }, feedback: [reading, ...snapshot.feedback] };
}

/** Happy Morse has read it and filed it under the CSV problem, which moves up. */
export function reportFiled(snapshot: Snapshot): Snapshot {
  const filed = { ...newest(), occurredAt: new Date().toISOString() };
  const original = demoWorkspace.opportunities.find((item) => item.id === demoIds.csvProblem)!;
  return {
    ...snapshot,
    organizing: { ...snapshot.organizing, active: false, lastOrganizedAt: new Date().toISOString() },
    feedback: snapshot.feedback.map((item) => item.id === demoIds.newestReport ? filed : item),
    opportunities: snapshot.opportunities.map((item) => item.id === demoIds.csvProblem ? original : item),
  };
}

function commitCsv(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    decisionCards: snapshot.decisionCards.filter((card) => card.id !== demoIds.csvCard),
    inbox: snapshot.inbox.filter((item) => item.id !== demoIds.csvProblem),
    opportunities: snapshot.opportunities.map((item) => item.id === demoIds.csvProblem ? { ...item, status: "accepted", inboxState: false } : item),
    decisions: [csvCommitDecision(), ...snapshot.decisions],
  };
}

function revise(snapshot: Snapshot, instruction: string): Snapshot {
  return {
    ...snapshot,
    artifacts: snapshot.artifacts.map((artifact) => {
      const content = artifact.content.replace("## Requirements", `${successMetrics}\n## Requirements`);
      const version = artifact.currentVersion + 1;
      return {
        ...artifact,
        content,
        currentVersion: version,
        updatedAt: new Date().toISOString(),
        versions: [{ id: `${artifact.id.slice(0, -3)}${700 + version}`, version, content, revisionInstruction: instruction, createdByName: "Happy Morse", generationType: "ai_revision", createdAt: new Date().toISOString() }, ...artifact.versions],
      };
    }),
  };
}

function approve(snapshot: Snapshot): Snapshot {
  const at = new Date().toISOString();
  return { ...snapshot, artifacts: snapshot.artifacts.map((artifact) => ({ ...artifact, status: "approved", approvedAt: at })) };
}

function shareToLinear(snapshot: Snapshot, contextItemId: string): Snapshot {
  return {
    ...snapshot,
    productContext: snapshot.productContext.map((item) => item.id !== contextItemId ? item : {
      ...item,
      demand: { ...item.demand, pushedAt: new Date().toISOString(), pushedFeedbackCount: item.feedbackCount, evidenceChangedSincePush: false },
    }),
  };
}

/** Applies one action from the screens. Unknown actions change nothing. */
export function applyAction(snapshot: Snapshot, body: unknown): Snapshot {
  const action = body as { action?: string; cardId?: string; instruction?: string; contextItemId?: string };
  switch (action.action) {
    case "dismiss-decision-card": return action.cardId === demoIds.csvCard ? commitCsv(snapshot) : snapshot;
    case "revise-artifact": return revise(snapshot, action.instruction ?? "");
    case "approve-artifact": return approve(snapshot);
    case "push-linear-evidence": return action.contextItemId ? shareToLinear(snapshot, action.contextItemId) : snapshot;
    default: return snapshot;
  }
}

/** How long each action "takes", so the screen's own busy state (Revising…, Sharing…) shows. */
export function actionDelay(body: unknown) {
  const action = (body as { action?: string }).action;
  return action === "revise-artifact" ? 1_600 : action === "push-linear-evidence" ? 900 : 500;
}
