import React, { useEffect, useMemo, useState } from "react";
import { ButtonGroup, Checkbox, Inline, Lozenge, Stack, Text, TextArea } from "@forge/react";
import type { OpportunityView, WorkspaceSnapshot } from "../../shared/contracts";
import { useWorkspace } from "./workspace";
import { formatDate, formatMoney, plainLabel, plural, revisitText } from "./format";
import { documentLabel } from "./documents";
import { InboxPage, ProblemChat, ProblemChecks } from "./inbox";
import { cardsForProblem } from "./inbox-list";
import { Btn, DataTable, PageHeader, Section, StatusLozenge, TitleLink, trendWord } from "./ui";
import { ActivityTable, CustomersTable, DetailTabs, JiraTable, type Report } from "./detail-tabs";
import { jiraRows, problemActivity } from "./problem-tabs";

// A customer problem's page, opened from the Decision Inbox. Read top to bottom: the problem, anything Happy
// Morse needs checked, one card whose tabs hold the detail (customers, documents, Jira work, activity), then
// Ask Happy Morse, the one place to act on it.

export type Choice = "accepted" | "deferred" | "rejected";

function whyNow(opportunity: OpportunityView, snapshot: WorkspaceSnapshot) {
  const reasons: string[] = [];
  if (opportunity.status === "reconsider") {
    const decision = snapshot.decisions.find((item) => item.opportunityId === opportunity.id && item.needsReview);
    reasons.push(decision?.reviewReason ?? "The condition you set on an earlier decision has been met.");
  }
  if (opportunity.trend === "growing") reasons.push(`Growing: ${opportunity.impact.recentEvidence} reports in the last two weeks, ${opportunity.impact.previousEvidence} in the two weeks before.`);
  if (opportunity.trend === "new") reasons.push("New: first reported in the last two weeks.");
  if (opportunity.trend === "cooling") reasons.push(`Quiet: no new reports for ${opportunity.impact.daysSinceLastEvidence} days.`);
  if (opportunity.supportingFeedback.some((item) => item.severity === "critical" || item.urgency === "immediate")) reasons.push("At least one customer reported it as critical or urgent.");
  if (opportunity.planningGap) reasons.push(opportunity.planningGap);
  // Linked Jira work is shown in its own section, and the numbers in At a glance, so neither is repeated here.
  return reasons;
}

function suggestedRevisit(opportunity: OpportunityView) {
  const enterprise = opportunity.supportingFeedback.filter((item) => item.segment?.toLowerCase().includes("enterprise"));
  const enterpriseCompanies = new Set(enterprise.map((item) => item.company.trim().toLowerCase())).size;
  if (enterpriseCompanies > 0) return { type: "enterprise_count" as const, threshold: enterpriseCompanies + 2, label: `when ${enterpriseCompanies + 2} enterprise customers have reported it (${enterpriseCompanies} today)` };
  const companies = opportunity.affectedAccounts.length;
  return { type: "customer_count" as const, threshold: companies + 3, label: `when ${companies + 3} companies have reported it (${companies} today)` };
}

export function DecisionPanel({ opportunity, choice, initialReason = "", onCancel, onDecided }: { opportunity: OpportunityView; choice: Choice; initialReason?: string; onCancel: () => void; onDecided: (message: string) => void }) {
  const { request, refresh } = useWorkspace();
  const revisit = suggestedRevisit(opportunity);
  const [reason, setReason] = useState(initialReason);
  const [useRevisit, setUseRevisit] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setReason(initialReason); setError(""); setUseRevisit(true); }, [choice, opportunity.id, initialReason]);
  const chips = choice === "deferred"
    ? ["Not a priority this quarter", "Need more evidence first", "Too costly for the impact right now"]
    : choice === "rejected" ? ["Not our product direction", "Too few customers affected", "Works as intended"] : [];

  async function submit() {
    setError("");
    if (choice !== "accepted" && !reason.trim()) { setError("Add a short reason. It’s saved with the decision so the team knows why."); return; }
    try {
      setBusy("decide");
      await request({
        action: "decide", opportunityId: opportunity.id, decision: choice, rationale: reason.trim(),
        reconsideration: choice === "deferred" && useRevisit ? { type: revisit.type, threshold: revisit.threshold, date: null, condition: null } : { type: "none", threshold: null, date: null, condition: null },
      });
      let message = choice === "deferred"
        ? `Saved as Not now.${useRevisit ? ` It comes back ${revisit.label.replace(/ \(.*\)$/, "")}.` : ""}`
        : choice === "rejected" ? "Declined. The reason is saved with the decision." : "Committed. A problem brief was drafted.";
      if (choice === "accepted") {
        setBusy("brief");
        try { await request({ action: "generate-artifact", opportunityId: opportunity.id, artifactType: "Opportunity Brief" }); }
        catch { message = "Committed. The brief couldn’t be drafted. Ask Happy Morse to write it."; }
      }
      await refresh();
      onDecided(message);
    } catch (reasonError) {
      setError(reasonError instanceof Error ? reasonError.message : "Could not save the decision");
    } finally { setBusy(""); }
  }

  return (
    <Stack space="space.200">
        <Text>{choice === "accepted" ? "Commit records the decision with today’s customer evidence and drafts a problem brief. You can then write a PRD and create the Jira work."
          : choice === "deferred" ? "Not now keeps the evidence and brings this back automatically when things change."
            : "Decline records why, so the team doesn’t reopen it without new evidence."}</Text>
        {chips.length > 0 ? <ButtonGroup>{chips.map((chip) => <Btn key={chip} appearance={reason === chip ? "primary" : "default"} spacing="compact" onClick={() => setReason(chip)}>{chip}</Btn>)}</ButtonGroup> : null}
        <Stack space="space.050">
          <Text weight="semibold">{choice === "accepted" ? "Note for the team (optional)" : "Reason (required)"}</Text>
          <TextArea value={reason} minimumRows={2} onChange={(event) => setReason(event.target.value)} />
        </Stack>
        {choice === "deferred" ? <Checkbox label={`Bring it back ${revisit.label}`} isChecked={useRevisit} onChange={(event) => setUseRevisit(Boolean(event.target.checked))} /> : null}
        {error ? <Text color="color.text.danger">{error}</Text> : null}
        <Inline space="space.100" alignInline="end">
          <Btn appearance="subtle" isDisabled={Boolean(busy)} onClick={onCancel}>Cancel</Btn>
          <Btn appearance="primary" isDisabled={Boolean(busy)} onClick={() => { void submit(); }}>
            {busy === "brief" ? "Drafting the brief…" : busy ? "Saving…" : choice === "accepted" ? "Commit" : choice === "deferred" ? "Save as Not now" : "Decline"}
          </Btn>
        </Inline>
    </Stack>
  );
}


export const choiceTitle = (choice: Choice, title: string) => choice === "accepted" ? `Commit to “${title}”` : choice === "deferred" ? `Not now: “${title}”` : `Decline “${title}”`;

export function ProblemDetail({ opportunity }: { opportunity: OpportunityView }) {
  const { snapshot, navigate, user } = useWorkspace();
  const reasons = whyNow(opportunity, snapshot);
  const decision = opportunity.latestDecision;
  const trend = trendWord(opportunity.trend);
  const { question, checks } = cardsForProblem(opportunity.id, snapshot.decisionCards);
  const documents = snapshot.artifacts.filter((item) => item.opportunityId === opportunity.id).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const jira = jiraRows(opportunity);
  const activity = problemActivity(opportunity, snapshot.decisions, documents, documentLabel);
  const reports: Report[] = opportunity.supportingFeedback.map((item) => ({ ...item, arr: item.arr ?? null, segment: item.segment ?? null, severity: item.severity ?? null }));

  const decisionRecord = decision ? (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <StatusLozenge status={decision.decision} />
        <Text size="small" color="color.text.subtle">{`by ${decision.decisionMakerName} on ${formatDate(decision.createdAt)}`}</Text>
      </Inline>
      {decision.rationale ? <Text>{decision.rationale}</Text> : null}
      {revisitText(decision.reconsiderationCondition) ? <Text size="small" color="color.text.subtle">{`Revisit: ${revisitText(decision.reconsiderationCondition)}`}</Text> : null}
    </Stack>
  ) : null;

  const documentTable = (
    <DataTable
      head={{ cells: [
        { key: "document", content: "Document", width: 40 },
        { key: "version", content: "Version", width: 15 },
        { key: "status", content: "Status", width: 20 },
        { key: "updated", content: "Updated", width: 25 },
      ] }}
      rows={documents.map((item) => ({
        key: item.id,
        cells: [
          { key: "document", content: <TitleLink onClick={() => navigate("artifacts", item.id)}>{documentLabel(item.type)}</TitleLink> },
          { key: "version", content: <Text>{String(item.currentVersion)}</Text> },
          { key: "status", content: <Text>{plainLabel(item.status)}</Text> },
          { key: "updated", content: <Text>{formatDate(item.updatedAt)}</Text> },
        ],
      }))}
      emptyView={<Text color="color.text.subtle">No documents yet. Ask Happy Morse to write one.</Text>}
      rowsPerPage={10}
    />
  );

  return (
    <Stack space="space.300">
      <PageHeader
        back={{ label: "Back to Decision Inbox", onClick: () => navigate("inbox") }}
        meta={<><StatusLozenge status={opportunity.status} />{question?.badge ? <Lozenge appearance="inprogress">{question.badge}</Lozenge> : trend ? <Lozenge>{trend}</Lozenge> : null}</>}
        title={opportunity.title}
        description={opportunity.problemStatement || opportunity.headline}
      />

      {user.admin ? <ProblemChecks opportunity={opportunity} checks={checks} /> : null}

      <DetailTabs id={`problem-${opportunity.id}`} tabs={[
        { name: "Customers", count: new Set(reports.map((item) => item.company.trim().toLowerCase())).size, content: <CustomersTable reports={reports} currency={opportunity.currency} notes={reasons} /> },
        { name: "Documents", count: documents.length, content: documentTable },
        { name: "Jira work", count: jira.length, content: <JiraTable rows={jira} empty="No Jira work yet. Once you commit, ask Happy Morse to create it." /> },
        { name: "Activity", count: null, content: <ActivityTable items={activity} /> },
      ]} />

      {user.admin && opportunity.status !== "merged"
        ? <ProblemChat opportunity={opportunity} card={question} preface={decisionRecord} />
        : <Section title="Decision">{decisionRecord ?? <Text color="color.text.subtle">No decision yet. A Jira administrator can commit, defer or decline this problem.</Text>}</Section>}
    </Stack>
  );
}

/** Customer Problems now live in the Decision Inbox: old links open it, or the problem's page. */
export function ProblemsPage({ selectedId }: { selectedId?: string }) {
  return <InboxPage selectedId={selectedId} />;
}
