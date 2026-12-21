import React, { useMemo, useState } from "react";
import { Box, DatePicker, EmptyState, Heading, HorizontalStackBarChart, Inline, Label, LineChart, Pressable, Select, SectionMessage, Stack, Text, xcss } from "@forge/react";
import { useWorkspace } from "./workspace";
import { allReports, buckets, changeText, compareCompanies, compareRange, dayValue, demandRows, growingProblems, growthRows, rangeFor, rangeOptions, type RangeKey } from "./analytics";
import { plural } from "./format";
import { Btn, PageHeader, Section, TitleLink, WorkspaceStatusNotice, filterBox } from "./home-ui";

// Home: what needs a decision, and how customer demand changed over the chosen dates, compared with
// the same number of days just before. Charts are Atlassian charts.

const kpi = xcss({ padding: "space.200", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border", backgroundColor: "elevation.surface", minWidth: "220px", flexGrow: 1 });
const dateBox = xcss({ width: "160px" });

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

export function HomePage() {
  const { snapshot, request, refresh, navigate, user } = useWorkspace();
  const [rangeKey, setRangeKey] = useState<RangeKey>("30d");
  const [from, setFrom] = useState(() => dayValue(Date.now() - 13 * 86_400_000));
  const [to, setTo] = useState(() => dayValue(Date.now()));
  const range = useMemo(() => rangeFor(rangeKey, new Date(), { from, to }), [rangeKey, from, to]);
  const periods = useMemo(() => range ? buckets(range) : [], [range]);
  const reports = useMemo(() => allReports(snapshot), [snapshot]);
  const demand = useMemo(() => demandRows(reports, periods), [reports, periods]);
  const growing = useMemo(() => range ? growingProblems(snapshot.opportunities, range) : [], [snapshot, range]);
  const growth = useMemo(() => growthRows(growing.slice(0, 6)), [growing]);
  const newReports = range ? compareRange(reports.map((item) => item.occurredAt), range) : null;
  const companies = range ? compareCompanies(reports, range) : null;
  const hasDemand = demand.some((row) => row.value > 0);
  const setupNeeded = snapshot.feedback.length === 0 || snapshot.productContext.length === 0;
  const during = range ? (rangeKey === "custom" ? `from ${range.label}` : `in ${range.label}`) : "";
  const today = dayValue(Date.now());

  const kpis = [
    { label: "Needs your decision", value: String(snapshot.decisionCards.length), note: snapshot.decisionCards.length === 0 ? "Nothing waiting" : "Open questions in the inbox", route: "inbox" as const },
    { label: "New reports", value: newReports ? String(newReports.recent) : "–", note: newReports ? changeText(newReports.change, newReports.previous) : "Choose a date range", route: "feedback" as const },
    { label: "Companies reporting", value: companies ? String(companies.recent) : "–", note: companies ? changeText(companies.change, companies.previous) : "Choose a date range", route: "feedback" as const },
    { label: "Growing problems", value: range ? String(growing.length) : "–", note: "More companies than the period before", route: "problems" as const },
  ];

  return (
    <Stack space="space.300">
      <PageHeader title="Home" description={`${greeting()}, ${user.name.split(" ")[0]}. What needs your decision, and how customer demand is changing.`} />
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
      <Inline spread="space-between" alignBlock="end" shouldWrap space="space.200">
        <Stack space="space.050">
          <Heading size="medium">Trends</Heading>
          <Text size="small" color="color.text.subtle">{range ? `Customer demand ${during}, compared with the same number of days before.` : "Choose a start and end date."}</Text>
        </Stack>
        <Inline space="space.100" alignBlock="end">
          {rangeKey === "custom" ? <>
            <Box xcss={dateBox}><Stack space="space.050"><Label labelFor="home-from">From</Label><DatePicker id="home-from" value={from} maxDate={to || today} onChange={(value: string) => setFrom(value)} /></Stack></Box>
            <Box xcss={dateBox}><Stack space="space.050"><Label labelFor="home-to">To</Label><DatePicker id="home-to" value={to} minDate={from} maxDate={today} onChange={(value: string) => setTo(value)} /></Stack></Box>
          </> : null}
          <Box xcss={filterBox}>
            <Stack space="space.050">
              <Label labelFor="home-range">Date range</Label>
              <Select inputId="home-range" options={rangeOptions} value={rangeOptions.find((item) => item.value === rangeKey)} onChange={(value: { value: RangeKey } | null) => setRangeKey(value?.value ?? "30d")} />
            </Stack>
          </Box>
        </Inline>
      </Inline>

      <Section title="Customer demand" description="How many customer reports arrived each day, and how many different companies sent them. When companies rise with reports, the demand is spreading, not one loud customer.">
        {hasDemand
          ? <LineChart data={demand} xAccessor="period" yAccessor="value" colorAccessor="series" height={260} />
          : <Empty message={range ? `No customer reports ${during}.` : "Choose a date range to see demand."} action="View feedback" onAction={() => navigate("feedback")} />}
      </Section>

      <Section title="Growing problems" description="Problems more companies reported than in the period before. Each bar is the companies reporting it now: new ones, and ones that also reported it before.">
        {growing.length === 0
          ? <Empty message={range ? `No problem grew ${during}.` : "Choose a date range to see growing problems."} action="View problems" onAction={() => navigate("problems")} />
          : <Stack space="space.150">
            <HorizontalStackBarChart data={growth} xAccessor="problem" yAccessor="companies" colorAccessor="kind" height={Math.max(160, growing.slice(0, 6).length * 56 + 80)} />
            {growing.slice(0, 6).map((item) => (
              <Inline key={item.id} space="space.100" alignBlock="center" spread="space-between">
                <TitleLink onClick={() => navigate("problems", item.id)}>{item.title}</TitleLink>
                <Text size="small" color="color.text.subtle">{`${plural(item.recent, "company", "companies")}, was ${item.previous}`}</Text>
              </Inline>
            ))}
          </Stack>}
      </Section>
      {snapshot.feedback.length === 0 && snapshot.opportunities.length === 0 ? <EmptyState header="No customer feedback yet" description="Once reports arrive from Jira, Happy Morse analyzes them, groups them into problems and shows how demand changes here." /> : null}
    </Stack>
  );
}
