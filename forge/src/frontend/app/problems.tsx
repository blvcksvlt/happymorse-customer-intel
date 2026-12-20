import React, { useEffect, useMemo, useState } from "react";
import { Box, ButtonGroup, Checkbox, Inline, Link, List, ListItem, Lozenge, Stack, Tab, TabList, TabPanel, Tabs, Text, TextArea, xcss } from "@forge/react";
import type { OpportunityView, WorkspaceSnapshot } from "../../shared/contracts";
import { useWorkspace } from "./workspace";
import { formatDate, formatMoney, plainLabel, plural, revisitText } from "./format";
import { documentLabel } from "./documents";
import { InboxPage, ProblemChat, ProblemChecks } from "./inbox";
import { cardsForProblem } from "./inbox-list";
import { Btn, Cell, DataTable, PageHeader, Section, StatusLozenge, TitleLink, trendWord } from "./ui";
import { jiraRows, problemActivity } from "./problem-tabs";

// A customer problem's page, opened from the Decision Inbox. Read top to bottom: the problem with a one-line
// summary of everything about it, anything Happy Morse needs checked, one card whose tabs hold the detail
// (customers, documents, Jira work, activity), then Ask Happy Morse, the one place to act on it.

const severityRank: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };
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

function customerVoices(opportunity: OpportunityView) {
  const byCompany = new Map<string, OpportunityView["supportingFeedback"]>();
  for (const item of opportunity.supportingFeedback) {
    const key = item.company.trim().toLowerCase();
    byCompany.set(key, [...(byCompany.get(key) ?? []), item]);
  }
  return [...byCompany.values()].map((reports) => {
    const best = [...reports].sort((left, right) => (severityRank[right.severity ?? ""] ?? 0) - (severityRank[left.severity ?? ""] ?? 0) || right.occurredAt.localeCompare(left.occurredAt))[0]!;
    return { best, reports, arr: Math.max(...reports.map((item) => item.arr ?? 0)) };
  }).sort((left, right) => right.arr - left.arr
    || (severityRank[right.best.severity ?? ""] ?? 0) - (severityRank[left.best.severity ?? ""] ?? 0)
    || right.best.occurredAt.localeCompare(left.best.occurredAt));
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

// Tab panels lay their content out in a row, so the body has to claim the full width or tables shrink to fit.
const tabBody = xcss({ width: "100%", flexGrow: 1, minWidth: "0px", paddingBlockStart: "space.200" });

export const choiceTitle = (choice: Choice, title: string) => choice === "accepted" ? `Commit to “${title}”` : choice === "deferred" ? `Not now: “${title}”` : `Decline “${title}”`;

const tabNames = ["Customers", "Documents", "Jira work", "Activity"] as const;
type TabName = typeof tabNames[number];

export function ProblemDetail({ opportunity }: { opportunity: OpportunityView }) {
  const { snapshot, navigate, user } = useWorkspace();
  const [tab, setTab] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { setTab(0); setOpen(null); }, [opportunity.id]);
  const voices = useMemo(() => customerVoices(opportunity), [opportunity]);
  const reasons = whyNow(opportunity, snapshot);
  const decision = opportunity.latestDecision;
  const trend = trendWord(opportunity.trend);
  const { question, checks } = cardsForProblem(opportunity.id, snapshot.decisionCards);
  const documents = snapshot.artifacts.filter((item) => item.opportunityId === opportunity.id).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const jira = jiraRows(opportunity);
  const activity = problemActivity(opportunity, snapshot.decisions, documents, documentLabel);
  const arr = formatMoney(opportunity.totalArr, opportunity.currency);
  const show = (name: TabName) => setTab(tabNames.indexOf(name));

  // The whole picture in one line, always shown. Each part opens the tab with its detail.
  const summary: Array<{ label: string; tab: TabName }> = [
    { label: `${plural(opportunity.affectedAccounts.length, "company", "companies")}${arr ? ` · ${arr} ARR` : ""} · ${plural(opportunity.feedbackCount, "report")}`, tab: "Customers" },
    ...(documents.length ? [{ label: plural(documents.length, "document"), tab: "Documents" as const }] : []),
    ...jira.map((row) => ({ label: [row.key || row.title, row.status, row.progress].filter(Boolean).join(" · "), tab: "Jira work" as const })),
    ...(activity[0] ? [{ label: `Last activity ${formatDate(activity[0].at)}`, tab: "Activity" as const }] : []),
  ];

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

  const customers = (
    <Stack space="space.150">
      {reasons.length > 0 ? <List type="unordered">{reasons.map((line) => <ListItem key={line}><Text size="small">{line}</Text></ListItem>)}</List> : null}
      <DataTable
        head={{ cells: [
          { key: "company", content: "Company", width: 24 },
          { key: "segment", content: "Segment", width: 13 },
          { key: "arr", content: "ARR", width: 10 },
          { key: "reports", content: "Reports", width: 9 },
          { key: "said", content: "What they said", width: 44 },
        ] }}
        rows={voices.map(({ best, reports, arr: companyArr }) => {
          const expanded = open === best.id;
          return {
            key: best.id,
            cells: [
              { key: "company", content: <Cell main={<TitleLink onClick={() => setOpen(expanded ? null : best.id)}>{best.company}</TitleLink>} sub={best.customerName} /> },
              { key: "segment", content: <Text>{best.segment ?? "–"}</Text> },
              { key: "arr", content: <Text>{formatMoney(companyArr, opportunity.currency) || "–"}</Text> },
              { key: "reports", content: <Text>{String(reports.length)}</Text> },
              { key: "said", content: expanded ? (
                <Stack space="space.100">
                  {[...reports].sort((left, right) => right.occurredAt.localeCompare(left.occurredAt)).map((item) => (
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
        rowsPerPage={10}
      />
      <Text size="small" color="color.text.subtle">Biggest customers first. Select a company to read everything it reported.</Text>
    </Stack>
  );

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

  const jiraTable = (
    <DataTable
      head={{ cells: [
        { key: "key", content: "Key", width: 12 },
        { key: "title", content: "Title", width: 38 },
        { key: "status", content: "Status", width: 14 },
        { key: "progress", content: "Progress", width: 16 },
        { key: "plan", content: "Plan", width: 20 },
      ] }}
      rows={jira.map((row) => ({
        key: row.key || row.title,
        cells: [
          { key: "key", content: row.url ? <Link href={row.url} openNewTab>{row.key || "Open"}</Link> : <Text>{row.key || "–"}</Text> },
          { key: "title", content: <Text maxLines={2}>{row.title}</Text> },
          { key: "status", content: row.status ? <Lozenge>{row.status}</Lozenge> : <Text>–</Text> },
          { key: "progress", content: <Text>{row.progress ?? "–"}</Text> },
          { key: "plan", content: <Text>{row.plan ?? "–"}</Text> },
        ],
      }))}
      emptyView={<Text color="color.text.subtle">No Jira work yet. Once you commit, ask Happy Morse to create it.</Text>}
    />
  );

  const activityTable = (
    <DataTable
      head={{ cells: [
        { key: "when", content: "When", width: 20 },
        { key: "what", content: "What happened", width: 80 },
      ] }}
      rows={activity.map((item, index) => ({
        key: `${item.at}-${index}`,
        cells: [
          { key: "when", content: <Text>{formatDate(item.at)}</Text> },
          { key: "what", content: <Cell main={item.what} sub={item.detail} /> },
        ],
      }))}
      rowsPerPage={10}
    />
  );

  const counts: Record<TabName, number | null> = { Customers: voices.length, Documents: documents.length, "Jira work": jira.length, Activity: null };

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <PageHeader
          back={{ label: "Back to Decision Inbox", onClick: () => navigate("inbox") }}
          meta={<><StatusLozenge status={opportunity.status} />{question?.badge ? <Lozenge appearance="inprogress">{question.badge}</Lozenge> : trend ? <Lozenge>{trend}</Lozenge> : null}</>}
          title={opportunity.title}
          description={opportunity.problemStatement || opportunity.headline}
        />
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {summary.map((part, index) => (
            <Inline key={`${part.tab}-${index}`} space="space.100" alignBlock="center">
              {index > 0 ? <Text color="color.text.subtlest">·</Text> : null}
              <TitleLink onClick={() => show(part.tab)}>{part.label}</TitleLink>
            </Inline>
          ))}
        </Inline>
      </Stack>

      {user.admin ? <ProblemChecks opportunity={opportunity} checks={checks} /> : null}

      <Section>
        <Tabs id={`problem-${opportunity.id}`} selected={tab} onChange={(index: number) => setTab(index)}>
          <TabList>
            {tabNames.map((name) => <Tab key={name}>{counts[name] === null ? name : `${name} (${counts[name]})`}</Tab>)}
          </TabList>
          <TabPanel><Box xcss={tabBody}>{customers}</Box></TabPanel>
          <TabPanel><Box xcss={tabBody}>{documentTable}</Box></TabPanel>
          <TabPanel><Box xcss={tabBody}>{jiraTable}</Box></TabPanel>
          <TabPanel><Box xcss={tabBody}>{activityTable}</Box></TabPanel>
        </Tabs>
      </Section>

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
