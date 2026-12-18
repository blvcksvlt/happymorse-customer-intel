import React, { useEffect, useMemo, useState } from "react";
import { Box, Button, ButtonGroup, Checkbox, DynamicTable, EmptyState, Heading, Inline, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, Select, Stack, Tab, TabList, Tabs, Text, TextArea, Textfield } from "@forge/react";
import type { OpportunityView, WorkspaceSnapshot } from "../../shared/contracts";
import { useWorkspace } from "./workspace";
import { formatDate, formatMoney, plainLabel, plural } from "./format";
import { ChallengePanel } from "./challenge";
import { Documents } from "./documents";
import { SendToJira } from "./send-to-jira";
import { ImpactLozenge, PageHeader, Quote, StatusLozenge, TrendLozenge, WorkspaceStatusNotice, filterBox, notify, panel, searchBox, subtlePanel } from "./ui";

// Customer Problems: reports grouped into problems and ranked by business impact; each problem has its
// evidence, the reasons it ranks where it does, the decision (with the challenge before Commit), its
// documents and, once committed, the Jira issues that deliver it.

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
  const [challengeId, setChallengeId] = useState<string | null>(null);
  useEffect(() => { setReason(""); setError(""); setUseRevisit(true); }, [choice, opportunity.id]);
  const chips = choice === "deferred"
    ? ["Not a priority this quarter", "Need more evidence first", "Too costly for the impact right now"]
    : choice === "rejected" ? ["Not our product direction", "Too few customers affected", "Works as intended"] : [];

  async function submit() {
    setError("");
    if (choice !== "accepted" && !reason.trim()) { setError("Add a short reason. It’s saved to Decision History so the team knows why."); return; }
    if (choice === "accepted" && !challengeId) { setError("Read the challenge above and confirm you’ve weighed it before committing."); return; }
    try {
      setBusy("decide");
      await request({
        action: "decide", opportunityId: opportunity.id, decision: choice, rationale: reason.trim(), challengeId: choice === "accepted" ? challengeId : null,
        reconsideration: choice === "deferred" && useRevisit ? { type: revisit.type, threshold: revisit.threshold, date: null, condition: null } : { type: "none", threshold: null, date: null, condition: null },
      });
      let message = choice === "deferred"
        ? `Saved as Not now.${useRevisit ? ` It comes back ${revisit.label.replace(/ \(.*\)$/, "")}.` : ""}`
        : choice === "rejected" ? "Declined. The reason is saved to Decision History." : "Committed. A problem brief was drafted.";
      if (choice === "accepted") {
        setBusy("brief");
        try { await request({ action: "generate-artifact", opportunityId: opportunity.id, artifactType: "Opportunity Brief" }); }
        catch { message = "Committed. The brief couldn’t be drafted. Use “Draft a document” to try again."; }
      }
      await refresh();
      onDecided(message);
    } catch (reasonError) {
      setError(reasonError instanceof Error ? reasonError.message : "Could not save the decision");
    } finally { setBusy(""); }
  }

  return (
    <Box xcss={panel}>
      <Stack space="space.200">
        <Text>{choice === "accepted" ? "Commit records the decision with today’s evidence and drafts a problem brief with citations. You can then send it to Jira."
          : choice === "deferred" ? "Not now keeps the evidence and brings this back automatically when things change."
            : "Decline records why, so the team doesn’t reopen it without new evidence."}</Text>
        {choice === "accepted" ? <ChallengePanel opportunity={opportunity} onChange={setChallengeId} /> : null}
        {chips.length > 0 ? <ButtonGroup>{chips.map((chip) => <Button key={chip} appearance={reason === chip ? "primary" : "default"} spacing="compact" onClick={() => setReason(chip)}>{chip}</Button>)}</ButtonGroup> : null}
        <Stack space="space.050">
          <Text weight="semibold">{choice === "accepted" ? "Note for the team (optional)" : "Reason (required)"}</Text>
          <TextArea value={reason} minimumRows={2} onChange={(event) => setReason(event.target.value)} />
        </Stack>
        {choice === "deferred" ? <Checkbox label={`Bring it back ${revisit.label}`} isChecked={useRevisit} onChange={(event) => setUseRevisit(Boolean(event.target.checked))} /> : null}
        {error ? <Text color="color.text.danger">{error}</Text> : null}
        <ButtonGroup>
          <Button appearance="subtle" isDisabled={Boolean(busy)} onClick={onCancel}>Cancel</Button>
          <Button appearance={choice === "accepted" ? "primary" : "default"} isDisabled={Boolean(busy) || (choice === "accepted" && !challengeId)} onClick={() => { void submit(); }}>
            {busy === "brief" ? "Drafting the brief…" : busy ? "Saving…" : choice === "accepted" ? "Commit and draft brief" : choice === "deferred" ? "Save as not now" : "Decline"}
          </Button>
        </ButtonGroup>
      </Stack>
    </Box>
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

function ProblemDetail({ opportunity }: { opportunity: OpportunityView }) {
  const { snapshot, navigate, user, request, refresh } = useWorkspace();
  const [showAll, setShowAll] = useState(false);
  const [showWhy, setShowWhy] = useState(false);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [changing, setChanging] = useState(false);
  useEffect(() => { setShowAll(false); setChoice(null); setChanging(false); }, [opportunity.id]);
  const voices = useMemo(() => customerVoices(opportunity), [opportunity]);
  const visible = showAll ? voices : voices.slice(0, 3);
  const decided = decidedStatuses.includes(opportunity.status);
  const deciding = !decided || changing;
  const reasons = whyNow(opportunity, snapshot);
  const decision = opportunity.latestDecision;
  const segments = Object.entries(opportunity.impact.segments);

  return (
    <Stack space="space.300">
      <Inline><Button appearance="subtle" onClick={() => navigate("problems")}>← Customer Problems</Button></Inline>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <ImpactLozenge score={opportunity.impactScore} />
          <TrendLozenge trend={opportunity.trend} />
          <StatusLozenge status={opportunity.status} />
        </Inline>
        <Inline spread="space-between" alignBlock="center">
          <Heading size="large">{opportunity.title}</Heading>
          <MergeAction opportunity={opportunity} />
        </Inline>
        <Text weight="semibold">{opportunity.headline}</Text>
        <Text>{opportunity.problemStatement}</Text>
      </Stack>

      {user.admin ? (
        deciding && choice ? <DecisionPanel opportunity={opportunity} choice={choice} onCancel={() => { setChoice(null); setChanging(false); }} onDecided={(message) => { setChoice(null); setChanging(false); notify(message); }} />
          : deciding ? (
            <ButtonGroup>
              <Button appearance="primary" onClick={() => setChoice("accepted")}>Commit</Button>
              <Button onClick={() => setChoice("deferred")}>Not now</Button>
              <Button onClick={() => setChoice("rejected")}>Decline</Button>
              {changing ? <Button appearance="subtle" onClick={() => setChanging(false)}>Keep current decision</Button> : null}
            </ButtonGroup>
          ) : <Inline><Button onClick={() => setChanging(true)}>Change decision</Button></Inline>
      ) : <Text color="color.text.subtle">A Jira administrator can commit, defer or decline this problem.</Text>}

      {opportunity.delivery.length > 0 ? (
        <Box xcss={subtlePanel}>
          <Stack space="space.050">
            <Heading size="xsmall">Delivery</Heading>
            {opportunity.delivery.map((delivery) => (
              <Text key={delivery.provider}>{`${delivery.parent?.key ?? delivery.parent?.title ?? "Work"}: ${delivery.tickets.done} of ${delivery.tickets.total} done · ${plainLabel(delivery.overall)}`}</Text>
            ))}
          </Stack>
        </Box>
      ) : null}

      {reasons.length > 0 ? (
        <Stack space="space.100">
          <Heading size="small">Why now</Heading>
          {reasons.map((line) => <Text key={line}>{`• ${line}`}</Text>)}
          <Inline><Button appearance="subtle" spacing="compact" onClick={() => setShowWhy(!showWhy)}>{showWhy ? "Hide ranking" : "Why is this ranked here?"}</Button></Inline>
          {showWhy ? (
            <Stack space="space.050">
              {opportunity.impact.explanation.map((line) => <Text key={line} size="small">{`• ${line}`}</Text>)}
              {segments.length ? <Text size="small">{`Segments: ${segments.map(([segment, count]) => `${segment} ${count}`).join(" · ")}`}</Text> : null}
            </Stack>
          ) : null}
        </Stack>
      ) : null}

      <Stack space="space.150">
        <Heading size="small">What customers said</Heading>
        {visible.map(({ best, reports, arr }) => (
          <Stack key={best.id} space="space.050">
            <Quote text={best.feedbackText} who={`${best.customerName} · ${best.company}${best.segment ? ` · ${best.segment}` : ""}${arr ? ` · ${formatMoney(arr, opportunity.currency)} ARR` : ""}${reports.length > 1 ? ` · ${reports.length} reports` : ""}`} />
            <ReportActions opportunity={opportunity} feedbackId={best.id} />
          </Stack>
        ))}
        {showAll ? voices.flatMap(({ best, reports }) => reports.filter((item) => item.id !== best.id)).map((item) => (
          <Stack key={item.id} space="space.050">
            <Quote text={item.feedbackText} who={`${item.customerName} · ${item.company}`} />
            <ReportActions opportunity={opportunity} feedbackId={item.id} />
          </Stack>
        )) : null}
        {opportunity.feedbackCount > visible.length ? <Inline><Button appearance="subtle" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `See all ${opportunity.feedbackCount} reports`}</Button></Inline> : null}
      </Stack>

      {opportunity.linkedWork ? (
        <Box xcss={subtlePanel}>
          <Stack space="space.050">
            <Heading size="xsmall">Existing work</Heading>
            <Inline space="space.100" alignBlock="center">
              {opportunity.linkedWork.url ? <Link href={opportunity.linkedWork.url} openNewTab>{`${opportunity.linkedWork.identifier ?? ""} ${opportunity.linkedWork.title}`.trim()}</Link> : <Text>{opportunity.linkedWork.title}</Text>}
              <Lozenge>{opportunity.linkedWork.status}</Lozenge>
            </Inline>
            {opportunity.linkedWork.planningSummary ? <Text size="small" color="color.text.subtle">{opportunity.linkedWork.planningSummary}</Text> : null}
            <Inline><Button appearance="subtle" spacing="compact" onClick={() => navigate("backlog", opportunity.linkedWork!.id)}>View demand on this work</Button></Inline>
          </Stack>
        </Box>
      ) : null}

      {decision && !deciding ? (
        <Stack space="space.050">
          <Heading size="small">Decision</Heading>
          <Text>{`${plainLabel(decision.decision)} by ${decision.decisionMakerName} on ${formatDate(decision.createdAt)}${decision.rationale ? `: ${decision.rationale}` : ""}`}</Text>
          {decision.reconsiderationCondition ? <Text color="color.text.subtle">{decision.reconsiderationCondition}</Text> : null}
        </Stack>
      ) : null}

      <Documents opportunity={opportunity} />
      {opportunity.status === "accepted" && user.admin ? <SendToJira entityType="opportunity" entityId={opportunity.id} /> : null}
      {opportunity.status !== "accepted" && opportunity.inboxState === false && opportunity.surfacedReason ? <Text size="small" color="color.text.subtle">{opportunity.surfacedReason}</Text> : null}
      {opportunity.status === "emerging" && user.admin ? (
        <Inline><Button appearance="subtle" onClick={async () => {
          try { await request({ action: "recommend-opportunity", opportunityId: opportunity.id }); await refresh(); notify("Happy Morse added its recommendation to the Decision Inbox."); }
          catch (error) { notify(error instanceof Error ? error.message : "That didn’t work. Try again.", { tone: "error" }); }
        }}>Ask Happy Morse for a recommendation</Button></Inline>
      ) : null}
    </Stack>
  );
}

export function ProblemsPage({ selectedId }: { selectedId?: string }) {
  const { snapshot, request, refresh, navigate } = useWorkspace();
  const [tab, setTab] = useState(0);
  const [query, setQuery] = useState("");
  const [trend, setTrend] = useState<string>("all");
  const selected = snapshot.opportunities.find((item) => item.id === selectedId);
  if (selected) return <ProblemDetail opportunity={selected} />;

  const open = snapshot.opportunities.filter((item) => !decidedStatuses.includes(item.status));
  const decided = snapshot.opportunities.filter((item) => decidedStatuses.includes(item.status));
  const list = tab === 0 ? open : decided;
  const search = query.trim().toLowerCase();
  const filtered = list.filter((item) => (trend === "all" || item.trend === trend)
    && (!search || [item.title, item.headline, item.problemStatement, ...item.affectedAccounts].some((value) => value.toLowerCase().includes(search))));
  const trendOptions = [{ label: "All trends", value: "all" }, { label: "New", value: "new" }, { label: "Growing", value: "growing" }, { label: "Steady", value: "steady" }, { label: "Cooling", value: "cooling" }];

  return (
    <Stack space="space.300">
      <PageHeader kicker="Customer Problems" title="Customer Problems" description="Customer problems ranked by impact: companies affected, ARR, severity, recency, and trend." />
      <WorkspaceStatusNotice snapshot={snapshot} request={request} onRefresh={refresh} />
      <Tabs id="problem-tabs" selected={tab} onChange={(index) => setTab(index)}>
        <TabList>
          <Tab>{`Open (${open.length})`}</Tab>
          <Tab>{`Decided (${decided.length})`}</Tab>
        </TabList>
      </Tabs>
      {snapshot.opportunities.length === 0 ? (
        <EmptyState header="No customer problems yet" description="Customer reports from Jira Service Management, Customer feedback issues and CSV imports are grouped into problems automatically." />
      ) : (
        <Stack space="space.200">
          <Inline space="space.150" alignBlock="center" shouldWrap>
            <Box xcss={searchBox}><Textfield placeholder="Problem, customer, or outcome" value={query} onChange={(event) => setQuery(event.target.value)} /></Box>
            <Box xcss={filterBox}><Select options={trendOptions} value={trendOptions.find((item) => item.value === trend)} onChange={(value: { value: string } | null) => setTrend(value?.value ?? "all")} /></Box>
            <Text color="color.text.subtle">{plural(filtered.length, "problem")}</Text>
          </Inline>
          <DynamicTable
            head={{ cells: [
              { key: "problem", content: "Problem" },
              { key: "impact", content: "Impact" },
              { key: "customers", content: "Customers" },
              { key: "status", content: "Status" },
            ] }}
            rows={filtered.map((item) => ({
              key: item.id,
              cells: [
                { key: "problem", content: (
                  <Stack space="space.025">
                    <Button appearance="subtle" spacing="none" onClick={() => navigate("problems", item.id)}>{item.title}</Button>
                    <Text size="small" color="color.text.subtle">{item.headline}</Text>
                    {item.delivery.map((delivery) => <Text key={delivery.provider} size="small">{`Jira: ${plainLabel(delivery.overall)}`}</Text>)}
                  </Stack>
                ) },
                { key: "impact", content: <Inline space="space.050"><ImpactLozenge score={item.impactScore} /><TrendLozenge trend={item.trend} /></Inline> },
                { key: "customers", content: <Text>{`${plural(item.affectedAccounts.length, "company")}${item.totalArr ? ` · ${formatMoney(item.totalArr, item.currency)} ARR` : ` · ${plural(item.feedbackCount, "report")}`}`}</Text> },
                { key: "status", content: <StatusLozenge status={item.status} /> },
              ],
            }))}
            emptyView={<Text>{tab === 0 ? "Every customer problem has a decision." : "Decisions you make appear here."}</Text>}
            rowsPerPage={25}
          />
        </Stack>
      )}
    </Stack>
  );
}
