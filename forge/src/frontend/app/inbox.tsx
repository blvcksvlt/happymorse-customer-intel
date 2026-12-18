import React, { useState } from "react";
import { Box, Button, ButtonGroup, CodeBlock, EmptyState, Inline, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, Select, Stack, Text, Textfield, Heading } from "@forge/react";
import type { DecisionCard, DecisionCardAction, DecisionCardCategory, DecisionCardRecommendation } from "../../shared/contracts";
import { useWorkspace } from "./workspace";
import { formatDate } from "./format";
import { Facts, PageHeader, filterBox, searchBox, Quote, WorkspaceStatusNotice, notify, openUrl, panel, subtlePanel } from "./ui";

// Decision Inbox: the questions Happy Morse needs a person to answer, most important first. The page
// renders the cards exactly as the server builds them; it never decides what an action does.

const categories: Array<{ id: DecisionCardCategory; label: string }> = [
  { id: "product_decision", label: "Product decisions" },
  { id: "evidence", label: "Where evidence belongs" },
  { id: "existing_work", label: "Work needing attention" },
];

const certaintyLabel: Record<Exclude<DecisionCardRecommendation, "none">, string> = { recommended: "Confident", neutral: "Not certain", uncertain: "Unsure" };

const badgeAppearance: Record<DecisionCard["kind"], "new" | "moved" | "removed" | "inprogress" | "default"> = {
  revisit: "new", new_problem: "removed", growing: "moved", critical_report: "removed", shipped_work_demand: "inprogress",
  work_demand: "inprogress", possible_duplicate: "default", possible_misplaced: "default", confirm_match: "default", delivery_canceled: "removed",
};

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function CardAction({ action, card, primary }: { action: DecisionCardAction; card: DecisionCard; primary?: boolean }) {
  const { request, refresh, navigate, snapshot } = useWorkspace();
  const [confirming, setConfirming] = useState(false);
  const [showCopy, setShowCopy] = useState(false);
  const [busy, setBusy] = useState(false);

  async function perform() {
    if (action.kind === "open_problem") return navigate("problems", action.opportunityId);
    if (action.kind === "open_work") return navigate("backlog", action.contextItemId);
    if (action.kind === "open_feedback") return navigate("feedback", action.feedbackId);
    if (action.kind === "open_url") return openUrl(action.url);
    if (action.kind === "copy") return setShowCopy(true);
    if (action.confirm && !confirming) return setConfirming(true);
    setBusy(true);
    try {
      let extra: Record<string, unknown> = {};
      if (action.body.action === "push-jira-evidence") {
        const contextItemId = action.body.contextItemId;
        const item = snapshot.productContext.find((entry) => entry.id === contextItemId);
        extra = { issueKey: item?.demand.identifier ?? item?.externalId ?? "", comment: action.preview?.body ?? "" };
      }
      await request(action.body, extra);
      await refresh();
      notify(action.done, { undo: action.undo, request, onRefresh: refresh });
    } catch (error) {
      notify(error instanceof Error ? error.message : "That didn’t work. Try again.", { tone: "error" });
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  const appearance = action.tone === "danger" ? "danger" : primary && card.primaryRecommended ? "primary" : action.placement === "dismiss" ? "subtle" : "default";
  return (
    <>
      <Button appearance={appearance} isDisabled={busy} onClick={() => { void perform(); }}>{busy ? "Working…" : `${action.label}${action.kind === "open_url" ? " ↗" : ""}`}</Button>
      <ModalTransition>
        {confirming && action.kind === "request" ? (
          <Modal onClose={() => setConfirming(false)}>
            <ModalHeader><ModalTitle>{action.label}</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.200">
                <Text>{action.confirm ?? ""}</Text>
                {action.preview ? (
                  <Stack space="space.100">
                    <Text weight="semibold">{action.preview.title}</Text>
                    <CodeBlock text={action.preview.body} language="text" showLineNumbers={false} />
                  </Stack>
                ) : null}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirming(false)}>Cancel</Button>
              <Button appearance={action.tone === "danger" ? "danger" : "primary"} isDisabled={busy} onClick={() => { void perform(); }}>
                {busy ? "Working…" : action.confirmLabel ?? `Yes, ${action.label.charAt(0).toLowerCase()}${action.label.slice(1)}`}
              </Button>
            </ModalFooter>
          </Modal>
        ) : null}
        {showCopy && action.kind === "copy" ? (
          <Modal onClose={() => setShowCopy(false)}>
            <ModalHeader><ModalTitle>{action.label}</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text>Copy this update and paste it wherever your team works.</Text>
                <CodeBlock text={action.text} language="text" showLineNumbers={false} />
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setShowCopy(false)}>Close</Button>
              {action.after ? (
                <Button appearance="primary" isDisabled={busy} onClick={async () => {
                  setBusy(true);
                  try {
                    await request(action.after!.body);
                    await refresh();
                    notify(action.after!.done, { undo: action.after!.undo, request, onRefresh: refresh });
                    setShowCopy(false);
                  } catch (error) {
                    notify(error instanceof Error ? error.message : "The inbox could not be updated. Try again.", { tone: "error" });
                  } finally { setBusy(false); }
                }}>I’ve shared it</Button>
              ) : null}
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </>
  );
}

function DecisionCardView({ card, open, onToggle }: { card: DecisionCard; open: boolean; onToggle: () => void }) {
  const [showWhy, setShowWhy] = useState(false);
  const utilities = card.secondary.filter((action) => action.placement === "utility");
  const keep = card.secondary.find((action) => action.placement === "keep");
  const dismiss = card.secondary.find((action) => action.placement === "dismiss");
  const extraQuotes = card.quotes.slice(1);
  const hasWhy = card.explanation.bullets.length > 0 || Boolean(card.explanation.detail) || extraQuotes.length > 0;
  return (
    <Box xcss={panel}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center">
          <Lozenge appearance={badgeAppearance[card.kind]}>{card.badge}</Lozenge>
          <Text size="small" color="color.text.subtle">{formatDate(card.occurredAt)}</Text>
        </Inline>
        <Heading size="small">{card.question}</Heading>
        <Text>{card.summary}</Text>
        {open ? (
          <Stack space="space.200">
            <Box xcss={subtlePanel}>
              <Stack space="space.050">
                <Inline space="space.100" alignBlock="center">
                  <Text weight="semibold">Happy Morse’s view</Text>
                  {card.recommendation !== "none" ? <Lozenge appearance={card.recommendation === "recommended" ? "success" : "default"}>{certaintyLabel[card.recommendation]}</Lozenge> : null}
                </Inline>
                <Text>{card.view.text}</Text>
              </Stack>
            </Box>
            <Facts items={card.evidence} />
            {card.quotes[0] ? <Quote text={card.quotes[0].text} who={card.quotes[0].who} /> : null}
            {hasWhy ? (
              <Stack space="space.100">
                <Button appearance="subtle" spacing="compact" onClick={() => setShowWhy(!showWhy)}>{showWhy ? `Hide: ${card.explanation.title}` : `${card.explanation.title} · Happy Morse’s reasoning`}</Button>
                {showWhy ? (
                  <Stack space="space.100">
                    {card.explanation.bullets.map((line) => <Text key={line}>{`• ${line}`}</Text>)}
                    {card.explanation.detail ? <Text color="color.text.subtle">{card.explanation.detail}</Text> : null}
                    {extraQuotes.map((quote) => <Quote key={quote.text} text={quote.text} who={quote.who} />)}
                  </Stack>
                ) : null}
              </Stack>
            ) : null}
            {utilities.length > 0 ? <ButtonGroup>{utilities.map((action) => <CardAction key={action.label} action={action} card={card} />)}</ButtonGroup> : null}
            {card.primary.kind === "request" ? (
              <Box xcss={subtlePanel}>
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Lozenge>{card.outcome.source}</Lozenge>
                  <Text weight="semibold">{`${card.outcome.verb} →`}</Text>
                  <Lozenge appearance={card.outcome.destinationKind === "external" ? "moved" : "inprogress"}>{card.outcome.destination}</Lozenge>
                  {card.outcome.note ? <Text size="small" color="color.text.subtle">{card.outcome.note}</Text> : null}
                </Inline>
              </Box>
            ) : null}
            <Text size="small" color="color.text.subtle">{card.consequence}</Text>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              {keep ? <CardAction action={keep} card={card} /> : null}
              <CardAction action={card.primary} card={card} primary />
              {dismiss ? <CardAction action={dismiss} card={card} /> : null}
              {card.primary.kind === "request" && card.primaryRecommended && card.recommendation === "recommended" ? <Lozenge appearance="success">Recommended</Lozenge> : null}
              <Button appearance="subtle" onClick={onToggle}>Close review</Button>
            </Inline>
          </Stack>
        ) : (
          <Inline><Button appearance="primary" onClick={onToggle}>Review</Button></Inline>
        )}
      </Stack>
    </Box>
  );
}

export function InboxPage() {
  const { snapshot, request, refresh, navigate, user } = useWorkspace();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<DecisionCardCategory | "all">("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const cards = snapshot.decisionCards;
  const search = query.trim().toLowerCase();
  const filtered = cards.filter((card) => (category === "all" || card.category === category)
    && (!search || [card.question, card.subject, card.summary, card.badge, card.view.text, ...card.explanation.bullets, ...card.quotes.flatMap((quote) => [quote.text, quote.who])]
      .some((value) => value.toLowerCase().includes(search))));
  const openProblems = snapshot.opportunities.filter((item) => ["emerging", "needs_review"].includes(item.status)).length;
  const options = [{ label: "All questions", value: "all" }, ...categories.filter((item) => cards.some((card) => card.category === item.id)).map((item) => ({ label: item.label, value: item.id }))];

  return (
    <Stack space="space.300">
      <PageHeader
        kicker="Decision Inbox"
        title={`${greeting()}, ${user.name.split(" ")[0]}.`}
        description={cards.length === 0 ? "Nothing needs you right now." : `${cards.length} ${cards.length === 1 ? "question needs" : "questions need"} your judgement, most important first.`}
      />
      <WorkspaceStatusNotice snapshot={snapshot} request={request} onRefresh={refresh} />
      {cards.length === 0 ? (
        <EmptyState
          header="You’re done for now"
          description="Nothing needs a decision. Happy Morse files what it is sure about on its own, and asks you here when it is not."
          primaryAction={openProblems > 0 ? <Button onClick={() => navigate("problems")}>{`Browse ${openProblems} smaller ${openProblems === 1 ? "problem" : "problems"}`}</Button> : undefined}
        />
      ) : (
        <Stack space="space.200">
          <Inline space="space.150" alignBlock="center" shouldWrap>
            <Box xcss={searchBox}><Textfield placeholder="Search by problem, customer or work item" value={query} onChange={(event) => setQuery(event.target.value)} /></Box>
            <Box xcss={filterBox}>
              <Select options={options} value={options.find((item) => item.value === category)} onChange={(value: { value: string } | null) => setCategory((value?.value ?? "all") as DecisionCardCategory | "all")} />
            </Box>
            <Text color="color.text.subtle">{`${filtered.length} of ${cards.length}`}</Text>
          </Inline>
          {filtered.map((card) => <DecisionCardView key={card.id} card={card} open={openId === card.id} onToggle={() => setOpenId(openId === card.id ? null : card.id)} />)}
          {filtered.length === 0 ? (
            <EmptyState header="No questions match these filters" description="Change the search or the kind of question to see more."
              primaryAction={<Button onClick={() => { setQuery(""); setCategory("all"); }}>Clear filters</Button>} />
          ) : null}
        </Stack>
      )}
    </Stack>
  );
}
