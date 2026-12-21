import React from "react";
import { Box, Button, ButtonGroup, Heading, Inline, Lozenge, Pressable, ProgressBar, SectionMessage, Spinner, Stack, Text, xcss } from "@forge/react";
import { showFlag, router } from "@forge/bridge";
import type { WorkflowAction, WorkspaceSnapshot } from "../../shared/contracts";
import type { Request } from "./workspace";
import { formatDate } from "./format";

// Pieces every Happy Morse page in Jira uses. Atlassian components only.

// One look for every page, close to Jira's own issue and list views, so the app feels native:
//   - Page title: Heading large, with one subtle line under it. Detail pages start with a quiet
//     "← Back to …" link above the title instead of a big button.
//   - Sections are open: a small heading, an optional subtle line, and the content, separated by
//     whitespace rather than boxes. Only callouts get a soft tinted background, never a shadow.
//   - Tables are open lists: subtle column labels over a line, a line under every row, a hover tint.
//   - Buttons are Atlassian's own: one primary action per view, default for everything else,
//     subtle for Cancel, Dismiss and Show more. Purple only for things Happy Morse does for you.
//   - Color always means the same thing: blue = needs you, purple = Happy Morse, green = committed or
//     done, yellow = not now or waiting, grey = neutral, red = failed or removes something.
export const panel = xcss({ padding: "space.250", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border", backgroundColor: "elevation.surface" });
export const subtlePanel = xcss({ padding: "space.200", borderRadius: "border.radius.200", backgroundColor: "elevation.surface.sunken" });
export const quoteBox = xcss({
  paddingBlock: "space.100", paddingInline: "space.200",
  borderLeftWidth: "border.width.indicator", borderLeftStyle: "solid", borderLeftColor: "color.border.discovery",
});
export const searchBox = xcss({ width: "320px" });
export const filterBox = xcss({ width: "220px" });

export type Tone = "neutral" | "decide" | "happyMorse";
// Open sections; only the tinted tones sit on a soft background, to mark a callout.
const sectionBox = {
  neutral: xcss({ width: "100%" }),
  decide: xcss({ width: "100%", padding: "space.250", borderRadius: "border.radius.300", backgroundColor: "color.background.accent.blue.subtlest" }),
  happyMorse: xcss({ width: "100%", padding: "space.250", borderRadius: "border.radius.300", backgroundColor: "color.background.accent.purple.subtlest" }),
};
const titleLink = xcss({
  padding: "space.0", backgroundColor: "color.background.neutral.subtle", textAlign: "left", borderRadius: "border.radius.050",
  ":hover": { textDecoration: "underline" },
  ":focus-visible": { outlineWidth: "border.width.focused", outlineStyle: "solid", outlineColor: "color.border.focused" },
});

// Confirmations show in a bar at the top center of the page, where the eye already is, not in Jira's
// corner. A bar with Undo stays for 5 seconds with a line that shrinks as the time runs out.
type Notice = { id: number; message: string; tone: "success" | "info" | "error" | "warning"; undo?: () => void };
let noticeId = 0;
const listeners = new Set<(notice: Notice | null) => void>();
const NOTICE_MS = 5000;

/** A short confirmation at the top of the page, with Undo when the action can be reversed in one step. */
export function notify(message: string, options: { tone?: "success" | "info" | "error" | "warning"; undo?: { body: WorkflowAction; done: string }; request?: Request; onRefresh?: () => Promise<void> } = {}) {
  const tone = options.tone ?? "success";
  const undo = options.undo && options.request ? () => {
    options.request!(options.undo!.body)
      .then(async () => { await options.onRefresh?.(); notify(options.undo!.done); })
      .catch((error: unknown) => notify(error instanceof Error ? error.message : "That couldn’t be undone. Try again.", { tone: "error" }));
  } : undefined;
  if (listeners.size === 0) {
    // Pages without the bar (the issue panel) fall back to Jira's own flag.
    void showFlag({ id: `hm-${Date.now()}`, title: message, type: tone, isAutoDismiss: true });
    return;
  }
  const notice: Notice = { id: ++noticeId, message, tone, undo };
  listeners.forEach((listener) => listener(notice));
}

const noticeRow = xcss({ width: "100%", marginBlockEnd: "space.200" });
const noticeCard = {
  success: xcss({ width: "560px", maxWidth: "100%", borderRadius: "border.radius.200", backgroundColor: "elevation.surface.overlay", boxShadow: "elevation.shadow.overlay", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border.success", overflow: "hidden" }),
  info: xcss({ width: "560px", maxWidth: "100%", borderRadius: "border.radius.200", backgroundColor: "elevation.surface.overlay", boxShadow: "elevation.shadow.overlay", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border.information", overflow: "hidden" }),
  warning: xcss({ width: "560px", maxWidth: "100%", borderRadius: "border.radius.200", backgroundColor: "elevation.surface.overlay", boxShadow: "elevation.shadow.overlay", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border.warning", overflow: "hidden" }),
  error: xcss({ width: "560px", maxWidth: "100%", borderRadius: "border.radius.200", backgroundColor: "elevation.surface.overlay", boxShadow: "elevation.shadow.overlay", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border.danger", overflow: "hidden" }),
};
const noticeBody = xcss({ paddingBlock: "space.150", paddingInline: "space.200" });
const toneLabel = { success: "Done", info: "Note", warning: "Check this", error: "Didn’t work" } as const;
const toneLozenge = { success: "success", info: "inprogress", warning: "moved", error: "removed" } as const;

/** The bar that shows confirmations at the top center of every Happy Morse page. */
export function NoticeBar() {
  const [notice, setNotice] = React.useState<Notice | null>(null);
  const [left, setLeft] = React.useState(NOTICE_MS);
  React.useEffect(() => {
    const listener = (next: Notice | null) => { setNotice(next); setLeft(NOTICE_MS); };
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  React.useEffect(() => {
    if (!notice) return;
    const started = Date.now();
    const timer = setInterval(() => {
      const remaining = NOTICE_MS - (Date.now() - started);
      if (remaining <= 0) { clearInterval(timer); setNotice(null); } else setLeft(remaining);
    }, 100);
    return () => clearInterval(timer);
  }, [notice]);
  if (!notice) return null;
  return (
    <Box xcss={noticeRow}>
      <Inline alignInline="center">
        <Box xcss={noticeCard[notice.tone]}>
          <Box xcss={noticeBody}>
            <Inline spread="space-between" alignBlock="center" space="space.200">
              <Inline space="space.100" alignBlock="center">
                <Lozenge appearance={toneLozenge[notice.tone]}>{toneLabel[notice.tone]}</Lozenge>
                <Text weight="medium">{notice.message}</Text>
              </Inline>
              <Inline space="space.050" alignBlock="center">
                {notice.undo ? <Btn appearance="primary" spacing="compact" onClick={() => { const undo = notice.undo!; setNotice(null); undo(); }}>Undo</Btn> : null}
                <Btn appearance="subtle" spacing="compact" onClick={() => setNotice(null)}>Dismiss</Btn>
              </Inline>
            </Inline>
          </Box>
          <ProgressBar value={left / NOTICE_MS} appearance={notice.tone === "success" ? "success" : "default"} ariaLabel="Time left to undo" />
        </Box>
      </Inline>
    </Box>
  );
}

/**
 * Opens a link in a new tab. Jira issue links go through Jira's own issue target, which is the reliable
 * way for an app page to open an issue; anything else opens as a URL. If the new tab is blocked, the
 * link opens in this tab instead, so the click is never lost.
 */
/** A small example of the CSV Customer Feedback imports: every column it reads, with five rows. */
export const sampleCsvUrl = "https://happymorse-customer-intel.vercel.app/happy-morse-sample-feedback.csv";

export function openUrl(url: string) {
  const issueKey = /\/browse\/([A-Z][A-Z0-9_]+-\d+)/.exec(url)?.[1];
  const open = issueKey ? router.open({ target: "issue", issueKey }) : router.open(url);
  void open
    .catch(() => router.navigate(url))
    .catch(() => notify("That link couldn’t be opened.", { tone: "error" }));
}

export function openIssue(issueKey: string, url?: string | null) {
  void router.open({ target: "issue", issueKey })
    .catch(() => (url ? router.navigate(url) : Promise.reject(new Error("no url"))))
    .catch(() => notify(`${issueKey} couldn’t be opened.`, { tone: "error" }));
}

/** The top of every page: a quiet Back link on detail pages, the title, one line of context, and the page's actions. */
export function PageHeader({ title, description, back, meta, actions }: {
  title: string; description?: React.ReactNode; back?: { label: string; onClick: () => void }; meta?: React.ReactNode; actions?: React.ReactNode;
}) {
  return (
    <Stack space="space.150">
      {back ? <Inline><Button appearance="subtle" spacing="compact" iconBefore="arrow-left" onClick={back.onClick}>{back.label}</Button></Inline> : null}
      <Inline spread="space-between" alignBlock="start" space="space.300">
        <Stack space="space.100">
          {meta ? <Inline space="space.100" alignBlock="center" shouldWrap>{meta}</Inline> : null}
          <Heading size="large">{title}</Heading>
          {typeof description === "string" ? <Text color="color.text.subtle">{description}</Text> : description ?? null}
        </Stack>
        {actions ? <Inline space="space.100" alignBlock="center">{actions}</Inline> : null}
      </Inline>
    </Stack>
  );
}

/** A titled section. Pages are built from these, in reading order, separated by whitespace. The tone tints callouts (see the rules above). */
export function Section({ title, description, actions, tone = "neutral", children }: { title?: string; description?: string; actions?: React.ReactNode; tone?: Tone; children: React.ReactNode }) {
  return (
    <Box xcss={sectionBox[tone]}>
      <Stack space="space.200">
        {title ? (
          <Inline spread="space-between" alignBlock="end" space="space.200">
            <Stack space="space.050">
              <Heading size="small">{title}</Heading>
              {description ? <Text size="small" color="color.text.subtle">{description}</Text> : null}
            </Stack>
            {actions ? <Inline space="space.100" alignBlock="center">{actions}</Inline> : null}
          </Inline>
        ) : null}
        {children}
      </Stack>
    </Box>
  );
}

// Detail pages read like a Jira issue: the content on the left, a Details panel on the right.
const mainColumn = xcss({ width: "100%", minWidth: "0px" });
const sideColumn = xcss({ width: "340px", minWidth: "300px" });
const detailsBox = xcss({ padding: "space.200", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border" });
const detailsLabel = xcss({ width: "112px", minWidth: "112px" });
const detailsValue = xcss({ width: "100%", minWidth: "0px" });

/** The page body in two columns: what to read on the left, the record's facts and actions on the right. */
export function TwoColumn({ main, side }: { main: React.ReactNode; side: React.ReactNode }) {
  return (
    <Inline space="space.400" alignBlock="start">
      <Box xcss={mainColumn}><Stack space="space.400">{main}</Stack></Box>
      <Box xcss={sideColumn}><Stack space="space.200">{side}</Stack></Box>
    </Inline>
  );
}

/** Jira's Details panel: a label on the left, its value on the right, one fact per row. Empty values are left out. */
export function Details({ title = "Details", rows, footer }: { title?: string; rows: Array<{ label: string; value: React.ReactNode }>; footer?: React.ReactNode }) {
  const shown = rows.filter((row) => row.value !== null && row.value !== undefined && row.value !== "");
  return (
    <Box xcss={detailsBox}>
      <Stack space="space.200">
        <Heading size="xsmall">{title}</Heading>
        {shown.map((row, index) => (
          <Inline key={`${index}-${row.label}`} space="space.150" alignBlock="start">
            <Box xcss={detailsLabel}><Text size="small" weight="medium" color="color.text.subtle">{row.label}</Text></Box>
            <Box xcss={detailsValue}>{typeof row.value === "string" ? <Text>{row.value}</Text> : row.value}</Box>
          </Inline>
        ))}
        {footer}
      </Stack>
    </Box>
  );
}

/** A row of view switches ("Needs a decision 3 · Decided 12 · All 15"), the selected one pressed in. */
export function Segmented({ options, value, onChange }: { options: Array<{ label: string; value: string; count?: number }>; value: string; onChange: (value: string) => void }) {
  return (
    <ButtonGroup label="View">
      {options.map((option) => (
        <Button key={option.value} isSelected={option.value === value} onClick={() => onChange(option.value)}>
          {option.count === undefined ? option.label : `${option.label}  ${option.count}`}
        </Button>
      ))}
    </ButtonGroup>
  );
}

/** Search, filters and the result count above a table. */
export function Toolbar({ children, count }: { children: React.ReactNode; count: string }) {
  return (
    <Inline space="space.150" alignBlock="center" shouldWrap>
      {children}
      <Text size="small" color="color.text.subtle">{count}</Text>
    </Inline>
  );
}

/** The name of a record in a table or list; opens it. Same size as every other table text, in link color. */
export function TitleLink({ children, onClick }: { children: string; onClick: () => void }) {
  return <Pressable xcss={titleLink} onClick={onClick}><Text as="span" color="color.link" weight="medium">{children}</Text></Pressable>;
}

// Table text has two sizes only: the main line (medium) and a subtle second line (small).
// Each line sits in its own Box so Jira's paragraph spacing doesn't push the second line away.
const cellLine = xcss({ margin: "space.0" });

/** A table cell with a main line and an optional subtle second line. */
export function Cell({ main, sub, lines = 2 }: { main: React.ReactNode; sub?: string | null; lines?: number }) {
  return (
    <Stack space="space.050" alignInline="start">
      <Box xcss={cellLine}>{typeof main === "string" ? <Text maxLines={lines}>{main}</Text> : main}</Box>
      {sub ? <Box xcss={cellLine}><Text size="small" color="color.text.subtle" maxLines={2}>{sub}</Text></Box> : null}
    </Stack>
  );
}

/** Lozenges in a table cell, stacked and sized to their text. */
export function CellTags({ children }: { children: React.ReactNode }) {
  return <Stack space="space.050" alignInline="start">{children}</Stack>;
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
          <RetryButton onRetry={async () => {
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

function RetryButton({ onRetry }: { onRetry: () => Promise<void> }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Btn iconBefore="refresh" isDisabled={busy} onClick={async () => {
      setBusy(true);
      try { await onRetry(); } finally { setBusy(false); }
    }}>{busy ? "Retrying…" : "Retry"}</Btn>
  );
}

export function Quote({ text, who }: { text: string; who: string }) {
  return (
    <Box xcss={quoteBox}>
      <Stack space="space.075">
        <Text>{`“${text}”`}</Text>
        <Text size="small" color="color.text.subtle">{`— ${who}`}</Text>
      </Stack>
    </Box>
  );
}

const factTile = xcss({ minWidth: "140px", paddingBlock: "space.150", paddingInline: "space.200", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border" });

/** Key numbers in a row of tiles: a subtle label over a bold value. */
export function Facts({ items }: { items: Array<{ label: string; value: string }> }) {
  const shown = items.filter((item) => item.value);
  if (shown.length === 0) return null;
  return (
    <Inline space="space.150" shouldWrap>
      {shown.map((item) => (
        <Box key={item.label} xcss={factTile}>
          <Stack space="space.050">
            <Text size="small" color="color.text.subtle">{item.label}</Text>
            <Heading size="small">{item.value}</Heading>
          </Stack>
        </Box>
      ))}
    </Inline>
  );
}

type Appearance = "default" | "inprogress" | "success" | "moved" | "removed" | "new";

/** A problem's state in plain words, colored by what it means for the PM. */
export function problemStatus(status: string): { label: string; appearance: Appearance } {
  switch (status) {
    case "accepted": return { label: "Committed", appearance: "success" };
    case "deferred": return { label: "Not now", appearance: "moved" };
    case "rejected": return { label: "Declined", appearance: "default" };
    case "reconsider": return { label: "Revisit", appearance: "inprogress" };
    case "needs_review": return { label: "Needs decision", appearance: "inprogress" };
    case "emerging": return { label: "Gathering reports", appearance: "default" };
    case "merged": return { label: "Combined", appearance: "default" };
    default: return { label: status.replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase()), appearance: "default" };
  }
}

export function StatusLozenge({ status }: { status: string }) {
  const { label, appearance } = problemStatus(status);
  return <Lozenge appearance={appearance}>{label}</Lozenge>;
}

/** The decision recorded on a problem, in the same words and colors as its status. */
export function DecisionLozenge({ decision }: { decision: string }) {
  return <StatusLozenge status={decision} />;
}

/** "Growing" or "New" when it matters; nothing for steady or quiet problems. */
export function trendWord(trend: string) {
  return trend === "growing" ? "Growing" : trend === "new" ? "New this month" : "";
}

// Tables are open lists, like Jira's: subtle column labels over a line, a line under every row, a hover
// tint, and "Show more" instead of pages. Same props as DynamicTable (widths are percentages).
type TableHead = { key: string; content: string; width?: number };
type TableRow = { key: string; cells: Array<{ key: string; content: React.ReactNode }> };
const tableHeadRow = xcss({ paddingBlock: "space.100", paddingInline: "space.050", borderBottomWidth: "border.width.selected", borderBottomStyle: "solid", borderBottomColor: "color.border" });
const tableRow = xcss({
  paddingBlock: "space.150", paddingInline: "space.050", borderRadius: "border.radius.100",
  borderBottomWidth: "border.width", borderBottomStyle: "solid", borderBottomColor: "color.border",
  ":hover": { backgroundColor: "color.background.neutral.subtle.hovered" },
});
const cellWidths = new Map<number, ReturnType<typeof xcss>>();
function cellBox(width: number) {
  if (!cellWidths.has(width)) cellWidths.set(width, xcss({ width: `${width}%`, minWidth: "0px", paddingInline: "space.100" }));
  return cellWidths.get(width)!;
}
const emptyRow = xcss({ paddingBlock: "space.300", paddingInline: "space.150" });

export function DataTable({ head, rows, emptyView, rowsPerPage = 25, isLoading = false }: { head: { cells: TableHead[] }; rows: TableRow[]; emptyView?: React.ReactNode; rowsPerPage?: number; isLoading?: boolean }) {
  const [shown, setShown] = React.useState(rowsPerPage);
  const fallback = Math.floor(100 / Math.max(1, head.cells.length));
  const widths = head.cells.map((cell) => cell.width ?? fallback);
  const visible = rows.slice(0, shown);
  return (
    <Stack space="space.150">
      <Box>
        <Box xcss={tableHeadRow}>
          <Inline alignBlock="center">
            {head.cells.map((cell, index) => (
              <Box key={cell.key} xcss={cellBox(widths[index]!)}><Text size="small" weight="semibold" color="color.text.subtle">{cell.content}</Text></Box>
            ))}
          </Inline>
        </Box>
        {isLoading && visible.length === 0 ? <Box xcss={emptyRow}><Inline space="space.100" alignBlock="center"><Spinner size="small" label="Loading" /><Text color="color.text.subtle">Loading…</Text></Inline></Box> : null}
        {!isLoading && visible.length === 0 ? <Box xcss={emptyRow}>{emptyView ?? <Text color="color.text.subtle">Nothing here yet.</Text>}</Box> : null}
        {visible.map((row) => (
          <Box key={row.key} xcss={tableRow}>
            <Inline alignBlock="center">
              {row.cells.map((cell, index) => <Box key={cell.key} xcss={cellBox(widths[index] ?? fallback)}>{cell.content}</Box>)}
            </Inline>
          </Box>
        ))}
      </Box>
      {rows.length > shown ? (
        <Inline space="space.150" alignBlock="center">
          <Btn appearance="subtle" onClick={() => setShown(shown + rowsPerPage)}>{`Show ${Math.min(rowsPerPage, rows.length - shown)} more`}</Btn>
          <Text size="small" color="color.text.subtle">{`Showing ${shown} of ${rows.length}`}</Text>
        </Inline>
      ) : null}
    </Stack>
  );
}

// Buttons are Atlassian's own, so they look and behave like every other button in Jira:
//   - primary: the one main action in a view. warning / danger: risky or destructive.
//   - default: everyday actions (Edit, Open in Jira). subtle: Cancel, Dismiss, Show more.
//   - happyMorse: things Happy Morse does or answers for you, in its purple.
type BtnProps = {
  appearance?: "default" | "subtle" | "primary" | "warning" | "danger" | "discovery" | "happyMorse";
  iconBefore?: string; iconAfter?: string; isDisabled?: boolean; spacing?: "default" | "compact"; shouldFitContainer?: boolean;
  onClick?: () => void; children?: React.ReactNode;
};

export function Btn({ appearance = "default", iconBefore, iconAfter, isDisabled, spacing = "default", shouldFitContainer, onClick, children }: BtnProps) {
  const native = appearance === "happyMorse" ? "default" : appearance;
  return <Button appearance={native} iconBefore={iconBefore as never} iconAfter={iconAfter as never} isDisabled={isDisabled} spacing={spacing} shouldFitContainer={shouldFitContainer} onClick={onClick}>{children}</Button>;
}
