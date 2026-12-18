import React, { useEffect, useMemo, useState } from "react";
import { Box, Button, ButtonGroup, Checkbox, EmptyState, Inline, Link, List, ListItem, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, Select, Stack, Tab, TabList, Tabs, Text, TextArea, Textfield } from "@forge/react";
import type { OpportunityView, WorkspaceSnapshot } from "../../shared/contracts";
import { useWorkspace } from "./workspace";
import { formatAgo, formatDate, formatMoney, plainLabel, plural, revisitText } from "./format";
import { Documents } from "./documents";
import { PlanModal } from "./send-to-jira";
import { Cell, DataTable, Facts, PageHeader, Quote, Section, StatusLozenge, TitleLink, Toolbar, WorkspaceStatusNotice, filterBox, notify, searchBox, trendWord } from "./ui";

// Customer Problems: reports grouped into problems and ranked by business impact. A problem's page is
// built from sections in reading order: the numbers, the decision, why it matters, what customers said,
// its documents, and its Jira work.

const decidedStatuses = ["accepted", "rejected", "deferred"];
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
  if (opportunity.linkedWork) reasons.push(`Related work exists: ${opportunity.linkedWork.identifier ? `${opportunity.linkedWork.identifier} ` : ""}${opportunity.linkedWork.title} (${opportunity.linkedWork.status}${opportunity.linkedWork.planningSummary ? ` · ${opportunity.linkedWork.planningSummary}` : ""}).`);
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

function ReportActions({ opportunity, feedbackId }: { opportunity: OpportunityView; feedbackId: string }) {
  const { snapshot, request, refresh, user } = useWorkspace();
  const [moving, setMoving] = useState(false);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  if (!user.admin) return null;
  async function run(body: Parameters<typeof request>[0], done: string) {
    setBusy(true);
    try { await request(body); await refresh(); notify(done); setMoving(false); }
    catch (error) { notify(error instanceof Error ? error.message : "That didn’t work. Try again.", { tone: "error" }); }
    finally { setBusy(false); }
  }
  const others = snapshot.opportunities.filter((item) => item.id !== opportunity.id && !item.status.includes("merged")).map((item) => ({ label: item.title, value: item.id }));
  return (
    <Stack space="space.100">
      <ButtonGroup>
        <Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => setMoving(!moving)}>Move to another problem</Button>
        {opportunity.feedbackCount > 1 ? <Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => { void run({ action: "split-opportunity", opportunityId: opportunity.id, feedbackIds: [feedbackId] }, "Split into a new problem."); }}>It’s a separate problem</Button> : null}
        <Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => { void run({ action: "move-feedback", feedbackIds: [feedbackId], fromOpportunityId: opportunity.id, to: { type: "none" } }, "Removed from this problem."); }}>It doesn’t belong here</Button>
      </ButtonGroup>
      {moving ? (
        <Inline space="space.100" alignBlock="center">
          <Box xcss={searchBox}><Select options={others} placeholder="Choose a problem" onChange={(value: { value: string } | null) => setTarget(value?.value ?? "")} /></Box>
          <Button isDisabled={busy || !target} onClick={() => { void run({ action: "move-feedback", feedbackIds: [feedbackId], fromOpportunityId: opportunity.id, to: { type: "opportunity", id: target } }, "Moved."); }}>Move</Button>
        </Inline>
      ) : null}
    </Stack>
  );
}

export function DecisionPanel({ opportunity, choice, onCancel, onDecided }: { opportunity: OpportunityView; choice: Choice; onCancel: () => void; onDecided: (message: string) => void }) {
  const { request, refresh } = useWorkspace();
  const revisit = suggestedRevisit(opportunity);
  const [reason, setReason] = useState("");
  const [useRevisit, setUseRevisit] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setReason(""); setError(""); setUseRevisit(true); }, [choice, opportunity.id]);
  const chips = choice === "deferred"
    ? ["Not a priority this quarter", "Need more evidence first", "Too costly for the impact right now"]
    : choice === "rejected" ? ["Not our product direction", "Too few customers affected", "Works as intended"] : [];

  async function submit() {
    setError("");
    if (choice !== "accepted" && !reason.trim()) { setError("Add a short reason. It’s saved to Decision History so the team knows why."); return; }
    try {
      setBusy("decide");
      await request({
        action: "decide", opportunityId: opportunity.id, decision: choice, rationale: reason.trim(), challengeId: null,
        reconsideration: choice === "deferred" && useRevisit ? { type: revisit.type, threshold: revisit.threshold, date: null, condition: null } : { type: "none", threshold: null, date: null, condition: null },
      });
      let message = choice === "deferred"
        ? `Saved as Not now.${useRevisit ? ` It comes back ${revisit.label.replace(/ \(.*\)$/, "")}.` : ""}`
        : choice === "rejected" ? "Declined. The reason is saved to Decision History." : "Committed. A problem brief was drafted.";
      if (choice === "accepted") {
        setBusy("brief");
        try { await request({ action: "generate-artifact", opportunityId: opportunity.id, artifactType: "Opportunity Brief" }); }
        catch { message = "Committed. The brief couldn’t be drafted. Write it from the problem’s Documents section."; }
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
        {chips.length > 0 ? <ButtonGroup>{chips.map((chip) => <Button key={chip} appearance={reason === chip ? "primary" : "default"} spacing="compact" onClick={() => setReason(chip)}>{chip}</Button>)}</ButtonGroup> : null}
        <Stack space="space.050">
          <Text weight="semibold">{choice === "accepted" ? "Note for the team (optional)" : "Reason (required)"}</Text>
          <TextArea value={reason} minimumRows={2} onChange={(event) => setReason(event.target.value)} />
        </Stack>
        {choice === "deferred" ? <Checkbox label={`Bring it back ${revisit.label}`} isChecked={useRevisit} onChange={(event) => setUseRevisit(Boolean(event.target.checked))} /> : null}
        {error ? <Text color="color.text.danger">{error}</Text> : null}
        <Inline space="space.100" alignInline="end">
          <Button appearance="subtle" isDisabled={Boolean(busy)} onClick={onCancel}>Cancel</Button>
          <Button appearance="primary" isDisabled={Boolean(busy)} onClick={() => { void submit(); }}>
            {busy === "brief" ? "Drafting the brief…" : busy ? "Saving…" : choice === "accepted" ? "Commit" : choice === "deferred" ? "Save as Not now" : "Decline"}
          </Button>
        </Inline>
    </Stack>
  );
}

function MergeAction({ opportunity }: { opportunity: OpportunityView }) {
  const { snapshot, request, refresh, navigate, user } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  if (!user.admin) return null;
  const others = snapshot.opportunities.filter((item) => item.id !== opportunity.id).map((item) => ({ label: item.title, value: item.id }));
  return (
    <>
      <Button appearance="subtle" onClick={() => setOpen(true)}>Combine with another problem</Button>
      <ModalTransition>
        {open ? (
          <Modal onClose={() => setOpen(false)}>
            <ModalHeader><ModalTitle>Combine problems</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>{`Move all reports from “${opportunity.title}” into another problem. Its decisions and documents stay in history.`}</Text>
                <Select options={others} placeholder="Choose the problem to keep" onChange={(value: { value: string } | null) => setTarget(value?.value ?? "")} />
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setOpen(false)}>Cancel</Button>
              <Button appearance="primary" isDisabled={busy || !target} onClick={async () => {
                setBusy(true);
                try {
                  await request({ action: "merge-opportunities", targetOpportunityId: target, sourceOpportunityIds: [opportunity.id], reason: "Combined from the problem page." });
                  await refresh();
                  setOpen(false);
                  notify("Combined.");
                  navigate("problems", target);
                } catch (error) { notify(error instanceof Error ? error.message : "That didn’t work. Try again.", { tone: "error" }); }
                finally { setBusy(false); }
              }}>Combine</Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </>
  );
}

export const choiceTitle = (choice: Choice, title: string) => choice === "accepted" ? `Commit to “${title}”` : choice === "deferred" ? `Not now: “${title}”` : `Decline “${title}”`;

function ProblemDetail({ opportunity }: { opportunity: OpportunityView }) {
  const { snapshot, navigate, user, request, refresh } = useWorkspace();
  const [showAll, setShowAll] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [planning, setPlanning] = useState(false);
  useEffect(() => { setShowAll(false); setChoice(null); setFixing(false); }, [opportunity.id]);
  const voices = useMemo(() => customerVoices(opportunity), [opportunity]);
  const visible = showAll ? voices : voices.slice(0, 3);
  const decided = decidedStatuses.includes(opportunity.status);
  const reasons = whyNow(opportunity, snapshot);
  const decision = opportunity.latestDecision;
  const committed = opportunity.status === "accepted";
  const trend = trendWord(opportunity.trend);

  const decisionButtons = user.admin ? (decided ? (
    <>
      {committed ? <Button appearance="primary" iconBefore="send" onClick={() => setPlanning(true)}>Create Jira work</Button> : null}
      <Button onClick={() => setChoice(committed ? "deferred" : "accepted")}>{committed ? "Move to Not now" : "Commit instead"}</Button>
    </>
  ) : (
    <>
      <Button appearance="primary" onClick={() => setChoice("accepted")}>Commit</Button>
      <Button appearance="warning" onClick={() => setChoice("deferred")}>Not now</Button>
      <Button onClick={() => setChoice("rejected")}>Decline</Button>
    </>
  )) : null;

  return (
    <Stack space="space.300">
      <PageHeader
        back={{ label: "Back to Customer Problems", onClick: () => navigate("problems") }}
        meta={<><StatusLozenge status={opportunity.status} />{trend ? <Lozenge>{trend}</Lozenge> : null}</>}
        title={opportunity.title}
        description={opportunity.problemStatement || opportunity.headline}
        actions={decisionButtons}
      />

      <Section title="At a glance">
        <Facts items={[
          { label: "Companies", value: String(opportunity.affectedAccounts.length) },
          { label: "ARR affected", value: formatMoney(opportunity.totalArr, opportunity.currency) || "Not known" },
          { label: "Reports", value: String(opportunity.feedbackCount) },
          { label: "Last report", value: formatAgo(opportunity.lastSeenAt) },
          { label: "First reported", value: formatDate(opportunity.firstSeenAt) },
        ]} />
      </Section>

      {decision ? (
        <Section title="Decision">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <StatusLozenge status={decision.decision} />
            <Text>{`by ${decision.decisionMakerName} on ${formatDate(decision.createdAt)}`}</Text>
          </Inline>
          {decision.rationale ? <Text>{decision.rationale}</Text> : null}
          {revisitText(decision.reconsiderationCondition) ? <Text color="color.text.subtle">{`Revisit: ${revisitText(decision.reconsiderationCondition)}`}</Text> : null}
        </Section>
      ) : !user.admin ? (
        <Section title="Decision"><Text color="color.text.subtle">No decision yet. A Jira administrator can commit, defer or decline this problem.</Text></Section>
      ) : null}

      {reasons.length > 0 ? (
        <Section title="Why it matters">
          <List type="unordered">{reasons.map((line) => <ListItem key={line}>{line}</ListItem>)}</List>
        </Section>
      ) : null}

      <Section
        title="What customers said"
        description={`${plural(opportunity.feedbackCount, "report")} from ${plural(opportunity.affectedAccounts.length, "company", "companies")}, biggest customers first.`}
        actions={user.admin ? <Button appearance="subtle" onClick={() => setFixing(!fixing)}>{fixing ? "Done" : "Fix grouping"}</Button> : null}
      >
        <Stack space="space.150">
          {visible.map(({ best, reports, arr }) => (
            <Stack key={best.id} space="space.075">
              <Quote text={best.feedbackText} who={`${best.customerName} · ${best.company}${best.segment ? ` · ${best.segment}` : ""}${arr ? ` · ${formatMoney(arr, opportunity.currency)} ARR` : ""}${reports.length > 1 ? ` · ${reports.length} reports` : ""}`} />
              {fixing ? <ReportActions opportunity={opportunity} feedbackId={best.id} /> : null}
            </Stack>
          ))}
          {showAll ? voices.flatMap(({ best, reports }) => reports.filter((item) => item.id !== best.id)).map((item) => (
            <Stack key={item.id} space="space.075">
              <Quote text={item.feedbackText} who={`${item.customerName} · ${item.company}`} />
              {fixing ? <ReportActions opportunity={opportunity} feedbackId={item.id} /> : null}
            </Stack>
          )) : null}
          {opportunity.feedbackCount > visible.length || showAll ? <Inline><Button appearance="subtle" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${opportunity.feedbackCount} reports`}</Button></Inline> : null}
        </Stack>
      </Section>

      <Documents opportunity={opportunity} />

      <Section
        title="Jira work"
        description={committed ? "Create a parent issue with child issues from this problem and its documents. You review them before anything is created." : "Once committed, Happy Morse plans the Jira issues for this problem."}
        actions={committed && user.admin ? <Button iconBefore="send" onClick={() => setPlanning(true)}>Create Jira work</Button> : null}
      >
        {opportunity.linkedWork ? (
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              {opportunity.linkedWork.url ? <Link href={opportunity.linkedWork.url} openNewTab>{`${opportunity.linkedWork.identifier ?? ""} ${opportunity.linkedWork.title}`.trim()}</Link> : <Text>{opportunity.linkedWork.title}</Text>}
              <Lozenge>{opportunity.linkedWork.status}</Lozenge>
            </Inline>
            {opportunity.linkedWork.planningSummary ? <Text size="small" color="color.text.subtle">{opportunity.linkedWork.planningSummary}</Text> : null}
            <Inline><Button appearance="subtle" onClick={() => navigate("backlog", opportunity.linkedWork!.id)}>See the customer demand on this work</Button></Inline>
          </Stack>
        ) : <Text color="color.text.subtle">No Jira issue is linked to this problem yet.</Text>}
        {opportunity.delivery.map((delivery) => (
          <Text key={delivery.provider}>{`${delivery.parent?.key ?? delivery.parent?.title ?? "Work"}: ${delivery.tickets.done} of ${delivery.tickets.total} done · ${plainLabel(delivery.overall)}`}</Text>
        ))}
      </Section>

      {user.admin ? (
        <Inline space="space.100">
          <MergeAction opportunity={opportunity} />
          {opportunity.status === "emerging" ? (
            <Button appearance="discovery" onClick={async () => {
              try { await request({ action: "recommend-opportunity", opportunityId: opportunity.id }); await refresh(); notify("Happy Morse added its recommendation to the Decision Inbox."); }
              catch (error) { notify(error instanceof Error ? error.message : "That didn’t work. Try again.", { tone: "error" }); }
            }}>Ask Happy Morse for a recommendation</Button>
          ) : null}
        </Inline>
      ) : null}

      <ModalTransition>
        {choice ? (
          <Modal onClose={() => setChoice(null)} width="medium">
            <ModalHeader><ModalTitle>{choiceTitle(choice, opportunity.title)}</ModalTitle></ModalHeader>
            <ModalBody>
              <DecisionPanel opportunity={opportunity} choice={choice} onCancel={() => setChoice(null)} onDecided={(message) => { setChoice(null); notify(message); }} />
            </ModalBody>
          </Modal>
        ) : null}
        {planning ? <PlanModal entityType="opportunity" entityId={opportunity.id} onClose={(published) => {
          setPlanning(false);
          if (published) notify(`Created ${published.parent.key} with ${plural(published.children.length, "child issue")} in Jira${published.failed.length ? `; ${published.failed.length} could not be created` : ""}.`);
        }} /> : null}
      </ModalTransition>
    </Stack>
  );
}

export function ProblemsPage({ selectedId }: { selectedId?: string }) {
  const { snapshot, request, refresh, navigate } = useWorkspace();
  const [tab, setTab] = useState(0);
  const [query, setQuery] = useState("");
  const selected = snapshot.opportunities.find((item) => item.id === selectedId);
  if (selected) return <ProblemDetail opportunity={selected} />;

  const open = snapshot.opportunities.filter((item) => !decidedStatuses.includes(item.status) && item.status !== "merged");
  const decided = snapshot.opportunities.filter((item) => decidedStatuses.includes(item.status));
  const list = tab === 0 ? open : decided;
  const search = query.trim().toLowerCase();
  const filtered = list.filter((item) => !search || [item.title, item.headline, item.problemStatement, ...item.affectedAccounts].some((value) => value.toLowerCase().includes(search)));

  return (
    <Stack space="space.300">
      <PageHeader title="Customer Problems" description="Customer reports grouped into problems. The ones affecting the most customers and revenue are at the top." />
      <WorkspaceStatusNotice snapshot={snapshot} request={request} onRefresh={refresh} />
      {snapshot.opportunities.length === 0 ? (
        <EmptyState header="No customer problems yet" description="Customer reports from Jira Service Management, Customer feedback issues and CSV imports are grouped into problems automatically." />
      ) : (
        <Section>
          <Tabs id="problem-tabs" selected={tab} onChange={(index) => setTab(index)}>
            <TabList>
              <Tab>{`Needs a decision (${open.length})`}</Tab>
              <Tab>{`Decided (${decided.length})`}</Tab>
            </TabList>
          </Tabs>
          <Toolbar count={plural(filtered.length, "problem")}>
            <Box xcss={searchBox}><Textfield placeholder="Search problems or companies" value={query} onChange={(event) => setQuery(event.target.value)} /></Box>
          </Toolbar>
          <DataTable
            head={{ cells: [
              { key: "problem", content: "Problem", width: 46 },
              { key: "companies", content: "Companies", width: 11 },
              { key: "arr", content: "ARR affected", width: 12 },
              { key: "last", content: "Last report", width: 14 },
              { key: "status", content: "Status", width: 17 },
            ] }}
            rows={filtered.map((item) => ({
              key: item.id,
              cells: [
                { key: "problem", content: <Cell main={<TitleLink onClick={() => navigate("problems", item.id)}>{item.title}</TitleLink>} sub={item.affectedAccounts.slice(0, 3).join(", ") + (item.affectedAccounts.length > 3 ? ` and ${item.affectedAccounts.length - 3} more` : "")} /> },
                { key: "companies", content: <Text>{String(item.affectedAccounts.length)}</Text> },
                { key: "arr", content: <Text>{formatMoney(item.totalArr, item.currency) || "–"}</Text> },
                { key: "last", content: <Text>{formatAgo(item.lastSeenAt)}</Text> },
                { key: "status", content: <Inline space="space.050" shouldWrap><StatusLozenge status={item.status} />{trendWord(item.trend) && tab === 0 ? <Lozenge>{trendWord(item.trend)}</Lozenge> : null}</Inline> },
              ],
            }))}
            emptyView={<Text color="color.text.subtle">{search ? "No problems match your search." : tab === 0 ? "Every customer problem has a decision." : "Decisions you make appear here."}</Text>}
            rowsPerPage={25}
          />
        </Section>
      )}
    </Stack>
  );
}
