import React, { useEffect, useMemo, useState } from "react";
import { Box, ButtonGroup, Checkbox, Inline, Link, List, ListItem, Lozenge, Select, Stack, Text, TextArea } from "@forge/react";
import type { OpportunityView, WorkspaceSnapshot } from "../../shared/contracts";
import { useWorkspace } from "./workspace";
import { formatAgo, formatDate, formatMoney, plainLabel, plural, revisitText } from "./format";
import { Documents } from "./documents";
import { InboxPage, ProblemChat, ProblemChecks } from "./inbox";
import { cardsForProblem } from "./inbox-list";
import { Btn, Facts, PageHeader, Quote, Section, StatusLozenge, notify, searchBox, trendWord } from "./ui";

// A customer problem's page, opened from the Decision Inbox. In reading order: the numbers and why it
// matters now, checks Happy Morse needs answered, the decision, Ask Happy Morse (the one place to decide,
// draft documents and create Jira work), what customers said, its documents, and its Jira work.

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

/** Mirrors "Filed under" on a report: pick another problem and move every report here into it. */
function CombineSection({ opportunity }: { opportunity: OpportunityView }) {
  const { snapshot, request, refresh, navigate, user } = useWorkspace();
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setTarget(""); }, [opportunity.id]);
  if (!user.admin) return null;
  const others = snapshot.opportunities.filter((item) => item.id !== opportunity.id && item.status !== "merged").map((item) => ({ label: item.title, value: item.id }));
  if (others.length === 0) return null;
  return (
    <Section title="Same as another problem?" description="Move all of its reports into the other problem. Decisions and documents stay in history.">
      <Inline space="space.100" alignBlock="center">
        <Box xcss={searchBox}><Select options={others} placeholder="Combine with a customer problem" onChange={(value: { value: string } | null) => setTarget(value?.value ?? "")} /></Box>
        <Btn isDisabled={busy || !target} onClick={async () => {
          setBusy(true);
          try {
            await request({ action: "merge-opportunities", targetOpportunityId: target, sourceOpportunityIds: [opportunity.id], reason: "Combined from the problem page." });
            await refresh();
            notify("Combined.");
            navigate("inbox", target);
          } catch (error) { notify(error instanceof Error ? error.message : "That didn’t work. Try again.", { tone: "error" }); }
          finally { setBusy(false); }
        }}>{busy ? "Combining…" : "Combine"}</Btn>
      </Inline>
    </Section>
  );
}

export const choiceTitle = (choice: Choice, title: string) => choice === "accepted" ? `Commit to “${title}”` : choice === "deferred" ? `Not now: “${title}”` : `Decline “${title}”`;

export function ProblemDetail({ opportunity }: { opportunity: OpportunityView }) {
  const { snapshot, navigate, user } = useWorkspace();
  const [showAll, setShowAll] = useState(false);
  useEffect(() => { setShowAll(false); }, [opportunity.id]);
  const voices = useMemo(() => customerVoices(opportunity), [opportunity]);
  const visible = showAll ? voices : voices.slice(0, 3);
  const reasons = whyNow(opportunity, snapshot);
  const decision = opportunity.latestDecision;
  const committed = opportunity.status === "accepted";
  const trend = trendWord(opportunity.trend);
  const { question, checks } = cardsForProblem(opportunity.id, snapshot.decisionCards);

  return (
    <Stack space="space.300">
      <PageHeader
        back={{ label: "Back to Decision Inbox", onClick: () => navigate("inbox") }}
        meta={<><StatusLozenge status={opportunity.status} />{question?.badge ? <Lozenge appearance="inprogress">{question.badge}</Lozenge> : trend ? <Lozenge>{trend}</Lozenge> : null}</>}
        title={opportunity.title}
        description={opportunity.problemStatement || opportunity.headline}
      />

      <Section title="At a glance">
        <Facts items={[
          { label: "Companies", value: String(opportunity.affectedAccounts.length) },
          { label: "ARR affected", value: formatMoney(opportunity.totalArr, opportunity.currency) || "Not known" },
          { label: "Reports", value: String(opportunity.feedbackCount) },
          { label: "Last report", value: formatAgo(opportunity.lastSeenAt) },
          { label: "First reported", value: formatDate(opportunity.firstSeenAt) },
        ]} />
        {reasons.length > 0 ? <List type="unordered">{reasons.map((line) => <ListItem key={line}>{line}</ListItem>)}</List> : null}
      </Section>

      {user.admin ? <ProblemChecks opportunity={opportunity} checks={checks} /> : null}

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

      {user.admin && opportunity.status !== "merged" ? <ProblemChat opportunity={opportunity} card={question} /> : null}

      <Section
        title="What customers said"
        description={`${plural(opportunity.feedbackCount, "report")} from ${plural(opportunity.affectedAccounts.length, "company", "companies")}, biggest customers first.`}
      >
        <Stack space="space.150">
          {visible.map(({ best, reports, arr }) => (
            <Quote key={best.id} text={best.feedbackText} who={`${best.customerName} · ${best.company}${best.segment ? ` · ${best.segment}` : ""}${arr ? ` · ${formatMoney(arr, opportunity.currency)} ARR` : ""}${reports.length > 1 ? ` · ${reports.length} reports` : ""}`} />
          ))}
          {showAll ? voices.flatMap(({ best, reports }) => reports.filter((item) => item.id !== best.id)).map((item) => (
            <Quote key={item.id} text={item.feedbackText} who={`${item.customerName} · ${item.company}`} />
          )) : null}
          {opportunity.feedbackCount > visible.length || showAll ? <Inline><Btn appearance="subtle" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${opportunity.feedbackCount} reports`}</Btn></Inline> : null}
        </Stack>
      </Section>

      <Documents opportunity={opportunity} />

      <Section
        title="Jira work"
        description={committed ? "Ask Happy Morse to create the Jira work: a parent issue with child issues. You review them before anything is created." : "Once committed, ask Happy Morse to create the Jira work for this problem."}
      >
        {opportunity.linkedWork ? (
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              {opportunity.linkedWork.url ? <Link href={opportunity.linkedWork.url} openNewTab>{`${opportunity.linkedWork.identifier ?? ""} ${opportunity.linkedWork.title}`.trim()}</Link> : <Text>{opportunity.linkedWork.title}</Text>}
              <Lozenge>{opportunity.linkedWork.status}</Lozenge>
            </Inline>
            {opportunity.linkedWork.planningSummary ? <Text size="small" color="color.text.subtle">{opportunity.linkedWork.planningSummary}</Text> : null}
            <Inline><Btn appearance="subtle" onClick={() => navigate("backlog", opportunity.linkedWork!.id)}>See the customer demand on this work</Btn></Inline>
          </Stack>
        ) : <Text color="color.text.subtle">No Jira issue is linked to this problem yet.</Text>}
        {opportunity.delivery.map((delivery) => (
          <Text key={delivery.provider}>{`${delivery.parent?.key ?? delivery.parent?.title ?? "Work"}: ${delivery.tickets.done} of ${delivery.tickets.total} done · ${plainLabel(delivery.overall)}`}</Text>
        ))}
      </Section>

      <CombineSection opportunity={opportunity} />
    </Stack>
  );
}

/** Customer Problems now live in the Decision Inbox: old links open it, or the problem's page. */
export function ProblemsPage({ selectedId }: { selectedId?: string }) {
  return <InboxPage selectedId={selectedId} />;
}
