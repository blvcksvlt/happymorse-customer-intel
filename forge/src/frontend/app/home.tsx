import React, { useMemo, useState } from "react";
import { BarChart, Box, Button, DonutChart, EmptyState, Heading, HorizontalBarChart, Inline, LineChart, Pressable, Select, SectionMessage, Stack, Text, xcss } from "@forge/react";
import { useWorkspace } from "./workspace";
import { coverageRows, dateRange, decisionFlow, impactRows, postShipRows, problemTrendRows, rangeOptions, snapshotForRange, type RangeKey } from "./analytics";
import { plural } from "./format";
import { PageHeader, WorkspaceStatusNotice, filterBox, panel } from "./ui";

// Home: customer-demand analytics, product coverage and decision health, drawn with Atlassian charts.

const chartColumn = xcss({ flexGrow: 1, minWidth: "360px" });
const kpi = xcss({ padding: "space.200", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border", backgroundColor: "elevation.surface", minWidth: "200px" });

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function Card({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <Box xcss={panel}>
      <Stack space="space.150">
        <Stack space="space.050">
          <Heading size="small">{title}</Heading>
          <Text size="small" color="color.text.subtle">{description}</Text>
        </Stack>
        {children}
      </Stack>
    </Box>
  );
}

function Empty({ message, action, onAction }: { message: string; action?: string; onAction?: () => void }) {
  return (
    <Stack space="space.100">
      <Text color="color.text.subtle">{message}</Text>
      {action && onAction ? <Inline><Button appearance="subtle" onClick={onAction}>{action}</Button></Inline> : null}
    </Stack>
  );
}

export function HomePage() {
  const { snapshot, request, refresh, navigate, user } = useWorkspace();
  const [rangeKey, setRangeKey] = useState<RangeKey>("all");
  const range = useMemo(() => dateRange(rangeKey), [rangeKey]);
  const ranged = useMemo(() => snapshotForRange(snapshot, range), [snapshot, range]);
  const companies = new Set(snapshot.feedback.map((item) => item.company).filter(Boolean)).size;
  const trends = problemTrendRows(ranged.opportunities, range);
  const impact = impactRows(ranged.opportunities);
  const coverage = coverageRows(ranged);
  const coverageTotal = coverage.reduce((sum, item) => sum + item.value, 0);
  const flow = decisionFlow(ranged);
  const postShip = postShipRows(ranged.productContext);
  const setupNeeded = snapshot.feedback.length === 0 || snapshot.productContext.length === 0;

  const kpis = [
    { label: "Needs your decision", value: snapshot.decisionCards.length, note: snapshot.decisionCards.length === 0 ? "Nothing waiting" : "Open ranked questions", route: "inbox" as const },
    { label: "Customer feedback", value: snapshot.feedback.length, note: `From ${plural(companies, "company")}`, route: "feedback" as const },
    { label: "Customer problems", value: snapshot.opportunities.length, note: `${snapshot.opportunities.filter((item) => item.trend === "growing").length} growing`, route: "problems" as const },
    { label: "Product work", value: snapshot.productContext.length, note: `${snapshot.productContext.filter((item) => item.demand.accountCount > 0).length} with demand`, route: "backlog" as const },
  ];

  return (
    <Stack space="space.300">
      <PageHeader kicker="Home" title={`${greeting()}, ${user.name.split(" ")[0]}.`} description="Your customer-demand picture, product coverage, and decision health in one place." />
      <WorkspaceStatusNotice snapshot={snapshot} request={request} onRefresh={refresh} />
      {setupNeeded ? (
        <SectionMessage appearance="discovery" title="Finish setting up Happy Morse">
          <Stack space="space.050">
            <Text>{snapshot.feedback.length === 0 ? "• Bring in customer feedback: choose your Jira Service Management projects, file issues of the Customer feedback type, or import a CSV (Jira settings → Apps → Happy Morse)." : "✓ Customer feedback is coming in."}</Text>
            <Text>{snapshot.productContext.length === 0 ? "• Your Jira backlog syncs automatically after install. Use Sync now on the Happy Morse settings page if it’s empty." : "✓ Your Jira backlog is synced."}</Text>
          </Stack>
        </SectionMessage>
      ) : null}
      <Inline space="space.200" shouldWrap>
        {kpis.map((item) => (
          <Pressable key={item.label} onClick={() => navigate(item.route)} xcss={kpi}>
            <Stack space="space.050">
              <Text size="small" color="color.text.subtle">{item.label}</Text>
              <Heading size="large">{String(item.value)}</Heading>
              <Text size="small">{item.note}</Text>
            </Stack>
          </Pressable>
        ))}
      </Inline>
      <Inline spread="space-between" alignBlock="end">
        <Stack space="space.050">
          <Text size="small" weight="medium" color="color.text.subtle">CUSTOMER DEMAND</Text>
          <Heading size="medium">What needs attention</Heading>
          <Text size="small" color="color.text.subtle">Charts use customer evidence and decisions from the selected period. Product-work stages show their current status.</Text>
        </Stack>
        <Box xcss={filterBox}>
          <Select options={rangeOptions} value={rangeOptions.find((item) => item.value === rangeKey)} onChange={(value: { value: RangeKey } | null) => setRangeKey(value?.value ?? "all")} />
        </Box>
      </Inline>

      <Card title="Customer-problem trends" description="Distinct companies reporting each leading problem across the selected period.">
        {trends.rows.length === 0
          ? <Empty message={`No customer-problem activity was recorded for ${range.label.toLowerCase()}.`} action="View feedback" onAction={() => navigate("feedback")} />
          : <LineChart data={trends.rows} xAccessor="period" yAccessor="companies" colorAccessor="problem" height={280} />}
      </Card>

      <Inline space="space.200" shouldWrap alignBlock="start">
        <Box xcss={chartColumn}>
          <Card title="Problem-impact ranking" description="The highest-impact problems using companies, ARR, severity, recency, and trend.">
            {impact.length === 0
              ? <Empty message="Impact rankings will appear once customer feedback has been grouped into customer problems." action="View feedback" onAction={() => navigate("feedback")} />
              : <Stack space="space.100">
                <HorizontalBarChart data={impact} xAccessor="impact" yAccessor="problem" height={260} />
                {impact.slice(0, 3).map((item) => <Button key={item.id} appearance="subtle" spacing="compact" onClick={() => navigate("problems", item.id)}>{`Open: ${item.problem}`}</Button>)}
              </Stack>}
          </Card>
        </Box>
        <Box xcss={chartColumn}>
          <Card title="Demand-to-plan coverage" description="Where customer demand sits across your Jira work: uncovered, backlog, planned, in progress, or shipped.">
            {coverageTotal === 0
              ? <Empty message="Plan coverage will appear once customer feedback is linked to Jira work." action="View backlog" onAction={() => navigate("backlog")} />
              : <DonutChart data={coverage.filter((item) => item.value > 0)} colorAccessor="stage" valueAccessor="value" labelAccessor="stage" height={260} />}
          </Card>
        </Box>
      </Inline>

      <Inline space="space.200" shouldWrap alignBlock="start">
        <Box xcss={chartColumn}>
          <Card title="Decision flow and ageing" description="Decisions made in the period, their cycle time, and problems still waiting for one.">
            {ranged.decisions.length === 0
              ? <Empty message="Decision analytics will appear after you commit, defer, or decline your first customer problem." action="Review Decision Inbox" onAction={() => navigate("inbox")} />
              : <Stack space="space.150">
                <BarChart data={flow.rows} xAccessor="outcome" yAccessor="value" height={220} />
                <Inline space="space.400">
                  <Stack space="space.025"><Text size="small" color="color.text.subtle">Median time to decision</Text><Text weight="bold">{flow.medianDays === null ? "–" : `${Math.round(flow.medianDays)}d`}</Text></Stack>
                  <Stack space="space.025"><Text size="small" color="color.text.subtle">Oldest undecided problem</Text><Text weight="bold">{flow.oldestOpen === null ? "–" : `${Math.round(flow.oldestOpen)}d`}</Text></Stack>
                  <Stack space="space.025"><Text size="small" color="color.text.subtle">Needs review</Text><Text weight="bold">{String(flow.needsReview)}</Text></Stack>
                </Inline>
              </Stack>}
          </Card>
        </Box>
        <Box xcss={chartColumn}>
          <Card title="Post-ship demand" description="New feedback in the period linked to work that is currently done.">
            {postShip.length === 0
              ? <Empty message="No new feedback for shipped work was recorded in this period." action="View backlog" onAction={() => navigate("backlog")} />
              : <HorizontalBarChart data={postShip} xAccessor="reports" yAccessor="work" height={220} />}
          </Card>
        </Box>
      </Inline>
      {snapshot.feedback.length === 0 && snapshot.opportunities.length === 0 ? <EmptyState header="No customer feedback yet" description="Once reports arrive from Jira, Happy Morse analyzes them, groups them into problems and ranks them here." /> : null}
    </Stack>
  );
}
