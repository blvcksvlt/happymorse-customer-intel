import React, { useEffect, useRef, useState } from "react";
import { Box, Button, EmptyState, Heading, Inline, List, ListItem, Lozenge, Modal, ModalBody, ModalHeader, ModalTitle, ModalTransition, Select, Spinner, Stack, Text, TextArea, Textfield, xcss } from "@forge/react";
import type { ArtifactType, DecisionCard, DecisionCardCategory, FeedbackView, OpportunityView } from "../../shared/contracts";
import { call } from "../call";
import { useWorkspace } from "./workspace";
import { formatDate, formatMoney } from "./format";
import { Btn, Facts, PageHeader, Quote, Section, Toolbar, WorkspaceStatusNotice, filterBox, notify, openUrl, panel, searchBox } from "./ui";
import { type QuickAction, acceptPicks, cardOpportunity, cardWorkFeedback, defaultPicks, quickActionsFor } from "./quick-actions";
import { DecisionPanel, choiceTitle, type Choice } from "./problems";
import { PlanModal } from "./send-to-jira";
import { documentLabel } from "./documents";

// Decision Inbox: the questions Happy Morse needs a person to answer, most important first.
// Review shows what Happy Morse found, a Quick decision with two buttons the agent picks from a fixed
// list of real actions, and a chat for digging in or asking for a different decision.

// Each option is one tile: its button with what it does right under it, so text and button can't be mixed up.
const rowLabel = xcss({ width: "48px" });
const optionTile = xcss({ width: "calc(50% - 8px)", padding: "space.200", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border", backgroundColor: "elevation.surface" });

const categories: Array<{ id: DecisionCardCategory; label: string }> = [
  { id: "product_decision", label: "Product decisions" },
  { id: "evidence", label: "Where evidence belongs" },
  { id: "existing_work", label: "Work needing attention" },
];

// Chat turns: the person's on a light grey fill, Happy Morse's on white with a border, both full width.
const userBubble = xcss({ padding: "space.150", borderRadius: "border.radius.200", backgroundColor: "color.background.neutral.subtle", marginInlineStart: "space.600" });
const agentBubble = xcss({ padding: "space.150", borderRadius: "border.radius.200", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border", marginInlineEnd: "space.600" });

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function reasonLine(card: DecisionCard) {
  return card.evidence.slice(0, 4).map((item) => `${item.label}: ${item.value}`).join(" · ");
}

function agentContext(card: DecisionCard, opportunity: OpportunityView | null, actions: QuickAction[], workFeedback: FeedbackView[] = []) {
  return {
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

/** Runs one of the card's real actions. Decisions open the usual decision panel, so a commit is always challenged first. */
function useRunner(onFinished: () => void) {
  const { request, refresh, snapshot } = useWorkspace();
  const [busy, setBusy] = useState<string | null>(null);
  // `then` is a document to draft once the commit is recorded, when the PM asked for one on an open problem.
  // Kept by id and read from the snapshot, so a problem created a moment ago is found after the refresh.
  const [deciding, setDeciding] = useState<{ opportunityId: string; choice: Choice; then?: { actionId: string; artifactType: ArtifactType } } | null>(null);
  const decidingOpportunity = deciding ? snapshot.opportunities.find((item) => item.id === deciding.opportunityId) ?? null : null;
  const [planning, setPlanning] = useState<string | null>(null);
  const { navigate } = useWorkspace();

  async function draft(actionId: string, opportunityId: string, artifactType: ArtifactType) {
    setBusy(actionId);
    try {
      const created = await request({ action: "generate-artifact", opportunityId, artifactType }) as { artifactId?: string; id?: string };
      await refresh();
      const id = created.artifactId ?? created.id;
      notify(`${documentLabel(artifactType)} drafted. It’s in Artifacts.`);
      if (id) navigate("artifacts", String(id));
    } catch (error) {
      notify(error instanceof Error ? error.message : "The document could not be drafted. Try again.", { tone: "error" });
    } finally { setBusy(null); }
  }

  async function run(action: QuickAction) {
    const step = action.run;
    if (step.type === "document") {
      const then = { actionId: action.id, artifactType: step.artifactType };
      if (!step.opportunityId) {
        // No problem yet: turn the work's customer reports into one, then commit to it as usual.
        setBusy(action.id);
        try {
          const created = await request({ action: "move-feedback", feedbackIds: step.feedbackIds ?? [], to: { type: "new_opportunity" }, reason: "Tracked from customer demand on Jira work." }) as { opportunityId?: string | null };
          if (!created.opportunityId) throw new Error("The problem could not be created. Try again.");
          await refresh();
          notify("Now tracked as a Customer Problem.");
          setDeciding({ opportunityId: created.opportunityId, choice: "accepted", then });
        } catch (error) {
          notify(error instanceof Error ? error.message : "The problem could not be created. Try again.", { tone: "error" });
        } finally { setBusy(null); }
        return;
      }
      const opportunity = snapshot.opportunities.find((item) => item.id === step.opportunityId);
      if (!opportunity) { notify("That problem is no longer open.", { tone: "warning" }); return; }
      if (opportunity.status !== "accepted") { setDeciding({ opportunityId: opportunity.id, choice: "accepted", then }); return; }
      await draft(action.id, opportunity.id, step.artifactType);
      return;
    }
    if (step.type === "decide") {
      const opportunity = snapshot.opportunities.find((item) => item.id === step.opportunityId);
      if (!opportunity) { notify("That problem is no longer open.", { tone: "warning" }); return; }
      setDeciding({ opportunityId: opportunity.id, choice: step.choice });
      return;
    }
    if (step.type === "send_to_jira") { setPlanning(step.opportunityId); return; }
    setBusy(action.id);
    try {
      await request(step.body);
      await refresh();
      notify(step.done, { undo: step.undo, request, onRefresh: refresh });
      onFinished();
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
            <DecisionPanel opportunity={decidingOpportunity} choice={deciding.choice} onCancel={() => setDeciding(null)} onDecided={(message) => {
              const accepted = deciding.choice === "accepted";
              const id = decidingOpportunity.id;
              const then = deciding.then;
              setDeciding(null);
              notify(message);
              if (accepted && then) void draft(then.actionId, id, then.artifactType);
              else if (accepted) setPlanning(id);
              else onFinished();
            }} />
          </ModalBody>
        </Modal>
      ) : null}
      {planning ? <PlanModal entityType="opportunity" entityId={planning} onClose={(published) => {
        setPlanning(null);
        if (published) notify(`Created ${published.parent.key} with ${published.children.length} child ${published.children.length === 1 ? "issue" : "issues"} in Jira${published.failed.length ? `; ${published.failed.length} could not be created` : ""}.`);
        onFinished();
      }} /> : null}
    </ModalTransition>
  );
  return { run, busy, modals };
}

type Message = { role: "user" | "assistant"; content: string; actionId?: string | null };

// The same buttons on every question, so it's clear what Happy Morse can do and answer.
const doThese: Array<{ label: string; type: ArtifactType }> = [
  { label: "Write a PRD", type: "PRD" },
  { label: "Write a problem brief", type: "Opportunity Brief" },
  { label: "Write user stories", type: "User Stories" },
  { label: "Write acceptance criteria", type: "Acceptance Criteria" },
];
const starters = ["Who is asking, and how much revenue?", "What did customers say?", "What else could I do here?"];

function AskHappyMorse({ card, opportunity, workFeedback, actions, onRun, busy }: { card: DecisionCard; opportunity: OpportunityView | null; workFeedback: FeedbackView[]; actions: QuickAction[]; onRun: (action: QuickAction) => void; busy: string | null }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);

  async function send(text: string) {
    const message = text.trim();
    if (!message || thinking) return;
    const history = messages.map(({ role, content }) => ({ role, content }));
    setMessages((current) => [...current, { role: "user", content: message }]);
    setDraft("");
    setThinking(true);
    type Reply = { answer?: string; actionId?: string | null; error?: string };
    const result: Reply = await call<Reply>("inboxChat", { context: agentContext(card, opportunity, actions, workFeedback), history, message })
      .catch((): Reply => ({ error: "Happy Morse couldn’t answer. Try again." }));
    setThinking(false);
    setMessages((current) => [...current, result.error ? { role: "assistant", content: result.error } : { role: "assistant", content: result.answer ?? "", actionId: result.actionId ?? null }]);
  }

  return (
    <Section tone="happyMorse" title="Ask Happy Morse" description="Ask a question or tell it what to do. It checks with you before changing anything.">
      <Stack space="space.200">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Box xcss={rowLabel}><Text size="small" weight="semibold" color="color.text.subtle">Draft</Text></Box>
          {doThese.map((item) => {
            const action = actions.find((candidate) => candidate.run.type === "document" && candidate.run.artifactType === item.type);
            return <Btn key={item.label} appearance="happyMorse" iconBefore="page" spacing="compact" isDisabled={Boolean(busy) || thinking} onClick={() => { if (action) onRun(action); else void send(`${item.label} for this`); }}>{action && busy === action.id ? "Drafting…" : item.label}</Btn>;
          })}
        </Inline>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Box xcss={rowLabel}><Text size="small" weight="semibold" color="color.text.subtle">Ask</Text></Box>
          {starters.map((starter) => <Btn key={starter} appearance="happyMorse" iconBefore="question-circle" spacing="compact" isDisabled={thinking} onClick={() => { void send(starter); }}>{starter}</Btn>)}
        </Inline>
        {messages.map((message, index) => {
          const action = message.actionId ? actions.find((item) => item.id === message.actionId) : null;
          return (
            <Box key={index} xcss={message.role === "user" ? userBubble : agentBubble}>
              <Stack space="space.100">
                <Text size="small" weight="bold" color="color.text.subtle">{message.role === "user" ? "You" : "Happy Morse"}</Text>
                {message.content.split(/\n+/).map((line) => line.trim()).filter(Boolean).map((line, line_) => <Text key={line_}>{line}</Text>)}
                {action ? (
                  <Stack space="space.050">
                    <Inline><Btn appearance="discovery" isDisabled={Boolean(busy)} onClick={() => onRun(action)}>{busy === action.id ? (action.run.type === "document" ? "Drafting… (up to a minute)" : "Working…") : `Do it: ${action.label}`}</Btn></Inline>
                    <Text size="small" color="color.text.subtle">{action.consequence}</Text>
                  </Stack>
                ) : null}
              </Stack>
            </Box>
          );
        })}
        {thinking ? <Inline space="space.100" alignBlock="center"><Spinner size="small" label="Thinking" /><Text color="color.text.subtle">Happy Morse is reading the reports…</Text></Inline> : null}
        <Stack space="space.100">
          <TextArea placeholder="For example: “Write user stories for this” or “Decline it, it’s out of scope”" value={draft} minimumRows={2} onChange={(event) => setDraft(event.target.value)} />
          <Inline space="space.100">
            <Btn appearance="discovery" iconBefore="send" isDisabled={thinking || !draft.trim()} onClick={() => { void send(draft); }}>Send</Btn>
            {messages.length > 0 ? <Btn appearance="subtle" isDisabled={thinking} onClick={() => setMessages([])}>Start over</Btn> : null}
          </Inline>
        </Stack>
      </Stack>
    </Section>
  );
}

function Review({ card }: { card: DecisionCard }) {
  const { snapshot, navigate } = useWorkspace();
  const opportunity = cardOpportunity(card, snapshot.opportunities, snapshot.feedback);
  const workFeedback = opportunity ? [] : cardWorkFeedback(card, snapshot.feedback);
  const actions = quickActionsFor(card, opportunity, workFeedback.map((item) => item.id));
  const fallback = defaultPicks(card, actions).map((id) => ({ id, label: actions.find((action) => action.id === id)!.label }));
  const [picks, setPicks] = useState(fallback);
  const [picking, setPicking] = useState(true);
  const key = `${card.id}|${card.fingerprint}`;
  const loaded = useRef<string | null>(null);
  const { run, busy, modals } = useRunner(() => navigate("inbox"));

  useEffect(() => {
    if (loaded.current === key) return;
    loaded.current = key;
    setPicks(fallback);
    setPicking(true);
    call<{ choices?: unknown; error?: string }>("pickQuickDecisions", { context: agentContext(card, opportunity, actions, workFeedback) })
      .then((result) => { const accepted = acceptPicks(result.choices, actions); if (accepted) setPicks(accepted); })
      .catch(() => undefined)
      .finally(() => setPicking(false));
  }, [key]);

  const work = card.primary.kind === "open_work" ? card.primary : card.secondary.find((action) => action.kind === "open_work");
  const link = card.secondary.find((action) => action.kind === "open_url");
  return (
    <Stack space="space.300">
      <PageHeader
        back={{ label: "Back to Decision Inbox", onClick: () => navigate("inbox") }}
        meta={<><Lozenge appearance="inprogress">{card.badge}</Lozenge><Text size="small" color="color.text.subtle">{formatDate(card.occurredAt)}</Text></>}
        title={card.question}
        description={card.summary}
        actions={<>
          {opportunity
            ? <Btn onClick={() => navigate("problems", opportunity.id)}>Open problem</Btn>
            : work && work.kind === "open_work" ? <Btn onClick={() => navigate("backlog", work.contextItemId)}>Open work item</Btn> : null}
          {link && link.kind === "open_url" ? <Btn iconBefore="shortcut" onClick={() => openUrl(link.url)}>{link.label}</Btn> : null}
        </>}
      />

      <Section title="What Happy Morse found" description={card.view.text}>
        <Facts items={card.evidence} />
        {card.explanation.bullets.length > 0 ? (
          <Stack space="space.050">
            <Text size="small" weight="semibold" color="color.text.subtle">{card.explanation.title}</Text>
            <List type="unordered">{card.explanation.bullets.slice(0, 4).map((line) => <ListItem key={line}>{line}</ListItem>)}</List>
          </Stack>
        ) : null}
        {card.quotes.length > 0 ? (
          <Stack space="space.100">
            <Text size="small" weight="semibold" color="color.text.subtle">What customers said</Text>
            {card.quotes.slice(0, 2).map((quote) => <Quote key={quote.text} text={quote.text} who={quote.who} />)}
          </Stack>
        ) : null}
      </Section>

      <Section
        tone="decide"
        title="Decide"
        description={picking ? "Happy Morse is choosing the two best options…" : "Happy Morse suggests these two. For anything else, use Ask Happy Morse below."}
      >
        <Inline space="space.200" alignBlock="stretch">
          {picks.map((pick, index) => {
            const action = actions.find((item) => item.id === pick.id)!;
            return (
              <Box key={pick.id} xcss={optionTile}>
                <Stack space="space.100">
                  <Btn shouldFitContainer appearance={index === 0 ? "primary" : "default"} isDisabled={Boolean(busy)} onClick={() => { void run(action); }}>{busy === action.id ? "Working…" : pick.label}</Btn>
                  <Text size="small" color="color.text.subtle">{action.consequence}</Text>
                </Stack>
              </Box>
            );
          })}
        </Inline>
      </Section>

      <AskHappyMorse card={card} opportunity={opportunity} workFeedback={workFeedback} actions={actions} onRun={(action) => { void run(action); }} busy={busy} />
      {modals}
    </Stack>
  );
}

export function InboxPage({ selectedId }: { selectedId?: string }) {
  const { snapshot, request, refresh, navigate, user } = useWorkspace();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<DecisionCardCategory | "all">("all");
  const cards = snapshot.decisionCards;
  if (selectedId) {
    const card = cards.find((item) => item.id === selectedId);
    if (card) return <Review card={card} />;
    return (
      <Stack space="space.300">
        <PageHeader back={{ label: "Back to Decision Inbox", onClick: () => navigate("inbox") }} title="Decision Inbox" />
        <EmptyState header="This question has been answered" description="It’s no longer in your inbox." primaryAction={<Button appearance="primary" onClick={() => navigate("inbox")}>Back to the inbox</Button>} />
      </Stack>
    );
  }
  const search = query.trim().toLowerCase();
  const filtered = cards.filter((card) => (category === "all" || card.category === category)
    && (!search || [card.question, card.subject, card.summary, card.badge, ...card.quotes.flatMap((quote) => [quote.text, quote.who])]
      .some((value) => value.toLowerCase().includes(search))));
  const openProblems = snapshot.opportunities.filter((item) => ["emerging", "needs_review"].includes(item.status)).length;
  const options = [{ label: "All questions", value: "all" }, ...categories.filter((item) => cards.some((card) => card.category === item.id)).map((item) => ({ label: item.label, value: item.id }))];

  return (
    <Stack space="space.300">
      <PageHeader
        title="Decision Inbox"
        description={`${greeting()}, ${user.name.split(" ")[0]}. ${cards.length === 0 ? "Nothing needs you right now." : `${cards.length} ${cards.length === 1 ? "question needs" : "questions need"} your judgement, most important first.`}`}
      />
      <WorkspaceStatusNotice snapshot={snapshot} request={request} onRefresh={refresh} />
      {cards.length === 0 ? (
        <EmptyState
          header="You’re done for now"
          description="Nothing needs a decision. Happy Morse files what it is sure about on its own, and asks you here when it is not."
          primaryAction={openProblems > 0 ? <Button appearance="primary" onClick={() => navigate("problems")}>{`Browse ${openProblems} smaller ${openProblems === 1 ? "problem" : "problems"}`}</Button> : undefined}
        />
      ) : (
        <Stack space="space.200">
          <Toolbar count={`${filtered.length} of ${cards.length}`}>
            <Box xcss={searchBox}><Textfield placeholder="Search problems, customers or work items" value={query} onChange={(event) => setQuery(event.target.value)} /></Box>
            <Box xcss={filterBox}>
              <Select options={options} value={options.find((item) => item.value === category)} onChange={(value: { value: string } | null) => setCategory((value?.value ?? "all") as DecisionCardCategory | "all")} />
            </Box>
          </Toolbar>
          {filtered.map((card) => (
            <Box key={card.id} xcss={panel}>
              <Inline spread="space-between" alignBlock="center" space="space.300">
                <Stack space="space.100">
                  <Inline space="space.100" alignBlock="center">
                    <Lozenge appearance="inprogress">{card.badge}</Lozenge>
                    <Text size="small" color="color.text.subtle">{formatDate(card.occurredAt)}</Text>
                  </Inline>
                  <Heading size="small">{card.question}</Heading>
                  {reasonLine(card) ? <Text size="small" color="color.text.subtle">{reasonLine(card)}</Text> : null}
                </Stack>
                <Btn iconAfter="arrow-right" onClick={() => navigate("inbox", card.id)}>Review</Btn>
              </Inline>
            </Box>
          ))}
          {filtered.length === 0 ? (
            <EmptyState header="No questions match these filters" description="Change the search or the kind of question to see more."
              primaryAction={<Button appearance="primary" onClick={() => { setQuery(""); setCategory("all"); }}>Clear filters</Button>} />
          ) : null}
        </Stack>
      )}
    </Stack>
  );
}
