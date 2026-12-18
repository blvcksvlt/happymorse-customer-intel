import React, { useMemo, useState } from "react";
import { Box, EmptyState, Heading, Inline, LineChart, Pressable, Select, SectionMessage, Stack, StackBarChart, Text, xcss } from "@forge/react";
import { useWorkspace } from "./workspace";
import { allReports, changeText, compareWindows, decisionSpeed, decisionSpeedRows, demandRows, growingProblems, periods, planningRows, problemLines, windowOptions, type WindowKey } from "./analytics";
import { plural } from "./format";
import { Btn, PageHeader, Section, TitleLink, WorkspaceStatusNotice, filterBox } from "./ui";

// Home: is customer demand rising, which problems are growing, is planning keeping up, and how fast
// the team decides. Every chart is a trend over time, drawn with Atlassian charts.

const chartColumn = xcss({ flexGrow: 1, minWidth: "360px" });
const kpi = xcss({ padding: "space.200", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border", backgroundColor: "elevation.surface", minWidth: "220px", flexGrow: 1 });

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function Empty({ message, action, onAction }: { message: string; action?: string; onAction?: () => void }) {
  return (
    <Stack space="space.100">
      <Text color="color.text.subtle">{message}</Text>
      {action && onAction ? <Inline><Btn appearance="subtle" onClick={onAction}>{action}</Btn></Inline> : null}
    </Stack>
  );
}

const days = (value: number | null) => value === null ? "–" : value < 1 ? "Under a day" : plural(Math.round(value), "day");

export function HomePage() {
  const { snapshot, request, refresh, navigate, user } = useWorkspace();
  const [windowKey, setWindowKey] = useState<WindowKey>("12w");
  const buckets = useMemo(() => periods(windowKey), [windowKey]);
  const reports = useMemo(() => allReports(snapshot), [snapshot]);
  const demand = useMemo(() => demandRows(reports, buckets), [reports, buckets]);
  const growing = useMemo(() => growingProblems(snapshot.opportunities), [snapshot]);
  const lines = useMemo(() => problemLines(snapshot.opportunities, growing.slice(0, 4).map((item) => item.id), buckets), [snapshot, growing, buckets]);
  const planning = useMemo(() => planningRows(snapshot.opportunities, buckets), [snapshot, buckets]);
  const speedRows = useMemo(() => decisionSpeedRows(snapshot, buckets), [snapshot, buckets]);
  const speed = useMemo(() => decisionSpeed(snapshot), [snapshot]);
  const recentReports = compareWindows(reports.map((item) => item.occurredAt));
  const hasDemand = demand.some((row) => row.value > 0);
  const hasPlanning = planning.some((row) => row.reports > 0);
  const setupNeeded = snapshot.feedback.length === 0 || snapshot.productContext.length === 0;
  const period = windowOptions.find((item) => item.value === windowKey)!.label.toLowerCase();

  const kpis = [
    { label: "Needs your decision", value: String(snapshot.decisionCards.length), note: snapshot.decisionCards.length === 0 ? "Nothing waiting" : "Open questions in the inbox", route: "inbox" as const },
    { label: "New reports, last 28 days", value: String(recentReports.recent), note: changeText(recentReports.change, recentReports.previous), route: "feedback" as const },
    { label: "Growing problems", value: String(growing.length), note: "More companies reporting than the 28 days before", route: "problems" as const },
    { label: "Time to decide, last 90 days", value: days(speed.recent), note: speed.previous === null ? "Median from first report to decision" : `${days(speed.previous)} in the 90 days before`, route: "history" as const },
  ];

  return (
    <Stack space="space.300">
      <PageHeader title="Home" description={`${greeting()}, ${user.name.split(" ")[0]}. How customer demand is changing, and whether your plans keep up.`} />
      <WorkspaceStatusNotice snapshot={snapshot} request={request} onRefresh={refresh} />
      {setupNeeded ? (
        <SectionMessage appearance="discovery" title="Finish setting up Happy Morse">
          <Stack space="space.100">
            <Text>{snapshot.feedback.length === 0 ? "Bring in customer feedback: choose your Jira Service Management projects in Settings, file issues of the Customer feedback type, or import a CSV in Customer Feedback." : "✓ Customer feedback is coming in."}</Text>
            <Text>{snapshot.productContext.length === 0 ? "Sync your Jira backlog from Product Backlog, so feedback is matched to your work." : "✓ Your Jira backlog is synced."}</Text>
            <Inline space="space.100">
              {snapshot.feedback.length === 0 ? <Btn onClick={() => navigate("settings")}>Open Settings</Btn> : null}
              {snapshot.productContext.length === 0 ? <Btn onClick={() => navigate("backlog")}>Open Product Backlog</Btn> : null}
            </Inline>
          </Stack>
        </SectionMessage>
      ) : null}
      <Inline space="space.200" shouldWrap>
        {kpis.map((item) => (
          <Pressable key={item.label} onClick={() => navigate(item.route)} xcss={kpi}>
            <Stack space="space.050">
              <Text size="small" color="color.text.subtle">{item.label}</Text>
              <Heading size="large">{item.value}</Heading>
              <Text size="small" color="color.text.subtle">{item.note}</Text>
            </Stack>
          </Pressable>
        ))}
      </Inline>
      <Inline spread="space-between" alignBlock="end">
        <Stack space="space.050">
          <Heading size="medium">Trends</Heading>
          <Text size="small" color="color.text.subtle">{`Each chart shows the ${period}, ${windowKey === "12w" ? "week by week" : "month by month"}.`}</Text>
        </Stack>
        <Box xcss={filterBox}>
          <Select options={windowOptions} value={windowOptions.find((item) => item.value === windowKey)} onChange={(value: { value: WindowKey } | null) => setWindowKey(value?.value ?? "12w")} />
        </Box>
      </Inline>

      <Section title="Customer demand" description="New customer reports, and how many different companies sent them. Rising lines mean more customers are telling you something.">
        {hasDemand
          ? <LineChart data={demand} xAccessor="period" yAccessor="value" colorAccessor="series" height={260} />
          : <Empty message={`No customer reports in the ${period}.`} action="View feedback" onAction={() => navigate("feedback")} />}
      </Section>

      <Inline space="space.200" shouldWrap alignBlock="start">
        <Box xcss={chartColumn}>
          <Section title="Growing problems" description="The problems more companies reported in the last 28 days than in the 28 days before, and their reports over time.">
            {growing.length === 0
              ? <Empty message="No problem is growing right now." action="View problems" onAction={() => navigate("problems")} />
              : <Stack space="space.150">
                <LineChart data={lines} xAccessor="period" yAccessor="reports" colorAccessor="problem" height={240} />
                {growing.slice(0, 4).map((item) => (
                  <Inline key={item.id} space="space.100" alignBlock="center" spread="space-between">
                    <TitleLink onClick={() => navigate("problems", item.id)}>{item.title}</TitleLink>
                    <Text size="small" color="color.text.subtle">{`${plural(item.recent, "company", "companies")} (was ${item.previous})`}</Text>
                  </Inline>
                ))}
              </Stack>}
          </Section>
        </Box>
        <Box xcss={chartColumn}>
          <Section title="Is planning keeping up?" description="New reports on problems you committed to or have Jira work for, against problems with no plan yet. A growing grey share means demand is outrunning your plans.">
            {hasPlanning
              ? <StackBarChart data={planning} xAccessor="period" yAccessor="reports" colorAccessor="status" height={260} />
              : <Empty message={`No reports on customer problems in the ${period}.`} action="View problems" onAction={() => navigate("problems")} />}
          </Section>
        </Box>
      </Inline>

      <Section title="Time to decide" description="Median days from a problem’s first customer report to your decision, for the decisions made in each period. Lower is faster.">
        {speedRows.length === 0
          ? <Empty message={`No decisions in the ${period}.`} action="Open Decision Inbox" onAction={() => navigate("inbox")} />
          : <LineChart data={speedRows.map((row) => ({ ...row, series: "Median days" }))} xAccessor="period" yAccessor="days" colorAccessor="series" height={220} />}
      </Section>
      {snapshot.feedback.length === 0 && snapshot.opportunities.length === 0 ? <EmptyState header="No customer feedback yet" description="Once reports arrive from Jira, Happy Morse analyzes them, groups them into problems and shows how demand changes here." /> : null}
    </Stack>
  );
}
