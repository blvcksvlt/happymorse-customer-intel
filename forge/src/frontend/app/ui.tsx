import React from "react";
import { Box, Button, Heading, Inline, Lozenge, ProgressBar, SectionMessage, Stack, Text, xcss } from "@forge/react";
import { showFlag, router } from "@forge/bridge";
import type { WorkflowAction, WorkspaceSnapshot } from "../../shared/contracts";
import type { Request } from "./workspace";
import { formatDate } from "./format";

// Pieces every Happy Morse page in Jira uses. Atlassian components only.

export const panel = xcss({ padding: "space.200", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border", backgroundColor: "elevation.surface" });
export const subtlePanel = xcss({ padding: "space.150", borderRadius: "border.radius", backgroundColor: "color.background.neutral.subtle" });
export const quoteBox = xcss({ padding: "space.150", borderRadius: "border.radius", backgroundColor: "color.background.accent.gray.subtlest" });
export const searchBox = xcss({ width: "320px" });
export const filterBox = xcss({ width: "240px" });

let flagId = 0;

/** A short confirmation in Jira's corner, with Undo when the action can be reversed in one step. */
export function notify(message: string, options: { tone?: "success" | "info" | "error" | "warning"; undo?: { body: WorkflowAction; done: string }; request?: Request; onRefresh?: () => Promise<void> } = {}) {
  const id = `hm-${Date.now()}-${++flagId}`;
  const flag = showFlag({
    id,
    title: message,
    type: options.tone ?? "success",
    isAutoDismiss: !options.undo,
    ...(options.undo && options.request ? {
      actions: [{
        text: "Undo",
        onClick: () => {
          void flag.close();
          options.request!(options.undo!.body)
            .then(async () => { await options.onRefresh?.(); notify(options.undo!.done); })
            .catch((error: unknown) => notify(error instanceof Error ? error.message : "That couldn’t be undone. Try again.", { tone: "error" }));
        },
      }],
    } : {}),
  });
}

export function openUrl(url: string) {
  void router.open(url);
}

export function PageHeader({ kicker, title, description, children }: { kicker: string; title: string; description?: string; children?: React.ReactNode }) {
  return (
    <Stack space="space.100">
      <Text size="small" weight="medium" color="color.text.subtle">{kicker}</Text>
      <Inline spread="space-between" alignBlock="center">
        <Heading size="large">{title}</Heading>
        {children}
      </Inline>
      {description ? <Text color="color.text.subtle">{description}</Text> : null}
    </Stack>
  );
}

/** "Organizing" and processing notices, the same ones the web app shows above every section. */
export function WorkspaceStatusNotice({ snapshot, request, onRefresh }: { snapshot: WorkspaceSnapshot; request: Request; onRefresh: () => Promise<void> }) {
  const notices: React.ReactNode[] = [];
  if (snapshot.organizing.active) {
    notices.push(
      <SectionMessage key="organizing" appearance="information" title="Happy Morse is organizing new feedback">
        <Text>{`New reports are being analyzed and grouped. You don’t need to do anything.${snapshot.organizing.lastOrganizedAt ? ` Last organized ${formatDate(snapshot.organizing.lastOrganizedAt)}.` : ""}`}</Text>
        <ProgressBar isIndeterminate ariaLabel="Organizing feedback" />
      </SectionMessage>,
    );
  }
  if (snapshot.processingIssues.count > 0) {
    notices.push(
      <SectionMessage key="issues" appearance="warning" title={`${snapshot.processingIssues.count} ${snapshot.processingIssues.count === 1 ? "item" : "items"} could not finish`}>
        <Text>{snapshot.processingIssues.message ?? "Some reports or work items could not be processed."}</Text>
        <Inline>
          <ActionLink label="Retry" onClick={async () => {
            await request({ action: "retry-failed-processing" });
            await onRefresh();
            notify("Retrying the items that could not finish.");
          }} />
        </Inline>
      </SectionMessage>,
    );
  }
  return notices.length ? <Stack space="space.100">{notices}</Stack> : null;
}

export function ActionLink({ label, onClick }: { label: string; onClick: () => void | Promise<void> }) {
  return <Button appearance="subtle" spacing="compact" onClick={() => { void onClick(); }}>{label}</Button>;
}

export function Quote({ text, who }: { text: string; who: string }) {
  return (
    <Box xcss={quoteBox}>
      <Stack space="space.050">
        <Text>{`“${text}”`}</Text>
        <Text size="small" color="color.text.subtle">{who}</Text>
      </Stack>
    </Box>
  );
}

export function Facts({ items }: { items: Array<{ label: string; value: string }> }) {
  if (items.length === 0) return null;
  return (
    <Inline space="space.300" shouldWrap>
      {items.map((item) => (
        <Stack key={item.label} space="space.025">
          <Text size="small" color="color.text.subtle">{item.label}</Text>
          <Text weight="semibold">{item.value}</Text>
        </Stack>
      ))}
    </Inline>
  );
}

export function StatusLozenge({ status }: { status: string }) {
  const appearance = status === "accepted" || status === "done" ? "success"
    : status === "needs_review" || status === "reconsider" ? "removed"
      : status === "rejected" ? "default"
        : status === "deferred" ? "moved"
          : status === "emerging" ? "new" : "inprogress";
  return <Lozenge appearance={appearance}>{status.replace(/_/g, " ")}</Lozenge>;
}

export function ImpactLozenge({ score }: { score: number }) {
  const value = Math.round(score);
  const appearance = value >= 75 ? "removed" : value >= 50 ? "moved" : value >= 30 ? "inprogress" : "default";
  return <Lozenge appearance={appearance} isBold>{`Impact ${value}`}</Lozenge>;
}

export function TrendLozenge({ trend }: { trend: string }) {
  const appearance = trend === "growing" ? "moved" : trend === "new" ? "new" : trend === "cooling" ? "default" : "inprogress";
  return <Lozenge appearance={appearance}>{trend}</Lozenge>;
}
