import React, { useState } from "react";
import { Box, Button, DynamicTable, EmptyState, Inline, Lozenge, SectionMessage, Select, Stack, Text, Textfield } from "@forge/react";
import { useWorkspace } from "./workspace";
import { formatDate, plainLabel, plural, revisitText } from "./format";
import { Cell, PageHeader, Section, StatusLozenge, TitleLink, Toolbar, filterBox, searchBox } from "./ui";

// Decision History: every product decision, why it was made, and the evidence available at the time.

const decisionLabel: Record<string, string> = { accepted: "Committed", deferred: "Not now", rejected: "Declined" };

export function HistoryPage() {
  const { snapshot, navigate } = useWorkspace();
  const [query, setQuery] = useState("");
  const [decision, setDecision] = useState("all");
  const reviewCount = snapshot.decisions.filter((item) => item.needsReview).length;
  const options = [{ label: "All decisions", value: "all" }, ...[...new Set(snapshot.decisions.map((item) => item.decision))].sort().map((value) => ({ label: decisionLabel[value] ?? plainLabel(value), value }))];
  const search = query.trim().toLowerCase();
  const filtered = snapshot.decisions.filter((item) => (decision === "all" || item.decision === decision)
    && (!search || [item.opportunityTitle, item.rationale, item.decisionMakerName].some((value) => value.toLowerCase().includes(search))));
  return (
    <Stack space="space.300">
      <PageHeader title="Decision History" description="Every product decision, why it was made, and the customer evidence at the time." />
      {reviewCount > 0 ? (
        <SectionMessage appearance="warning" title={`${reviewCount} ${reviewCount === 1 ? "decision needs" : "decisions need"} another look`}>
          <Text>A condition you set when deciding has now been met.</Text>
          <Inline><Button onClick={() => navigate("inbox")}>Review in the Decision Inbox</Button></Inline>
        </SectionMessage>
      ) : null}
      {snapshot.decisions.length === 0 ? (
        <EmptyState header="No decisions yet" description="Decisions you make on customer problems are recorded here with their reasons and evidence." />
      ) : (
        <Section>
          <Toolbar count={`${filtered.length} of ${snapshot.decisions.length}`}>
            <Box xcss={searchBox}><Textfield placeholder="Search problems, reasons or people" value={query} onChange={(event) => setQuery(event.target.value)} /></Box>
            <Box xcss={filterBox}><Select options={options} value={options.find((item) => item.value === decision)} onChange={(value: { value: string } | null) => setDecision(value?.value ?? "all")} /></Box>
          </Toolbar>
          <DynamicTable
            head={{ cells: [
              { key: "problem", content: "Customer problem", width: 34 },
              { key: "decision", content: "Decision", width: 12 },
              { key: "why", content: "Why", width: 28 },
              { key: "by", content: "Decided by", width: 14 },
              { key: "evidence", content: "Evidence then", width: 12 },
            ] }}
            rows={filtered.map((item) => ({
              key: item.id,
              cells: [
                { key: "problem", content: <Cell main={<TitleLink onClick={() => navigate("problems", item.mergedInto?.id ?? item.opportunityId)}>{item.opportunityTitle}</TitleLink>} sub={item.mergedInto ? `Combined into ${item.mergedInto.title}` : null} /> },
                { key: "decision", content: <Stack space="space.050"><StatusLozenge status={item.decision} />{item.needsReview ? <Lozenge appearance="inprogress">Revisit</Lozenge> : null}</Stack> },
                { key: "why", content: <Cell main={<Text maxLines={3}>{item.rationale || "No reason given"}</Text>} sub={revisitText(item.reconsiderationCondition) ? `Revisit: ${revisitText(item.reconsiderationCondition)}` : null} /> },
                { key: "by", content: <Cell main={item.decisionMakerName} sub={formatDate(item.createdAt)} /> },
                { key: "evidence", content: <Cell main={plural(item.evidenceSnapshot.feedbackCount, "report")} sub={plural(item.evidenceSnapshot.affectedAccounts.length, "company", "companies")} /> },
              ],
            }))}
            emptyView={<Text color="color.text.subtle">No decisions match your search.</Text>}
            rowsPerPage={25}
          />
        </Section>
      )}
    </Stack>
  );
}
