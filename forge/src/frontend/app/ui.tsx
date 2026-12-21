import React from "react";
import { Box, Button, Heading, Icon, Inline, Lozenge, Pressable, ProgressBar, SectionMessage, Stack, Text, xcss } from "@forge/react";
import { showFlag, router } from "@forge/bridge";
import type { WorkflowAction, WorkspaceSnapshot } from "../../shared/contracts";
import type { Request } from "./workspace";
import { formatDate } from "./format";

// Pieces every Happy Morse page in Jira uses. Atlassian components only.

// One look for every page, so the same thing always looks the same:
//   - Page title: Heading large. Section title: Heading small. Labels: Text small, subtle.
//   - Every block of content is a card: a tinted title bar over a white body. Tables have a tinted
//     header row and a line under every row.
//   - Color always means the same thing:
//       blue   = needs you, and the one main action on a page (primary buttons, "Decide" cards)
//       purple = Happy Morse does it for you (AI drafting, asking Happy Morse)
//       green  = committed or done, yellow = not now or waiting, grey = neutral, red = failed or removes something
//   - Back is always a button at the top left of a detail page, named after where it goes.
export const panel = xcss({ padding: "space.300", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border", backgroundColor: "elevation.surface", boxShadow: "elevation.shadow.raised" });
export const subtlePanel = xcss({ padding: "space.200", borderRadius: "border.radius.200", backgroundColor: "elevation.surface.sunken" });
export const quoteBox = xcss({
  paddingBlock: "space.100", paddingInline: "space.200", borderRadius: "border.radius.100", backgroundColor: "elevation.surface.sunken",
  borderLeftWidth: "3px", borderLeftStyle: "solid", borderLeftColor: "color.border.bold",
});
export const searchBox = xcss({ width: "320px" });
export const filterBox = xcss({ width: "220px" });

export type Tone = "neutral" | "decide" | "happyMorse";
const card = {
  neutral: xcss({ borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border", backgroundColor: "elevation.surface", boxShadow: "elevation.shadow.raised", overflow: "hidden" }),
  decide: xcss({ borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border.information", backgroundColor: "elevation.surface", boxShadow: "elevation.shadow.raised", overflow: "hidden" }),
  happyMorse: xcss({ borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border.discovery", backgroundColor: "elevation.surface", boxShadow: "elevation.shadow.raised", overflow: "hidden" }),
};
const cardHeader = {
  neutral: xcss({ paddingBlock: "space.150", paddingInline: "space.300", backgroundColor: "elevation.surface.sunken", borderBottomWidth: "border.width", borderBottomStyle: "solid", borderBottomColor: "color.border" }),
  decide: xcss({ paddingBlock: "space.150", paddingInline: "space.300", backgroundColor: "color.background.information", borderBottomWidth: "border.width", borderBottomStyle: "solid", borderBottomColor: "color.border.information" }),
  happyMorse: xcss({ paddingBlock: "space.150", paddingInline: "space.300", backgroundColor: "color.background.discovery", borderBottomWidth: "border.width", borderBottomStyle: "solid", borderBottomColor: "color.border.discovery" }),
};
const cardBody = xcss({ padding: "space.300" });
const titleLink = xcss({
  padding: "space.0", backgroundColor: "color.background.neutral.subtle", textAlign: "left",
  ":hover": { textDecoration: "underline" },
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

/** The top of every page: an obvious Back button on detail pages, the title, one line of context, and the page's actions. */
export function PageHeader({ title, description, back, meta, actions }: {
  title: string; description?: React.ReactNode; back?: { label: string; onClick: () => void }; meta?: React.ReactNode; actions?: React.ReactNode;
}) {
  // Detail pages: Back on the left and the page's buttons on the right, on one row above the title.
  if (back) {
    return (
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="center" space="space.200">
          <Btn iconBefore="arrow-left" onClick={back.onClick}>{back.label}</Btn>
          {actions ? <Inline space="space.100" alignBlock="center">{actions}</Inline> : null}
        </Inline>
        <Stack space="space.100">
          {meta ? <Inline space="space.100" alignBlock="center" shouldWrap>{meta}</Inline> : null}
          <Heading size="large">{title}</Heading>
          {typeof description === "string" ? <Text color="color.text.subtle">{description}</Text> : description ?? null}
        </Stack>
      </Stack>
    );
  }
  return (
    <Inline spread="space-between" alignBlock="start" space="space.300">
      <Stack space="space.100">
        {meta ? <Inline space="space.100" alignBlock="center" shouldWrap>{meta}</Inline> : null}
        <Heading size="large">{title}</Heading>
        {typeof description === "string" ? <Text color="color.text.subtle">{description}</Text> : description ?? null}
      </Stack>
      {actions ? <Inline space="space.100" alignBlock="center">{actions}</Inline> : null}
    </Inline>
  );
}

/** A titled card. Every page is built from these, in reading order. The tone colors the title bar (see the rules above). */
export function Section({ title, description, actions, tone = "neutral", children }: { title?: string; description?: string; actions?: React.ReactNode; tone?: Tone; children: React.ReactNode }) {
  return (
    <Box xcss={card[tone]}>
      {title ? (
        <Box xcss={cardHeader[tone]}>
          <Inline spread="space-between" alignBlock="center" space="space.200">
            <Stack space="space.025">
              <Heading size="small">{title}</Heading>
              {description ? <Text size="small" color="color.text.subtle">{description}</Text> : null}
            </Stack>
            {actions ? <Inline space="space.100" alignBlock="center">{actions}</Inline> : null}
          </Inline>
        </Box>
      ) : null}
      <Box xcss={cardBody}>
        <Stack space="space.200">{children}</Stack>
      </Box>
    </Box>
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
  return <Btn appearance="subtle" spacing="compact" onClick={() => { void onClick(); }}>{label}</Btn>;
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

const factTile = xcss({ minWidth: "128px", paddingBlock: "space.150", paddingInline: "space.200", borderRadius: "border.radius.200", backgroundColor: "elevation.surface.sunken" });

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

// Tables: a tinted header row, a line under every row, a hover tint, and "Show more" instead of pages.
// Same props as DynamicTable (widths are percentages), so every table in the app looks the same.
type TableHead = { key: string; content: string; width?: number };
type TableRow = { key: string; cells: Array<{ key: string; content: React.ReactNode }> };
const tableFrame = xcss({ borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border", overflow: "hidden" });
const tableHeadRow = xcss({ paddingBlock: "space.100", paddingInline: "space.100", backgroundColor: "color.background.neutral", borderBottomWidth: "border.width", borderBottomStyle: "solid", borderBottomColor: "color.border" });
const tableRow = xcss({
  paddingBlock: "space.150", paddingInline: "space.100", backgroundColor: "elevation.surface",
  borderBottomWidth: "border.width", borderBottomStyle: "solid", borderBottomColor: "color.border",
  ":hover": { backgroundColor: "elevation.surface.hovered" },
});
const tableLastRow = xcss({ paddingBlock: "space.150", paddingInline: "space.100", backgroundColor: "elevation.surface", ":hover": { backgroundColor: "elevation.surface.hovered" } });
const cellWidths = new Map<number, ReturnType<typeof xcss>>();
function cellBox(width: number) {
  if (!cellWidths.has(width)) cellWidths.set(width, xcss({ width: `${width}%`, minWidth: "0px", paddingInline: "space.100" }));
  return cellWidths.get(width)!;
}

export function DataTable({ head, rows, emptyView, rowsPerPage = 25, isLoading = false }: { head: { cells: TableHead[] }; rows: TableRow[]; emptyView?: React.ReactNode; rowsPerPage?: number; isLoading?: boolean }) {
  const [shown, setShown] = React.useState(rowsPerPage);
  const fallback = Math.floor(100 / Math.max(1, head.cells.length));
  const widths = head.cells.map((cell) => cell.width ?? fallback);
  const visible = rows.slice(0, shown);
  return (
    <Stack space="space.150">
      <Box xcss={tableFrame}>
        <Box xcss={tableHeadRow}>
          <Inline alignBlock="center">
            {head.cells.map((cell, index) => (
              <Box key={cell.key} xcss={cellBox(widths[index]!)}><Text size="small" weight="semibold" color="color.text.subtle">{cell.content}</Text></Box>
            ))}
          </Inline>
        </Box>
        {isLoading && visible.length === 0 ? <Box xcss={tableLastRow}><Box xcss={cellBox(100)}><Text color="color.text.subtle">Loading…</Text></Box></Box> : null}
        {!isLoading && visible.length === 0 ? <Box xcss={tableLastRow}><Box xcss={cellBox(100)}>{emptyView ?? <Text color="color.text.subtle">Nothing here yet.</Text>}</Box></Box> : null}
        {visible.map((row, rowIndex) => (
          <Box key={row.key} xcss={rowIndex === visible.length - 1 ? tableLastRow : tableRow}>
            <Inline alignBlock="center">
              {row.cells.map((cell, index) => <Box key={cell.key} xcss={cellBox(widths[index] ?? fallback)}>{cell.content}</Box>)}
            </Inline>
          </Box>
        ))}
      </Box>
      {rows.length > shown ? (
        <Inline space="space.150" alignBlock="center">
          <Btn onClick={() => setShown(shown + rowsPerPage)}>{`Show ${Math.min(rowsPerPage, rows.length - shown)} more`}</Btn>
          <Text size="small" color="color.text.subtle">{`Showing ${shown} of ${rows.length}`}</Text>
        </Inline>
      ) : null}
    </Stack>
  );
}

// Buttons. Every button has an outline and a tint, so it never reads as plain text:
//   - primary / warning / danger / discovery: Atlassian's solid buttons, for the one main action.
//   - default: blue tint with a blue outline. Navigation and everyday actions (Back, Open problem, Edit).
//   - happyMorse: purple tint with a purple outline. Things Happy Morse does or answers for you.
//   - subtle: grey tint with a grey outline. Cancel, Dismiss, Show more.
type Glyph = React.ComponentProps<typeof Icon>["glyph"];
type BtnProps = {
  appearance?: "default" | "subtle" | "primary" | "warning" | "danger" | "discovery" | "happyMorse";
  iconBefore?: string; iconAfter?: string; isDisabled?: boolean; spacing?: "default" | "compact"; shouldFitContainer?: boolean;
  onClick?: () => void; children?: React.ReactNode;
};
const tint = (background: string, hovered: string, border: string, compact: boolean, fit: boolean) => xcss({
  backgroundColor: background as never, borderWidth: "border.width", borderStyle: "solid", borderColor: border as never, borderRadius: "border.radius.100",
  paddingBlock: compact ? "space.025" : "space.075", paddingInline: compact ? "space.100" : "space.150", ...(fit ? { width: "100%" } : {}),
  ":hover": { backgroundColor: hovered as never },
});
const tints = {
  default: { bg: "color.background.information", hover: "color.background.information.hovered", border: "color.border.information", text: "color.text.information" },
  happyMorse: { bg: "color.background.discovery", hover: "color.background.discovery.hovered", border: "color.border.discovery", text: "color.text.discovery" },
  subtle: { bg: "color.background.neutral", hover: "color.background.neutral.hovered", border: "color.border", text: "color.text" },
  disabled: { bg: "color.background.disabled", hover: "color.background.disabled", border: "color.border.disabled", text: "color.text.disabled" },
} as const;
const tintStyles = new Map<string, ReturnType<typeof xcss>>();
function tintStyle(name: keyof typeof tints, compact: boolean, fit: boolean) {
  const key = `${name}|${compact}|${fit}`;
  if (!tintStyles.has(key)) { const t = tints[name]; tintStyles.set(key, tint(t.bg, t.hover, t.border, compact, fit)); }
  return tintStyles.get(key)!;
}

export function Btn({ appearance = "default", iconBefore, iconAfter, isDisabled, spacing = "default", shouldFitContainer, onClick, children }: BtnProps) {
  if (appearance === "primary" || appearance === "warning" || appearance === "danger" || appearance === "discovery") {
    return <Button appearance={appearance} iconBefore={iconBefore as never} iconAfter={iconAfter as never} isDisabled={isDisabled} spacing={spacing} shouldFitContainer={shouldFitContainer} onClick={onClick}>{children}</Button>;
  }
  const name = isDisabled ? "disabled" : appearance;
  const color = tints[name].text;
  return (
    <Pressable xcss={tintStyle(name, spacing === "compact", Boolean(shouldFitContainer))} isDisabled={isDisabled} onClick={onClick}>
      <Inline space="space.075" alignBlock="center" alignInline="center">
        {iconBefore ? <Icon glyph={iconBefore as Glyph} label="" size="small" /> : null}
        <Text as="span" weight="medium" color={color}>{children}</Text>
        {iconAfter ? <Icon glyph={iconAfter as Glyph} label="" size="small" /> : null}
      </Inline>
    </Pressable>
  );
}
