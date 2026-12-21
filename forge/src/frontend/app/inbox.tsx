import React, { useEffect, useState } from "react";
import { Box, Button, EmptyState, Inline, Link, List, ListItem, Lozenge, Modal, ModalBody, ModalHeader, ModalTitle, ModalTransition, SectionMessage, Select, Spinner, Stack, Text, TextArea, Textfield, xcss } from "@forge/react";
import { noCommitDocuments, type ArtifactType, type DecisionCard, type FeedbackView, type OpportunityView } from "../../shared/contracts";
import { call } from "../call";
import { useWorkspace } from "./workspace";
import { formatAgo, formatDate, formatMoney, withoutRepeatedFacts } from "./format";
import { Btn, Cell, CellTags, DataTable, Facts, PageHeader, Quote, Section, StatusLozenge, TitleLink, Toolbar, WorkspaceStatusNotice, filterBox, notify, openUrl, searchBox } from "./ui";
import { type QuickAction, cardOpportunity, cardOpportunityId, cardWorkFeedback, documentNoun, quickActionsFor } from "./quick-actions";
import { documentMarkdown } from "../../shared/artifact-format";
import { type InboxSort, type InboxStatus, buildInboxRows, matchesStatus, problemCardKinds, sortOptions, sortRows, statusOptions } from "./inbox-list";
import { actionPhrase, chatLines, guessProblem, matchCommand } from "./commands";
import { problemChatTitle, problemStarters } from "./starters";
import { DecisionPanel, ProblemDetail, choiceTitle, type Choice } from "./problems";
import { PlanModal, attachNote } from "./send-to-jira";
import { documentLabel, useDraft } from "./documents";
import { ActivityTable, CustomersTable, DetailTabs, JiraTable, type Report } from "./detail-tabs";
import { workActivity, workRow } from "./problem-tabs";

// Decision Inbox: the questions Happy Morse needs a person to answer, most important first.
// Review shows what Happy Morse found, then Ask Happy Morse: the one place to decide. Plain commands are
// matched by fixed rules (commands.ts) and work without the AI; questions go to the AI. Both can only
// lead to the question's real actions (quick-actions.ts), and every change is confirmed first.


// Chat turns: the person's on a light grey fill, Happy Morse's on white with a border, both full width.
const userBubble = xcss({ padding: "space.150", borderRadius: "border.radius.200", backgroundColor: "color.background.neutral.subtle", marginInlineStart: "space.600" });
const agentBubble = xcss({ padding: "space.150", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border", marginInlineEnd: "space.600" });

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function agentContext(card: DecisionCard, opportunity: OpportunityView | null, actions: QuickAction[], workFeedback: FeedbackView[] = [], otherProblems: Array<{ id: string; title: string }> = []) {
  return {
    otherProblems: actions.some((action) => action.run.type === "combine") ? otherProblems.slice(0, 40) : [],
    card: {
      id: card.id, fingerprint: card.fingerprint, kind: card.kind, question: card.question, summary: card.summary, view: card.view.text,
      evidence: card.evidence, reasons: card.explanation.bullets, quotes: card.quotes.slice(0, 5),
    },
    problem: opportunity ? {
      title: opportunity.title, summary: opportunity.summary || opportunity.problemStatement, status: opportunity.status,
      companies: opportunity.affectedAccounts.length, totalArr: opportunity.totalArr,
      linkedWork: opportunity.linkedWork ? `${opportunity.linkedWork.identifier ?? ""} ${opportunity.linkedWork.title}`.trim() : null,
      reports: opportunity.supportingFeedback.slice(0, 25).map((item) => ({ company: item.company, customer: item.customerName, date: item.occurredAt.slice(0, 10), arr: item.arr, severity: item.severity, text: item.feedbackText })),
    } : workFeedback.length ? {
      // Jira work with customer reports but no Customer Problem yet: the reports are still the evidence.
      title: card.subject, summary: card.summary, status: "not tracked as a problem yet",
      companies: new Set(workFeedback.map((item) => item.company)).size, totalArr: workFeedback.reduce((sum, item) => sum + (item.account?.arr ?? 0), 0),
      linkedWork: card.subject,
      reports: workFeedback.slice(0, 25).map((item) => ({ company: item.company, customer: item.customerName, date: item.occurredAt.slice(0, 10), arr: item.account?.arr ?? null, severity: item.analysis?.severity ?? null, text: item.feedbackText })),
    } : null,
    actions: actions.map(({ id, label, consequence }) => ({ id, label, consequence })),
  };
}

/** What an action did, shown on the page it was taken from, with links to anything it created. */
export type Outcome = {
  message: string;
  jira: null | { key: string; url: string | null; children: Array<{ key: string; title: string; url: string | null }> };
  problemId: string | null;
  /** A document the action wrote, to open from the result. */
  document?: { id: string; label: string } | null;
  /** The action only hid the question, so there is nothing more to clear. */
  hidQuestion?: boolean;
};

/** Runs one of the card's real actions. Decisions open the same decision panel as a problem's page. */
export function useRunner(onFinished: (outcome: Outcome | null) => void) {
  const { request, refresh, snapshot, navigate } = useWorkspace();
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // A commit that goes on to plan Jira work: kept so cancelling the plan still reports the commit.
  const [committed, setCommitted] = useState<Outcome | null>(null);
  function finish(result: Outcome | null) {
    if (result) setOutcome(result);
    onFinished(result);
  }
  // `then` is a document to draft once the commit is recorded, when the PM asked for one on an open problem.
  // Kept by id and read from the snapshot, so a problem created a moment ago is found after the refresh.
  const [deciding, setDeciding] = useState<{ opportunityId: string; choice: Choice; reason?: string; then?: { actionId: string; artifactType: ArtifactType } } | null>(null);
  const decidingOpportunity = deciding ? snapshot.opportunities.find((item) => item.id === deciding.opportunityId) ?? null : null;
  const [planning, setPlanning] = useState<string | null>(null);
  const drafter = useDraft();

  // Drafting stays on this page and shows the result with a link, like every other answer.
  async function draft(actionId: string, opportunityId: string, artifactType: ArtifactType, before = "") {
    setBusy(actionId);
    try {
      const id = await drafter.draft(opportunityId, artifactType, { stay: true });
      if (id === null) { if (before) finish({ message: before, jira: null, problemId: opportunityId }); return; }
      finish({ message: `${before ? `${before} ` : ""}${documentLabel(artifactType)} drafted.`, jira: null, problemId: opportunityId, document: id ? { id, label: documentLabel(artifactType) } : null });
    } finally { setBusy(null); }
  }

  async function run(action: QuickAction, reason = "", targetId: string | null = null) {
    const step = action.run;
    if (step.type === "combine") {
      if (!targetId) { notify("Pick the problem to combine it with.", { tone: "warning" }); return; }
      setBusy(action.id);
      try {
        await request({ action: "merge-opportunities", targetOpportunityId: targetId, sourceOpportunityIds: [step.opportunityId], reason: "Combined from Ask Happy Morse." });
        await refresh();
        notify("Combined. All its reports are in this problem now.");
        navigate("inbox", targetId);
      } catch (error) {
        notify(error instanceof Error ? error.message : "That didn’t work. Try again.", { tone: "error" });
      } finally { setBusy(null); }
      return;
    }
    if (step.type === "document") {
      const then = { actionId: action.id, artifactType: step.artifactType };
      if (!step.opportunityId) {
        // No problem yet: turn the work's customer reports into one, then commit to it as usual.
        setBusy(action.id);
        try {
          const created = await request({ action: "move-feedback", feedbackIds: step.feedbackIds ?? [], to: { type: "new_opportunity" }, reason: "Tracked from customer demand on Jira work." }) as { opportunityId?: string | null };
          if (!created.opportunityId) throw new Error("The problem could not be created. Try again.");
          await refresh();
          if (noCommitDocuments.includes(step.artifactType)) await draft(action.id, created.opportunityId, step.artifactType, "Now tracked as a Customer Problem.");
          else setDeciding({ opportunityId: created.opportunityId, choice: "accepted", then });
        } catch (error) {
          notify(error instanceof Error ? error.message : "The problem could not be created. Try again.", { tone: "error" });
        } finally { setBusy(null); }
        return;
      }
      const opportunity = snapshot.opportunities.find((item) => item.id === step.opportunityId);
      if (!opportunity) { notify("That problem is no longer open.", { tone: "warning" }); return; }
      if (opportunity.status !== "accepted" && !noCommitDocuments.includes(step.artifactType)) { setDeciding({ opportunityId: opportunity.id, choice: "accepted", then }); return; }
      await draft(action.id, opportunity.id, step.artifactType);
      return;
    }
    if (step.type === "decide") {
      const opportunity = snapshot.opportunities.find((item) => item.id === step.opportunityId);
      if (!opportunity) { notify("That problem is no longer open.", { tone: "warning" }); return; }
      setDeciding({ opportunityId: opportunity.id, choice: step.choice, reason });
      return;
    }
    if (step.type === "send_to_jira") { setPlanning(step.opportunityId); return; }
    if (step.type === "attach") {
      const written = snapshot.artifacts.find((item) => item.id === step.artifactId);
      if (!written) { notify("That document is no longer there.", { tone: "warning" }); return; }
      setBusy(action.id);
      try {
        const result = await call<{ ok?: boolean; error?: string }>("attachArtifactToIssue", {
          artifactId: written.id, issueKey: step.issueKey, title: written.title, version: written.currentVersion,
          content: documentMarkdown(written.content, written.citations),
        });
        if (result?.error) throw new Error(result.error);
        finish({ message: `Added the ${documentNoun(written.type)} to ${step.issueKey} as a comment.`, jira: { key: step.issueKey, url: step.issueUrl, children: [] }, problemId: step.opportunityId });
      } catch (error) {
        notify(error instanceof Error ? error.message : "That didn’t work. Try again.", { tone: "error" });
      } finally { setBusy(null); }
      return;
    }
    if (step.type !== "request") return;
    setBusy(action.id);
    try {
      const response = await request(step.body) as { opportunityId?: string | null } | null;
      await refresh();
      if (step.undo) notify(step.done, { undo: step.undo, request, onRefresh: refresh });
      const body = step.body as Record<string, unknown>;
      const problemId = typeof response?.opportunityId === "string" ? response.opportunityId : typeof body.opportunityId === "string" ? body.opportunityId : null;
      finish({ message: step.done, jira: null, problemId, hidQuestion: body.action === "dismiss-decision-card" });
    } catch (error) {
      notify(error instanceof Error ? error.message : "That didn’t work. Try again.", { tone: "error" });
    } finally { setBusy(null); }
  }

  const modals = (
    <ModalTransition>
      {deciding && decidingOpportunity ? (
        <Modal onClose={() => setDeciding(null)} width="medium">
          <ModalHeader><ModalTitle>{choiceTitle(deciding.choice, decidingOpportunity.title)}</ModalTitle></ModalHeader>
          <ModalBody>
            <DecisionPanel opportunity={decidingOpportunity} choice={deciding.choice} initialReason={deciding.reason} onCancel={() => setDeciding(null)} onDecided={(message) => {
              const accepted = deciding.choice === "accepted";
              const id = decidingOpportunity.id;
              const then = deciding.then;
              setDeciding(null);
              const decided: Outcome = { message, jira: null, problemId: id };
              // Committing already drafts the problem brief, so only other documents are drafted next.
              if (accepted && then && then.artifactType !== "Opportunity Brief") void draft(then.actionId, id, then.artifactType, message);
              else if (accepted && !then) { setCommitted(decided); setPlanning(id); }
              else finish(decided);
            }} />
          </ModalBody>
        </Modal>
      ) : null}
      {planning ? <PlanModal entityType="opportunity" entityId={planning} onClose={(published) => {
        const problemId = planning;
        setPlanning(null);
        setCommitted(null);
        if (published) {
          const created = `Created ${published.parent.key} in Jira${published.children.length ? ` with ${published.children.length} child ${published.children.length === 1 ? "issue" : "issues"}` : ""}.`;
          const message = `${committed ? `${committed.message} ` : ""}${created}${published.failed.length ? ` ${published.failed.length} could not be created.` : ""}${attachNote(published)}`;
          void refresh();
          finish({ message, jira: { key: published.parent.key, url: published.parent.url, children: published.children }, problemId });
        } else finish(committed);
      }} /> : null}
    </ModalTransition>
  );
  return { run, busy, modals, outcome, clearOutcome: () => setOutcome(null) };
}

/** What just happened, with links to what was created. Stays until the next action or until it's closed. */
export function OutcomeNotice({ outcome, onClose, actions }: { outcome: Outcome; onClose?: () => void; actions?: React.ReactNode }) {
  const { navigate } = useWorkspace();
  const children = outcome.jira?.children ?? [];
  return (
    <SectionMessage appearance="success" title={outcome.message}>
      <Stack space="space.150">
        {children.length > 0 ? (
          <List type="unordered">
            {children.map((child) => <ListItem key={child.key}>{child.url ? <Link href={child.url} openNewTab>{child.key}</Link> : child.key}{` ${child.title}`}</ListItem>)}
          </List>
        ) : null}
        <Inline space="space.100" shouldWrap>
          {outcome.document ? <Btn appearance="primary" onClick={() => navigate("artifacts", outcome.document!.id)}>{`Open the ${outcome.document.label === "PRD" ? "PRD" : outcome.document.label.toLowerCase()}`}</Btn> : null}
          {outcome.jira?.url ? <Btn appearance={outcome.document ? "default" : "primary"} iconBefore="shortcut" onClick={() => openUrl(outcome.jira!.url!)}>{`Open ${outcome.jira.key} in Jira`}</Btn> : null}
          {actions}
          {onClose ? <Btn appearance="subtle" onClick={onClose}>Close</Btn> : null}
        </Inline>
      </Stack>
    </SectionMessage>
  );
}

type Message = { role: "user" | "assistant"; content: string; actionId?: string | null; reason?: string; targetId?: string | null; menu?: boolean; state?: "waiting" | "confirmed" | "cancelled" };

// Starters for a question that isn't one problem's decision. "What can you do here?" is answered without the AI.
const questionStarters = ["Who is asking, and how much revenue?", "What did customers say?", "What can you do here?"];


/** Actions that open their own review step (a decision with its reason, or the Jira plan), so that step is the confirmation. */
function opensReview(action: QuickAction, opportunity: OpportunityView | null) {
  if (action.run.type === "decide" || action.run.type === "send_to_jira") return true;
  return action.run.type === "document" && !noCommitDocuments.includes(action.run.artifactType) && (!action.run.opportunityId || opportunity?.status !== "accepted");
}

function lowerFirst(text: string) {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

export function AskHappyMorse({ card, opportunity, workFeedback, actions, onRun, busy, title = "Ask Happy Morse", starters = questionStarters, preface }: {
  card: DecisionCard; opportunity: OpportunityView | null; workFeedback: FeedbackView[]; actions: QuickAction[];
  onRun: (action: QuickAction, reason?: string, targetId?: string | null) => void; busy: string | null;
  title?: string; starters?: string[]; preface?: React.ReactNode;
}) {
  const { snapshot } = useWorkspace();
  const otherProblems = opportunity ? snapshot.opportunities.filter((item) => item.id !== opportunity.id && item.status !== "merged").map((item) => ({ id: item.id, title: item.title })) : [];
  const problemOptions = otherProblems.map((item) => ({ label: item.title, value: item.id }));
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);
  const key = `${card.id}|${card.fingerprint}`;
  useEffect(() => { setMessages([]); setDraft(""); }, [key]);

  const say = (message: Message) => setMessages((current) => [...current, message]);
  const update = (index: number, change: Partial<Message>) => setMessages((current) => current.map((message, at) => at === index ? { ...message, ...change } : message));

  /**
   * Every change is shown first with what it does. A clear command that opens its own review step (a decision
   * with its reason, or the Jira plan) opens it right away, since that step is the confirmation. What the AI
   * suggests always waits for a Confirm click.
   */
  function propose(action: QuickAction, reason: string, lead?: string, targetId: string | null = null) {
    if (!lead && opensReview(action, opportunity)) {
      say({ role: "assistant", content: `${action.label}. ${action.consequence} Check the details and confirm.`, actionId: action.id, state: "confirmed" });
      onRun(action, reason);
      return;
    }
    // The AI's answer already explains the change, so only a plain command gets the description added.
    if (action.run.type === "combine") {
      const target = otherProblems.find((item) => item.id === targetId);
      say({ role: "assistant", content: lead ?? (target ? `I’ll combine it with “${target.title}”. ${action.consequence}` : `Which problem is it the same as? ${action.consequence}`), actionId: action.id, targetId: target?.id ?? null, state: "waiting" });
      return;
    }
    say({ role: "assistant", content: lead ?? `I’ll ${lowerFirst(actionPhrase(action.label))}. ${action.consequence}`, actionId: action.id, reason, state: "waiting" });
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message || thinking) return;
    const history = messages.filter((item) => !item.menu).map(({ role, content }) => ({ role, content }));
    say({ role: "user", content: message });
    setDraft("");
    const match = matchCommand(message, card, actions);
    if (match?.kind === "reply") { say({ role: "assistant", content: match.text }); return; }
    if (match?.kind === "menu") { say({ role: "assistant", content: "Here’s what I can do on this question. Pick one and I’ll show you what it does before anything changes.", menu: true }); return; }
    if (match?.kind === "action") { propose(actions.find((action) => action.id === match.actionId)!, match.reason, undefined, match.actionId === "combine" ? guessProblem(message, otherProblems) : null); return; }
    setThinking(true);
    type Reply = { answer?: string; actionId?: string | null; targetProblemId?: string | null; error?: string };
    const result: Reply = await call<Reply>("inboxChat", { context: agentContext(card, opportunity, actions, workFeedback, otherProblems), history, message })
      .catch((): Reply => ({ error: "unavailable" }));
    setThinking(false);
    const action = result.actionId ? actions.find((item) => item.id === result.actionId) : null;
    if (result.error || !result.answer) {
      // Never a dead end: when the AI can't answer, the real actions are one click away.
      say({ role: "assistant", content: "I couldn’t answer that just now. You can still pick what to do here, or ask again.", menu: true });
    } else if (action) {
      propose(action, "", result.answer, result.targetProblemId ?? (action.run.type === "combine" ? guessProblem(message, otherProblems) : null));
    } else {
      say({ role: "assistant", content: result.answer });
    }
  }

  return (
    <Section tone="happyMorse" title={title} description="Tell Happy Morse what to do, or ask about the evidence. Nothing changes until you confirm.">
      <Stack space="space.200">
        {preface}
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {starters.map((starter) => <Btn key={starter} appearance="happyMorse" iconBefore={/\?$/.test(starter) ? "question-circle" : undefined} spacing="compact" isDisabled={thinking || Boolean(busy)} onClick={() => { void send(starter); }}>{starter}</Btn>)}
        </Inline>
        {messages.map((message, index) => {
          const action = message.actionId ? actions.find((item) => item.id === message.actionId) : null;
          return (
            <Box key={index} xcss={message.role === "user" ? userBubble : agentBubble}>
              <Stack space="space.100">
                <Text size="small" weight="bold" color="color.text.subtle">{message.role === "user" ? "You" : "Happy Morse"}</Text>
                {chatLines(message.content).map((line, line_) => <Text key={line_}>{line}</Text>)}
                {message.menu ? (
                  <Inline space="space.100" shouldWrap>
                    {actions.map((item) => <Btn key={item.id} spacing="compact" isDisabled={Boolean(busy) || thinking} onClick={() => { say({ role: "user", content: item.label }); propose(item, ""); }}>{item.label}</Btn>)}
                  </Inline>
                ) : null}
                {action && message.state === "waiting" ? (
                  <Stack space="space.100">
                    {action.run.type === "combine" ? (
                      <Box xcss={searchBox}><Select options={problemOptions} placeholder="Choose the problem to keep" value={problemOptions.find((item) => item.value === message.targetId) ?? null} onChange={(value: { value: string } | null) => update(index, { targetId: value?.value ?? null })} /></Box>
                    ) : null}
                    <Inline space="space.100">
                      <Btn appearance="primary" isDisabled={Boolean(busy) || (action.run.type === "combine" && !message.targetId)} onClick={() => { update(index, { state: "confirmed" }); onRun(action, message.reason, message.targetId ?? null); }}>{action.run.type === "combine" ? "Confirm: Combine" : `Confirm: ${actionPhrase(action.label)}`}</Btn>
                      <Btn appearance="subtle" isDisabled={Boolean(busy)} onClick={() => update(index, { state: "cancelled" })}>Cancel</Btn>
                    </Inline>
                  </Stack>
                ) : null}
                {action && message.state === "confirmed" && busy === action.id ? <Inline space="space.100" alignBlock="center"><Spinner size="small" label="Working" /><Text size="small" color="color.text.subtle">{action.run.type === "document" ? "Drafting… (up to a minute)" : "Working…"}</Text></Inline> : null}
                {action && message.state === "cancelled" ? <Text size="small" color="color.text.subtle">Cancelled. Nothing changed.</Text> : null}
              </Stack>
            </Box>
          );
        })}
        {thinking ? <Inline space="space.100" alignBlock="center"><Spinner size="small" label="Thinking" /><Text color="color.text.subtle">Happy Morse is reading the reports…</Text></Inline> : null}
        <Stack space="space.100">
          <TextArea placeholder="For example: “Commit this”, “Decline, it’s out of scope”, “Write a PRD” or “Add it to Jira”" value={draft} minimumRows={2} onChange={(event) => setDraft(event.target.value)} />
          <Inline space="space.100">
            <Btn appearance="discovery" iconBefore="send" isDisabled={thinking || !draft.trim()} onClick={() => { void send(draft); }}>Send</Btn>
            {messages.length > 0 ? <Btn appearance="subtle" isDisabled={thinking} onClick={() => setMessages([])}>Start over</Btn> : null}
          </Inline>
        </Stack>
      </Stack>
    </Section>
  );
}

const workCardKinds = new Set<DecisionCard["kind"]>(["work_demand", "shipped_work_demand"]);

function Review({ card, onAnswered }: { card: DecisionCard; onAnswered: (outcome: Outcome) => void }) {
  const { snapshot, navigate, request, refresh } = useWorkspace();
  const opportunity = cardOpportunity(card, snapshot.opportunities, snapshot.feedback);
  const workFeedback = opportunity ? [] : cardWorkFeedback(card, snapshot.feedback);
  const actions = quickActionsFor(card, opportunity, workFeedback.map((item) => item.id), opportunity ? snapshot.artifacts.filter((item) => item.opportunityId === opportunity.id) : []);
  const { run, busy, modals } = useRunner((outcome) => {
    if (!outcome) return;
    onAnswered(outcome);
    // Acting on Jira work answers its question, so it leaves the inbox until customer demand changes.
    if (workCardKinds.has(card.kind) && !outcome.hidQuestion) {
      void request({ action: "dismiss-decision-card", cardId: card.id, fingerprint: card.fingerprint }).then(() => refresh()).catch(() => undefined);
    }
  });

  const bullets = withoutRepeatedFacts(card.explanation.bullets, card.evidence).slice(0, 4);
  const work = card.primary.kind === "open_work" ? card.primary : card.secondary.find((action) => action.kind === "open_work");
  const link = card.secondary.find((action) => action.kind === "open_url");
  // A Jira work question reads like a problem's page: the same tabbed card, then the chat.
  const workItem = workCardKinds.has(card.kind) && work && work.kind === "open_work" ? snapshot.productContext.find((item) => item.id === work.contextItemId) ?? null : null;
  const workReports: Report[] = workItem ? cardWorkFeedback(card, snapshot.feedback).map((item) => ({
    id: item.id, customerName: item.customerName, company: item.company, feedbackText: item.feedbackText, occurredAt: item.occurredAt,
    arr: item.account?.arr ?? null, segment: item.account?.segment ?? null, severity: item.analysis?.severity ?? null,
  })) : [];
  return (
    <Stack space="space.300">
      <PageHeader
        back={{ label: "Back to Decision Inbox", onClick: () => navigate("inbox") }}
        meta={<><Lozenge appearance="inprogress">{card.badge}</Lozenge><Text size="small" color="color.text.subtle">{formatDate(card.occurredAt)}</Text></>}
        title={card.question}
        description={workItem ? card.view.text : card.kind === "revisit" ? card.summary : undefined}
        actions={<>
          {opportunity
            ? <Btn onClick={() => navigate("inbox", opportunity.id)}>Open problem</Btn>
            : work && work.kind === "open_work" ? <Btn onClick={() => navigate("backlog", work.contextItemId)}>Open work item</Btn> : null}
          {link && link.kind === "open_url" ? <Btn iconBefore="shortcut" onClick={() => openUrl(link.url)}>{link.label}</Btn> : null}
        </>}
      />

      {workItem ? (
        <DetailTabs id={`question-${card.id}`} tabs={[
          { name: "Customers", count: new Set(workReports.map((item) => item.company.trim().toLowerCase())).size, content: <CustomersTable reports={workReports} currency={workItem.demand.currency} notes={bullets} /> },
          { name: "Jira work", count: 1, content: <JiraTable rows={[workRow(workItem)]} empty="" /> },
          { name: "Activity", count: null, content: <ActivityTable items={workActivity(workItem, workReports)} /> },
        ]} />
      ) : (
        <Section title="What Happy Morse found" description={card.view.text}>
          <Facts items={card.evidence} />
          {bullets.length > 0 ? (
            <Stack space="space.050">
              <Text size="small" weight="semibold" color="color.text.subtle">{card.explanation.title}</Text>
              <List type="unordered">{bullets.map((line) => <ListItem key={line}>{line}</ListItem>)}</List>
            </Stack>
          ) : null}
          {card.quotes.length > 0 ? (
            <Stack space="space.100">
              <Text size="small" weight="semibold" color="color.text.subtle">What customers said</Text>
              {card.quotes.slice(0, 2).map((quote) => <Quote key={quote.text} text={quote.text} who={quote.who} />)}
            </Stack>
          ) : null}
        </Section>
      )}

      <AskHappyMorse card={card} opportunity={opportunity} workFeedback={workFeedback} actions={actions} onRun={(action, reason) => { void run(action, reason); }} busy={busy} />
      {modals}
    </Stack>
  );
}

/** The page a question shows once it's answered: what happened, links to it, and the way back. */
function Answered({ question, outcome }: { question: string; outcome: Outcome }) {
  const { navigate } = useWorkspace();
  return (
    <Stack space="space.300">
      <PageHeader back={{ label: "Back to Decision Inbox", onClick: () => navigate("inbox") }} title={question} />
      <OutcomeNotice outcome={outcome} actions={<>
        {outcome.problemId ? <Btn onClick={() => navigate("inbox", outcome.problemId!)}>Open problem</Btn> : null}
        <Btn onClick={() => navigate("inbox")}>Back to Decision Inbox</Btn>
      </>} />
    </Stack>
  );
}

/** A problem's own question: its inbox card, or one built from the problem so its page can always be decided from the chat. */
export function problemQuestion(opportunity: OpportunityView, card: DecisionCard | null): { card: DecisionCard; builtIn: boolean } {
  if (card) return { card, builtIn: false };
  const reopen = opportunity.status === "deferred" || opportunity.status === "rejected" || opportunity.status === "reconsider";
  return {
    builtIn: true,
    card: {
      id: `problem:${opportunity.id}`, fingerprint: `${opportunity.status}:${opportunity.feedbackCount}`, kind: reopen ? "revisit" : "new_problem",
      category: "product_decision", badge: "", question: opportunity.title, subject: opportunity.title,
      summary: opportunity.summary || opportunity.problemStatement, view: { text: opportunity.problemStatement || opportunity.headline },
      recommendation: "none", evidence: [], quotes: opportunity.supportingFeedback.slice(0, 5).map((item) => ({ text: item.feedbackText, who: `${item.customerName} · ${item.company}` })),
      explanation: { title: "", bullets: [], detail: null }, consequence: "", outcome: { source: "", verb: "", destination: "" },
      primaryRecommended: false, rank: 0, occurredAt: opportunity.lastSeenAt ?? opportunity.firstSeenAt,
      primary: { kind: "open_problem", label: "Review problem", opportunityId: opportunity.id }, secondary: [],
    } as DecisionCard,
  };
}

/** Ask Happy Morse on a problem's page: the one place to decide on it, draft its documents and create its Jira work. */

export function ProblemChat({ opportunity, card, preface }: { opportunity: OpportunityView; card: DecisionCard | null; preface?: React.ReactNode }) {
  const { refresh, snapshot } = useWorkspace();
  const question = problemQuestion(opportunity, card);
  // A built-in question has nothing in the inbox to clear, so it can't offer "Nothing to do".
  const actions = quickActionsFor(question.card, opportunity, [], snapshot.artifacts.filter((item) => item.opportunityId === opportunity.id)).filter((action) => !(question.builtIn && action.id === "dismiss"));
  const { run, busy, modals, outcome, clearOutcome } = useRunner(() => { void refresh(); });
  useEffect(() => { clearOutcome(); }, [opportunity.id]);
  return (
    <>
      {outcome ? <OutcomeNotice outcome={outcome} onClose={clearOutcome} /> : null}
      <AskHappyMorse card={question.card} opportunity={opportunity} workFeedback={[]} actions={actions} onRun={(action, reason, targetId) => { void run(action, reason, targetId); }} busy={busy}
        title={problemChatTitle(opportunity.status)} starters={problemStarters(opportunity.status)} preface={preface} />
      {modals}
    </>
  );
}

/** Housekeeping on a problem (a possible duplicate, a report that may not belong), answered right on its page. */
export function ProblemChecks({ opportunity, checks }: { opportunity: OpportunityView; checks: DecisionCard[] }) {
  const { refresh } = useWorkspace();
  const { run, busy, modals, outcome, clearOutcome } = useRunner(() => { void refresh(); });
  useEffect(() => { clearOutcome(); }, [opportunity.id]);
  // Like the chat, an answer shows what it will change and waits for Confirm.
  const [pending, setPending] = useState<{ checkId: string; action: QuickAction } | null>(null);
  useEffect(() => { setPending(null); }, [opportunity.id]);
  const notice = outcome ? <OutcomeNotice outcome={outcome} onClose={clearOutcome} /> : null;
  if (checks.length === 0) return notice;
  return (
    <Section title="Check this" description="Happy Morse isn’t sure about these. Nothing changes until you confirm.">
      <Stack space="space.200">
        {notice}
        {checks.map((check) => {
          const actions = quickActionsFor(check, opportunity).filter((action) => action.id === "primary" || action.id.startsWith("secondary-"));
          const chosen = pending?.checkId === check.id ? pending.action : null;
          return (
            <Stack key={check.id} space="space.100">
              <Text weight="semibold">{check.question}</Text>
              {check.summary ? <Text size="small" color="color.text.subtle">{check.summary}</Text> : null}
              {chosen ? (
                <Stack space="space.100">
                  <Text>{chosen.consequence}</Text>
                  <Inline space="space.100">
                    <Btn appearance="primary" isDisabled={Boolean(busy)} onClick={() => { setPending(null); void run(chosen); }}>{`Confirm: ${actionPhrase(chosen.label)}`}</Btn>
                    <Btn appearance="subtle" isDisabled={Boolean(busy)} onClick={() => setPending(null)}>Cancel</Btn>
                  </Inline>
                </Stack>
              ) : (
                <Inline space="space.100" shouldWrap>
                  {actions.map((action) => <Btn key={action.id} isDisabled={Boolean(busy)} onClick={() => setPending({ checkId: check.id, action })}>{busy === action.id ? "Working…" : action.label}</Btn>)}
                </Inline>
              )}
            </Stack>
          );
        })}
      </Stack>
      {modals}
    </Section>
  );
}

export function InboxPage({ selectedId }: { selectedId?: string }) {
  const { snapshot, request, refresh, navigate, user } = useWorkspace();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<InboxStatus>("needs");
  const [sort, setSort] = useState<InboxSort>("needs");
  // A question answered on this page: it stays open showing what happened instead of jumping back to the list.
  const [answered, setAnswered] = useState<{ cardId: string; question: string; outcome: Outcome } | null>(null);
  const cards = snapshot.decisionCards;
  if (selectedId && answered?.cardId === selectedId) return <Answered question={answered.question} outcome={answered.outcome} />;
  if (selectedId) {
    const problem = snapshot.opportunities.find((item) => item.id === selectedId);
    if (problem) return <ProblemDetail opportunity={problem} />;
    const card = cards.find((item) => item.id === selectedId);
    // A decision on one problem opens that problem's page.
    const cardProblem = card && problemCardKinds.has(card.kind) ? snapshot.opportunities.find((item) => item.id === cardOpportunityId(card)) : null;
    if (cardProblem) return <ProblemDetail opportunity={cardProblem} />;
    if (card) return <Review card={card} onAnswered={(outcome) => setAnswered({ cardId: card.id, question: card.question, outcome })} />;
    return (
      <Stack space="space.300">
        <PageHeader back={{ label: "Back to Decision Inbox", onClick: () => navigate("inbox") }} title="Decision Inbox" />
        <EmptyState header="This question has been answered" description="It’s no longer in your inbox." primaryAction={<Button appearance="primary" onClick={() => navigate("inbox")}>Back to the inbox</Button>} />
      </Stack>
    );
  }
  const rows = buildInboxRows(snapshot.opportunities, cards);
  const counts = new Map(statusOptions.map((option) => [option.value, rows.filter((row) => matchesStatus(row, option.value)).length]));
  const search = query.trim().toLowerCase();
  const filtered = sortRows(rows.filter((row) => matchesStatus(row, status) && (!search || row.searchText.includes(search))), sort);
  const needs = counts.get("needs") ?? 0;
  // Labels say why something is waiting on you, so the Decided view leaves them out.
  const showLabels = status !== "decided";
  const statusSelect = statusOptions.map((option) => ({ label: `${option.label} (${counts.get(option.value) ?? 0})`, value: option.value }));
  const sortSelect = sortOptions.map((option) => ({ label: `Sort: ${option.label}`, value: option.value }));

  return (
    <Stack space="space.300">
      <PageHeader
        title="Decision Inbox"
        description={`${greeting()}, ${user.name.split(" ")[0]}. ${needs === 0 ? "Nothing needs a decision right now." : `${needs} ${needs === 1 ? "problem needs" : "problems need"} your decision. Open one and tell Happy Morse what to do.`}`}
      />
      <WorkspaceStatusNotice snapshot={snapshot} request={request} onRefresh={refresh} />
      {rows.length === 0 ? (
        <EmptyState header="No customer problems yet" description="Customer reports from Jira Service Management, Customer feedback issues and CSV imports are grouped into problems here automatically." />
      ) : (
        <Section>
          <Toolbar count={`${filtered.length} of ${rows.length}`}>
            <Box xcss={searchBox}><Textfield placeholder="Search problems or companies" value={query} onChange={(event) => setQuery(event.target.value)} /></Box>
            <Box xcss={filterBox}><Select options={statusSelect} value={statusSelect.find((item) => item.value === status)} onChange={(value: { value: InboxStatus } | null) => setStatus(value?.value ?? "needs")} /></Box>
            <Box xcss={filterBox}><Select options={sortSelect} value={sortSelect.find((item) => item.value === sort)} onChange={(value: { value: InboxSort } | null) => setSort(value?.value ?? "needs")} /></Box>
          </Toolbar>
          <Text size="small" color="color.text.subtle">{sortOptions.find((option) => option.value === sort)!.explain}</Text>
          <DataTable
            head={{ cells: [
              { key: "problem", content: "Problem", width: showLabels ? 46 : 56 },
              { key: "companies", content: "Companies", width: showLabels ? 11 : 14 },
              { key: "arr", content: "ARR affected", width: showLabels ? 12 : 15 },
              { key: "last", content: "Last report", width: showLabels ? 13 : 15 },
              ...(showLabels ? [{ key: "status", content: "Labels", width: 18 }] : []),
            ] }}
            rows={filtered.map((row) => ({
              key: row.id,
              cells: [
                { key: "problem", content: <Cell main={<TitleLink onClick={() => navigate("inbox", row.target.kind === "problem" ? row.target.opportunityId : row.target.cardId)}>{row.title}</TitleLink>} sub={row.sub} /> },
                { key: "companies", content: <Text>{row.companies ? String(row.companies) : "–"}</Text> },
                { key: "arr", content: <Text>{formatMoney(row.arr, row.currency) || "–"}</Text> },
                { key: "last", content: <Text>{row.lastSeenAt ? formatAgo(row.lastSeenAt) : "–"}</Text> },
                ...(showLabels ? [{ key: "status", content: (
                  <CellTags>
                    {row.status === "question" ? <Lozenge appearance="inprogress">Question</Lozenge> : <StatusLozenge status={row.status} />}
                    {row.reason ? <Lozenge appearance={row.needsYou ? "inprogress" : "default"}>{row.reason}</Lozenge> : null}
                  </CellTags>
                ) }] : []),
              ],
            }))}
            emptyView={status === "needs" && !search
              ? <EmptyState header="You’re done for now" description="Every customer problem has a decision. Happy Morse brings one back here when customers raise it again." />
              : <Text color="color.text.subtle">{search ? "Nothing matches your search." : "Nothing decided yet."}</Text>}
            rowsPerPage={25}
          />
        </Section>
      )}
    </Stack>
  );
}
