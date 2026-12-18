import React, { useState } from "react";
import { Box, Button, DynamicTable, EmptyState, Inline, Lozenge, SectionMessage, Select, Stack, Text, Textfield } from "@forge/react";
import { useWorkspace } from "./workspace";
import { formatDate, plainLabel, plural } from "./format";
import { PageHeader, filterBox, searchBox } from "./ui";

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
      <PageHeader kicker="Decision History" title="Decision History" description="Every product decision, why it was made, and the evidence available at the time." />
      {reviewCount > 0 ? (
        <SectionMessage appearance="warning" title={`${reviewCount} ${reviewCount === 1 ? "decision needs" : "decisions need"} another look`}>
          <Text>A reconsideration condition you recorded has now been met.</Text>
          <Inline><Button onClick={() => navigate("inbox")}>Review in the Decision Inbox</Button></Inline>
        </SectionMessage>
      ) : null}
      {snapshot.decisions.length === 0 ? (
        <EmptyState header="No decisions yet" description="Decisions you make on customer problems are recorded here with their reasons and evidence." />
      ) : (
        <Stack space="space.200">
          <Inline space="space.150" alignBlock="center" shouldWrap>
            <Box xcss={searchBox}><Textfield placeholder="Problem, rationale, or decision maker" value={query} onChange={(event) => setQuery(event.target.value)} /></Box>
            <Box xcss={filterBox}><Select options={options} value={options.find((item) => item.value === decision)} onChange={(value: { value: string } | null) => setDecision(value?.value ?? "all")} /></Box>
            <Text color="color.text.subtle">{`${filtered.length} of ${snapshot.decisions.length}`}</Text>
          </Inline>
          <DynamicTable
            head={{ cells: [
              { key: "problem", content: "Customer problem" },
              { key: "decision", content: "Decision" },
              { key: "date", content: "Date" },
              { key: "maker", content: "Decision maker" },
              { key: "evidence", content: "Evidence at the time" },
            ] }}
            rows={filtered.map((item) => ({
              key: item.id,
              cells: [
                { key: "problem", content: (
                  <Stack space="space.050">
                    <Button appearance="subtle" spacing="none" onClick={() => navigate("problems", item.mergedInto?.id ?? item.opportunityId)}>{item.opportunityTitle}</Button>
                    {item.mergedInto ? <Text size="small" color="color.text.subtle">{`Merged into ${item.mergedInto.title}`}</Text> : null}
                    {item.rationale ? <Text size="small">{item.rationale}</Text> : null}
                    {item.reconsiderationCondition ? <Text size="small" color="color.text.subtle">{`Reconsider if ${item.reconsiderationCondition}`}</Text> : null}
                    {item.needsReview ? <Text size="small" color="color.text.warning">{`Needs another look${item.reviewReason ? `: ${item.reviewReason}` : ""}`}</Text> : null}
                  </Stack>
                ) },
                { key: "decision", content: <Lozenge appearance={item.decision === "accepted" ? "success" : item.decision === "rejected" ? "default" : "moved"}>{decisionLabel[item.decision] ?? plainLabel(item.decision)}</Lozenge> },
                { key: "date", content: <Text>{formatDate(item.createdAt)}</Text> },
                { key: "maker", content: <Text>{item.decisionMakerName}</Text> },
                { key: "evidence", content: <Text>{`${plural(item.evidenceSnapshot.feedbackCount, "report")} · ${plural(item.evidenceSnapshot.affectedAccounts.length, "company")}`}</Text> },
              ],
            }))}
            rowsPerPage={25}
          />
        </Stack>
      )}
    </Stack>
  );
}
