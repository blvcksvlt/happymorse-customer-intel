import React, { useEffect, useState } from "react";
import { Box, Link, List, ListItem, Lozenge, Stack, Tab, TabList, TabPanel, Tabs, Text, xcss } from "@forge/react";
import { formatDate, formatMoney } from "./format";
import { Cell, DataTable, Section, TitleLink } from "./ui";
import type { ActivityItem, JiraRow } from "./problem-tabs";

// The tabbed card shared by a problem's page and a Jira work question's page: one tab's detail at a time,
// each tab named with its count, so the page stays short and the chat starts high.

// Tab panels lay their content out in a row, so the body has to claim the full width or tables shrink to fit.
const tabBody = xcss({ width: "100%", flexGrow: 1, minWidth: "0px", paddingBlockStart: "space.200" });

export type DetailTab = { name: string; count: number | null; content: React.ReactNode };

export function DetailTabs({ id, tabs }: { id: string; tabs: DetailTab[] }) {
  const [selected, setSelected] = useState(0);
  useEffect(() => { setSelected(0); }, [id]);
  return (
    <Section>
      <Tabs id={id} selected={Math.min(selected, tabs.length - 1)} onChange={(index: number) => setSelected(index)}>
        <TabList>
          {tabs.map((tab) => <Tab key={tab.name}>{tab.count === null ? tab.name : `${tab.name} (${tab.count})`}</Tab>)}
        </TabList>
        {tabs.map((tab) => <TabPanel key={tab.name}><Box xcss={tabBody}>{tab.content}</Box></TabPanel>)}
      </Tabs>
    </Section>
  );
}

/** One customer report, from a problem's evidence or a Jira work item's. */
export type Report = { id: string; customerName: string; company: string; feedbackText: string; occurredAt: string; arr: number | null; segment: string | null; severity: string | null };

const severityRank: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };

/** Reports grouped by company: its most serious report first, biggest customers first. */
export function customerVoices(reports: Report[]) {
  const byCompany = new Map<string, Report[]>();
  for (const item of reports) {
    const key = item.company.trim().toLowerCase();
    byCompany.set(key, [...(byCompany.get(key) ?? []), item]);
  }
  return [...byCompany.values()].map((group) => {
    const best = [...group].sort((left, right) => (severityRank[right.severity ?? ""] ?? 0) - (severityRank[left.severity ?? ""] ?? 0) || right.occurredAt.localeCompare(left.occurredAt))[0]!;
    return { best, reports: group, arr: Math.max(...group.map((item) => item.arr ?? 0)) };
  }).sort((left, right) => right.arr - left.arr
    || (severityRank[right.best.severity ?? ""] ?? 0) - (severityRank[left.best.severity ?? ""] ?? 0)
    || right.best.occurredAt.localeCompare(left.best.occurredAt));
}

export function CustomersTable({ reports, currency, notes = [] }: { reports: Report[]; currency: string | null; notes?: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const voices = customerVoices(reports);
  return (
    <Stack space="space.150">
      {notes.length > 0 ? <List type="unordered">{notes.map((line) => <ListItem key={line}><Text size="small">{line}</Text></ListItem>)}</List> : null}
      <DataTable
        head={{ cells: [
          { key: "company", content: "Company", width: 24 },
          { key: "segment", content: "Segment", width: 13 },
          { key: "arr", content: "ARR", width: 10 },
          { key: "reports", content: "Reports", width: 9 },
          { key: "said", content: "What they said", width: 44 },
        ] }}
        rows={voices.map(({ best, reports: group, arr }) => {
          const expanded = open === best.id;
          return {
            key: best.id,
            cells: [
              { key: "company", content: <Cell main={<TitleLink onClick={() => setOpen(expanded ? null : best.id)}>{best.company}</TitleLink>} sub={best.customerName} /> },
              { key: "segment", content: <Text>{best.segment ?? "–"}</Text> },
              { key: "arr", content: <Text>{formatMoney(arr, currency) || "–"}</Text> },
              { key: "reports", content: <Text>{String(group.length)}</Text> },
              { key: "said", content: expanded ? (
                <Stack space="space.100">
                  {[...group].sort((left, right) => right.occurredAt.localeCompare(left.occurredAt)).map((item) => (
                    <Stack key={item.id} space="space.025">
                      <Text>{`“${item.feedbackText}”`}</Text>
                      <Text size="small" color="color.text.subtle">{`${item.customerName} · ${formatDate(item.occurredAt)}`}</Text>
                    </Stack>
                  ))}
                </Stack>
              ) : <Text maxLines={1}>{`“${best.feedbackText}”`}</Text> },
            ],
          };
        })}
        emptyView={<Text color="color.text.subtle">No customer reports yet.</Text>}
        rowsPerPage={10}
      />
      {voices.length > 0 ? <Text size="small" color="color.text.subtle">Biggest customers first. Select a company to read everything it reported.</Text> : null}
    </Stack>
  );
}

export function JiraTable({ rows, empty }: { rows: JiraRow[]; empty: string }) {
  return (
    <DataTable
      head={{ cells: [
        { key: "key", content: "Key", width: 12 },
        { key: "title", content: "Title", width: 38 },
        { key: "status", content: "Status", width: 14 },
        { key: "progress", content: "Progress", width: 16 },
        { key: "plan", content: "Plan", width: 20 },
      ] }}
      rows={rows.map((row) => ({
        key: row.key || row.title,
        cells: [
          { key: "key", content: row.url ? <Link href={row.url} openNewTab>{row.key || "Open"}</Link> : <Text>{row.key || "–"}</Text> },
          { key: "title", content: <Text maxLines={2}>{row.title}</Text> },
          { key: "status", content: row.status ? <Lozenge>{row.status}</Lozenge> : <Text>–</Text> },
          { key: "progress", content: <Text>{row.progress ?? "–"}</Text> },
          { key: "plan", content: <Text>{row.plan ?? "–"}</Text> },
        ],
      }))}
      emptyView={<Text color="color.text.subtle">{empty}</Text>}
    />
  );
}

export function ActivityTable({ items }: { items: ActivityItem[] }) {
  return (
    <DataTable
      head={{ cells: [
        { key: "when", content: "When", width: 20 },
        { key: "what", content: "What happened", width: 80 },
      ] }}
      rows={items.map((item, index) => ({
        key: `${item.at}-${index}`,
        cells: [
          { key: "when", content: <Text>{formatDate(item.at)}</Text> },
          { key: "what", content: <Cell main={item.what} sub={item.detail} /> },
        ],
      }))}
      emptyView={<Text color="color.text.subtle">Nothing yet.</Text>}
      rowsPerPage={10}
    />
  );
}
