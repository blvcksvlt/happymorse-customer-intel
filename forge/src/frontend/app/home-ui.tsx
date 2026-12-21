import React from "react";
import { Box, Button, Heading, Icon, Inline, Pressable, ProgressBar, SectionMessage, Stack, Text, xcss } from "@forge/react";
import type { WorkspaceSnapshot } from "../../shared/contracts";
import type { Request } from "./workspace";
import { formatDate } from "./format";
import { notify } from "./ui";

// Home keeps the look it has today (cards with tinted title bars, tinted outline buttons) while the
// rest of the app moves to the newer, lighter design in ui.tsx. Home is being reworked separately, so
// its pieces are frozen here rather than shared.

export const filterBox = xcss({ width: "220px" });

type Tone = "neutral" | "decide" | "happyMorse";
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

/** The name of a record in a table or list; opens it. Same size as every other table text, in link color. */
export function TitleLink({ children, onClick }: { children: string; onClick: () => void }) {
  return <Pressable xcss={titleLink} onClick={onClick}><Text as="span" color="color.link" weight="medium">{children}</Text></Pressable>;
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
