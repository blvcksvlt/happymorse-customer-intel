import React, { useMemo, useState } from "react";
import { BarChart, Box, DatePicker, EmptyState, Heading, HorizontalBarChart, Inline, Label, Link, Lozenge, Pressable, Select, SectionMessage, Stack, Text, xcss } from "@forge/react";
import { useWorkspace } from "./workspace";
import {
  accountsAtRisk, allReports, areaRows, changeText, compareCompanies, compareRange, dayValue, daysToDecision, decisionsToRevisit, demandByPlan,
  planLabels, rangeFor, rangeOptions, reportedAfterDone, revenueReporting, segmentRows, seriousness, shippedIn, topProblems, unplannedDemand, urgentReports,
  type PlanState, type RangeKey,
} from "./analytics";
import { formatDate, formatMoney, plural, revisitText, shorten } from "./format";
import { DetailTabs } from "./detail-tabs";
import { Btn, Cell, DataTable, Facts, PageHeader, Section, TitleLink, WorkspaceStatusNotice, filterBox } from "./ui";

// Home answers four questions, top to bottom, for the date range in the header:
//   1. How are we doing? Five numbers a manager reads in seconds.
//   2. What should we work on? Problems, serious reports and unhappy accounts, for the people doing the work.
//   3. Where is demand going? Demand against the plan, by product area, and by segment.
//   4. Did we close the loop? What shipped, what customers still report, and decisions that are due.

const kpi = xcss({ padding: "space.200", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border", backgroundColor: "elevation.surface", minWidth: "180px", flexGrow: 1 });
const dateBox = xcss({ width: "160px" });

const planLook: Record<PlanState, "default" | "inprogress" | "success" | "moved"> = {
  not_planned: "default", not_now: "moved", planned: "default", in_progress: "inprogress", shipped: "success",
};

function PlanLozenge({ state }: { state: PlanState }) {
  return <Lozenge appearance={planLook[state]}>{planLabels[state]}</Lozenge>;
}

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function Empty({ message }: { message: string }) {
  return <Text color="color.text.subtle">{message}</Text>;
}

export function HomePage() {
  const { snapshot, request, refresh, navigate, user } = useWorkspace();
  const [rangeKey, setRangeKey] = useState<RangeKey>("30d");
  const [from, setFrom] = useState(() => dayValue(Date.now() - 13 * 86_400_000));
  const [to, setTo] = useState(() => dayValue(Date.now()));
  const range = useMemo(() => rangeFor(rangeKey, new Date(), { from, to }), [rangeKey, from, to]);
  const reports = useMemo(() => allReports(snapshot), [snapshot]);
  const today = dayValue(Date.now());
  const during = range ? (rangeKey === "custom" ? `from ${range.label}` : `in ${range.label}`) : "";

  const data = useMemo(() => range ? {
    newReports: compareRange(reports.map((item) => item.occurredAt), range),
    companies: compareCompanies(reports, range),
    revenue: revenueReporting(snapshot.feedback, range),
    unplanned: unplannedDemand(snapshot, range),
    problems: topProblems(snapshot, range),
    urgent: urgentReports(snapshot.feedback, range),
    atRisk: accountsAtRisk(snapshot.feedback, range),
    byPlan: demandByPlan(snapshot, range),
    areas: areaRows(snapshot.feedback, range),
    segments: segmentRows(snapshot.feedback, range),
    shipped: shippedIn(snapshot, range),
    decided: daysToDecision(snapshot.decisions, snapshot.opportunities, range),
  } : null, [snapshot, reports, range]);
  const stillReported = useMemo(() => reportedAfterDone(snapshot.productContext), [snapshot]);
  const revisit = useMemo(() => decisionsToRevisit(snapshot.decisions), [snapshot]);
  const setupNeeded = snapshot.feedback.length === 0 || snapshot.productContext.length === 0;

  const kpis = [
    { label: "Needs your decision", value: String(snapshot.decisionCards.length), note: snapshot.decisionCards.length === 0 ? "Nothing waiting" : "Open questions in the inbox", route: "inbox" as const },
    { label: "New reports", value: data ? String(data.newReports.recent) : "–", note: data ? changeText(data.newReports.change, data.newReports.previous) : "Choose a date range", route: "feedback" as const },
    { label: "Companies reporting", value: data ? String(data.companies.recent) : "–", note: data ? changeText(data.companies.change, data.companies.previous) : "Choose a date range", route: "feedback" as const },
    {
      label: "Revenue asking for fixes",
      value: data?.revenue ? formatMoney(data.revenue.recent, data.revenue.currency) || "$0" : "–",
      note: !data ? "Choose a date range" : data.revenue ? changeText(data.revenue.change, data.revenue.previous) : "Add ARR to your customer data",
      route: "feedback" as const,
    },
    {
      label: "Demand with no plan",
      value: data?.unplanned.share !== null && data?.unplanned.share !== undefined ? `${data.unplanned.share}%` : "–",
      note: !data ? "Choose a date range" : data.unplanned.total ? `${data.unplanned.unplanned} of ${plural(data.unplanned.total, "report")} have no Jira work or decision` : "No grouped reports in this period",
      route: "inbox" as const,
    },
  ];

  const rangePicker = (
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
  );

  const problemTable = (
    <DataTable
      head={{ cells: [
        { key: "problem", content: "Problem", width: 44 },
        { key: "companies", content: "Companies", width: 16 },
        { key: "arr", content: "ARR", width: 12 },
        { key: "trend", content: "Trend", width: 12 },
        { key: "jira", content: "In Jira", width: 16 },
      ] }}
      rows={(data?.problems ?? []).map((item) => ({
        key: item.id,
        cells: [
          { key: "problem", content: <TitleLink onClick={() => navigate("inbox", item.id)}>{item.title}</TitleLink> },
          { key: "companies", content: <Cell main={String(item.companies)} sub={`was ${item.previous}`} /> },
          { key: "arr", content: <Text>{formatMoney(item.arr, item.currency) || "–"}</Text> },
          { key: "trend", content: <Text>{item.trend}</Text> },
          { key: "jira", content: <PlanLozenge state={item.plan} /> },
        ],
      }))}
      emptyView={<Empty message={range ? `No problems were reported ${during}.` : "Choose a date range."} />}
      rowsPerPage={8}
    />
  );

  const urgentTable = (
    <DataTable
      head={{ cells: [
        { key: "report", content: "Report", width: 46 },
        { key: "company", content: "Company", width: 22 },
        { key: "how", content: "How serious", width: 16 },
        { key: "when", content: "Reported", width: 16 },
      ] }}
      rows={(data?.urgent ?? []).map((item) => ({
        key: item.id,
        cells: [
          { key: "report", content: <TitleLink onClick={() => navigate("feedback", item.id)}>{shorten(item.feedbackText, 110)}</TitleLink> },
          { key: "company", content: <Cell main={item.company || "–"} sub={formatMoney(item.account?.arr, item.account?.currency) || null} /> },
          { key: "how", content: <Text>{seriousness(item)}</Text> },
          { key: "when", content: <Text>{formatDate(item.occurredAt)}</Text> },
        ],
      }))}
      emptyView={<Empty message={range ? `No serious or urgent reports ${during}.` : "Choose a date range."} />}
      rowsPerPage={5}
    />
  );

  const riskTable = (
    <DataTable
      head={{ cells: [
        { key: "company", content: "Company", width: 26 },
        { key: "negative", content: "Unhappy reports", width: 16 },
        { key: "arr", content: "ARR", width: 12 },
        { key: "about", content: "About", width: 46 },
      ] }}
      rows={(data?.atRisk ?? []).map((item) => ({
        key: item.key,
        cells: [
          { key: "company", content: <Cell main={<TitleLink onClick={() => navigate("feedback", item.latestId)}>{item.company}</TitleLink>} sub={item.segment} /> },
          { key: "negative", content: <Text>{String(item.negative)}</Text> },
          { key: "arr", content: <Text>{formatMoney(item.arr, item.currency) || "–"}</Text> },
          { key: "about", content: <Text maxLines={2}>{item.problems.length ? item.problems.join(", ") : "Not grouped into a problem yet"}</Text> },
        ],
      }))}
      emptyView={<Empty message={range ? `No company sent two or more unhappy reports ${during}.` : "Choose a date range."} />}
      rowsPerPage={5}
    />
  );

  const shippedTable = (
    <DataTable
      head={{ cells: [
        { key: "problem", content: "Problem", width: 46 },
        { key: "work", content: "Jira work", width: 18 },
        { key: "shipped", content: "Shipped", width: 16 },
        { key: "tell", content: "Companies to tell", width: 20 },
      ] }}
      rows={(data?.shipped ?? []).map((item) => ({
        key: item.id,
        cells: [
          { key: "problem", content: <TitleLink onClick={() => navigate("inbox", item.id)}>{item.title}</TitleLink> },
          { key: "work", content: item.work?.url ? <Link href={item.work.url} openNewTab>{item.work.identifier || "Open"}</Link> : <Text>{item.work?.identifier || "–"}</Text> },
          { key: "shipped", content: <Text>{formatDate(item.shippedAt)}</Text> },
          { key: "tell", content: <Text>{String(item.companies)}</Text> },
        ],
      }))}
      emptyView={<Empty message={range ? `Nothing customers asked for shipped ${during}.` : "Choose a date range."} />}
      rowsPerPage={5}
    />
  );

  const afterDoneTable = (
    <DataTable
      head={{ cells: [
        { key: "work", content: "Jira work", width: 56 },
        { key: "status", content: "Status", width: 18 },
        { key: "since", content: "Reports since done", width: 26 },
      ] }}
      rows={stillReported.map((item) => ({
        key: item.id,
        cells: [
          { key: "work", content: <Cell main={<TitleLink onClick={() => navigate("backlog", item.id)}>{item.title}</TitleLink>} sub={item.externalId} /> },
          { key: "status", content: <Lozenge>{item.status}</Lozenge> },
          { key: "since", content: <Text>{String(item.demand.newDemandSinceCompletion)}</Text> },
        ],
      }))}
      emptyView={<Empty message="No finished work is still being reported." />}
      rowsPerPage={5}
    />
  );

  const revisitTable = (
    <DataTable
      head={{ cells: [
        { key: "problem", content: "Problem", width: 40 },
        { key: "decided", content: "Decided", width: 20 },
        { key: "why", content: "Why now", width: 40 },
      ] }}
      rows={revisit.map((item) => ({
        key: item.id,
        cells: [
          { key: "problem", content: <TitleLink onClick={() => navigate("inbox", item.opportunityId)}>{item.opportunityTitle}</TitleLink> },
          { key: "decided", content: <Cell main={formatDate(item.createdAt)} sub={item.decisionMakerName} /> },
          { key: "why", content: <Text maxLines={2}>{item.reviewReason || revisitText(item.reconsiderationCondition) || "Its revisit condition was met."}</Text> },
        ],
      }))}
      emptyView={<Empty message="No decision is due for another look." />}
      rowsPerPage={5}
    />
  );

  const loopFacts = [
    { label: "Shipped", value: data ? String(data.shipped.length) : "–" },
    { label: "Companies to tell", value: data ? String(data.shipped.reduce((sum, item) => sum + item.companies, 0)) : "–" },
    { label: "Median time to decision", value: data?.decided.median !== null && data?.decided.median !== undefined ? plural(Math.round(data.decided.median), "day") : "–" },
    { label: "Decisions to revisit", value: String(revisit.length) },
  ];

  const hasPlanDemand = Boolean(data?.byPlan.some((row) => row.companies > 0));

  return (
    <Stack space="space.400">
      <PageHeader
        title="Home"
        description={`${greeting()}, ${user.name.split(" ")[0]}. ${range ? `Everything below covers ${range.label}, compared with the same number of days before.` : "Choose a start and end date."}`}
        actions={rangePicker}
      />
      <WorkspaceStatusNotice snapshot={snapshot} request={request} onRefresh={refresh} />
      {setupNeeded ? (
        <SectionMessage appearance="discovery" title="Finish setting up Happy Morse">
          <Stack space="space.100">
            <Text>{snapshot.feedback.length === 0 ? "Bring in customer feedback from Settings, or import a CSV in Customer Feedback." : "✓ Customer feedback is coming in."}</Text>
            <Text>{snapshot.productContext.length === 0 ? "Sync your Jira work, so feedback is matched to what your team is building." : "✓ Your Jira work is synced."}</Text>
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

      <Section title="What to work on" description="The problems customers raised, the most serious reports, and the companies that are unhappy.">
        <DetailTabs id="home-work" tabs={[
          { name: "Top problems", count: data?.problems.length ?? 0, content: problemTable },
          { name: "Serious reports", count: data?.urgent.length ?? 0, content: urgentTable },
          { name: "Unhappy accounts", count: data?.atRisk.length ?? 0, content: riskTable },
        ]} />
      </Section>

      <Section title="Demand vs plan" description="Companies that reported a problem, by where that problem stands in Jira.">
        {hasPlanDemand
          ? <HorizontalBarChart data={data!.byPlan} xAccessor="state" yAccessor="companies" height={260} hideMenu />
          : <Empty message={range ? `No reports ${during} are grouped into problems yet.` : "Choose a date range."} />}
      </Section>

      <Section title="Problems by product area" description="Reports in each product area, next to the period before. A taller bar this period means the area is heating up.">
        {data && data.areas.length > 0
          ? <BarChart data={data.areas} xAccessor="area" yAccessor="reports" colorAccessor="period" height={280} hideMenu />
          : <Empty message={range ? `No reports ${during} have a product area yet.` : "Choose a date range."} />}
      </Section>

      <Section title="Who is asking" description="Companies that reported something, by customer segment.">
        {data && data.segments.length > 0
          ? <HorizontalBarChart data={data.segments} xAccessor="segment" yAccessor="companies" height={Math.max(160, data.segments.length * 44 + 60)} hideMenu />
          : <Empty message={range ? "Add a Segment or Plan column when you import customers to see this." : "Choose a date range."} />}
      </Section>

      <Section title="Closing the loop" description="What shipped for customers, fixes they still report, and decisions that are due for another look.">
        <Facts items={loopFacts} />
        <DetailTabs id="home-loop" tabs={[
          { name: "Shipped", count: data?.shipped.length ?? 0, content: shippedTable },
          { name: "Still reported after shipping", count: stillReported.length, content: afterDoneTable },
          { name: "Decisions to revisit", count: revisit.length, content: revisitTable },
        ]} />
      </Section>

      {snapshot.feedback.length === 0 && snapshot.opportunities.length === 0 ? <EmptyState header="No customer feedback yet" description="Once reports arrive from Jira, Happy Morse analyzes them, groups them into problems and shows what is changing here." /> : null}
    </Stack>
  );
}
