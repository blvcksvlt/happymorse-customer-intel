import React, { useEffect, useState } from "react";
import { Box, Button, Checkbox, EmptyState, Heading, Inline, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, ProgressBar, SectionMessage, Select, Stack, Text, Textfield } from "@forge/react";
import type { ProductContextItemView } from "../../shared/contracts";
import { call } from "../call";
import { useWorkspace } from "./workspace";
import { formatAgo, formatDate, formatMoney, plainLabel, plural, shorten } from "./format";
import { Btn, Cell, DataTable, Facts, PageHeader, Quote, Section, StatusLozenge, TitleLink, Toolbar, WorkspaceStatusNotice, filterBox, notify, openIssue, openUrl, searchBox } from "./ui";

type SyncState = { settings: { projectKeys: string[] }; projects: Array<{ key: string; name: string }>; lastSyncAt: string | null };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Picks the Jira projects Happy Morse reads and starts a backlog sync. */
function SyncModal({ onClose }: { onClose: (started: boolean) => void }) {
  const [state, setState] = useState<SyncState | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    call<SyncState & { error?: string }>("getBacklogSync").then((result) => {
      if (result.error) { setError(result.error); return; }
      setState(result);
      setSelected(result.settings.projectKeys);
    }).catch(() => setError("Jira projects could not be loaded. Try again."));
  }, []);
  const toggle = (key: string, on: boolean) => setSelected((current) => on ? [...new Set([...current, key])] : current.filter((item) => item !== key));
  const projects = state?.projects ?? [];
  const allChecked = projects.length > 0 && projects.every((project) => selected.includes(project.key));
  return (
    <Modal onClose={() => onClose(false)}>
      <ModalHeader><ModalTitle>Sync Jira work</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <Text>Choose the projects whose issues Happy Morse should read. Customer feedback is matched to work in these projects.</Text>
          {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
          {!state && !error ? <ProgressBar isIndeterminate ariaLabel="Loading projects" /> : null}
          {state && projects.length === 0 ? <Text color="color.text.subtle">No Jira projects found on this site.</Text> : null}
          {projects.length > 1 ? <Checkbox label="All projects" isChecked={allChecked} onChange={(event) => setSelected(event.target.checked ? projects.map((project) => project.key) : [])} /> : null}
          <Stack space="space.050">
            {projects.map((project) => <Checkbox key={project.key} label={`${project.name} (${project.key})`} isChecked={selected.includes(project.key)} onChange={(event) => toggle(project.key, Boolean(event.target.checked))} />)}
          </Stack>
          {state?.lastSyncAt ? <Text size="small" color="color.text.subtle">{`Last synced ${formatDate(state.lastSyncAt)}.`}</Text> : null}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Btn appearance="subtle" onClick={() => onClose(false)}>Cancel</Btn>
        <Btn appearance="primary" isDisabled={busy || !state || selected.length === 0} onClick={async () => {
          setBusy(true);
          const keys = allChecked ? [] : selected;
          const result = await call<{ error?: string }>("syncBacklog", { projectKeys: keys }).catch(() => ({ error: "The sync could not start. Try again." }));
          setBusy(false);
          if (result.error) { setError(result.error); return; }
          onClose(true);
        }}>{busy ? "Starting…" : selected.length === 0 ? "Choose a project" : `Sync ${plural(allChecked ? projects.length : selected.length, "project")}`}</Btn>
      </ModalFooter>
    </Modal>
  );
}

function SyncButton({ appearance = "default" }: { appearance?: "default" | "primary" }) {
  const { refresh, user } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  if (!user.admin) return null;
  return (
    <>
      <Btn appearance={appearance} iconBefore="refresh" isDisabled={syncing} onClick={() => setOpen(true)}>{syncing ? "Syncing…" : "Sync Jira"}</Btn>
      <ModalTransition>
        {open ? <SyncModal onClose={async (started) => {
          setOpen(false);
          if (!started) return;
          setSyncing(true);
          notify("Sync started. Work items appear here as they are read.");
          for (let attempt = 0; attempt < 12; attempt += 1) { await wait(5000); await refresh().catch(() => undefined); }
          setSyncing(false);
        }} /> : null}
      </ModalTransition>
    </>
  );
}

// Product Backlog: the Jira work Happy Morse knows about, with the customer demand behind each item.

const typeLabel = (type: string) => type === "known_bug" ? "Bug" : type === "backlog_item" ? "Backlog item" : plainLabel(type);

function WorkDetail({ item }: { item: ProductContextItemView }) {
  const { snapshot, navigate, request, refresh, user } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const linked = snapshot.feedback.filter((feedback) => feedback.matchedContext.some((context) => context.id === item.id));
  const problems = snapshot.opportunities.filter((problem) => problem.linkedWork?.id === item.id || problem.relatedContext.some((context) => context.id === item.id));
  const issueKey = item.demand.identifier ?? item.externalId ?? "";
  const shareable = item.source === "jira" && linked.length > 0 && user.admin;
  async function share() {
    setBusy(true);
    try {
      const quotes = linked.slice(0, 5).map((feedback) => `> ${feedback.feedbackText.replace(/\s+/g, " ").slice(0, 280)}\n> — ${feedback.customerName}, ${feedback.company}`).join("\n\n");
      const comment = `## Customer evidence (Happy Morse)\n\n**${plural(linked.length, "customer request")} from ${plural(item.demand.accountCount, "account")}${item.demand.totalArr ? ` totalling ${formatMoney(item.demand.totalArr, item.demand.currency)} ARR` : ""}.**\n\n${quotes}`;
      const result = await request({ action: "push-jira-evidence", contextItemId: item.id, approvalConfirmed: true }, { issueKey, comment }) as { updated?: boolean };
      await refresh();
      notify(result?.updated ? `Updated the evidence comment on ${issueKey}.` : `Posted the evidence comment on ${issueKey}.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "The comment could not be posted.", { tone: "error" });
    } finally { setBusy(false); }
  }
  return (
    <Stack space="space.300">
      <PageHeader
        back={{ label: "Back to Product Backlog", onClick: () => navigate("backlog") }}
        meta={<><Lozenge>{typeLabel(item.type)}</Lozenge><Lozenge>{item.status}</Lozenge></>}
        title={`${item.demand.identifier ? `${item.demand.identifier} ` : ""}${item.title}`}
        actions={<>
          {issueKey || item.url ? <Btn iconBefore="shortcut" onClick={() => { if (issueKey) openIssue(issueKey, item.url); else openUrl(item.url!); }}>Open in Jira</Btn> : null}
          {shareable ? <Btn appearance="primary" iconBefore="comment" isDisabled={busy || !issueKey} onClick={() => { void share(); }}>{busy ? "Posting…" : item.demand.pushedAt ? "Update comment on issue" : "Post evidence to issue"}</Btn> : null}
        </>}
      />
      <Section title="Customer demand">
        <Facts items={[
          { label: "Customer reports", value: String(item.feedbackCount) },
          { label: "Companies", value: String(item.demand.accountCount) },
          { label: "ARR asking", value: formatMoney(item.demand.totalArr, item.demand.currency) },
          { label: "Last report", value: formatAgo(item.demand.lastEvidenceAt) },
          { label: "Shared on the issue", value: formatDate(item.demand.pushedAt) },
        ]} />
      </Section>
      {item.description ? <Section title="Description"><Text>{shorten(item.description, 800)}</Text></Section> : null}
      {problems.length > 0 ? (
        <Section title="Customer problems behind it">
          <Stack space="space.100">
            {problems.map((problem) => <Inline key={problem.id} space="space.100" alignBlock="center"><TitleLink onClick={() => navigate("problems", problem.id)}>{problem.title}</TitleLink><StatusLozenge status={problem.status} /></Inline>)}
          </Stack>
        </Section>
      ) : null}
      <Section title="What customers said" description={shareable ? "Post these reports as a comment on the Jira issue, so whoever works on it sees which customers are asking and why. Updating edits that same comment." : undefined}>
        {linked.length === 0 ? <Text color="color.text.subtle">No customer reports are linked to this work yet.</Text> : null}
        {linked.slice(0, 10).map((feedback) => <Quote key={feedback.id} text={shorten(feedback.feedbackText, 400)} who={`${feedback.customerName} · ${feedback.company} · ${formatDate(feedback.occurredAt)}`} />)}
        {linked.length > 10 ? <Text color="color.text.subtle">{`And ${linked.length - 10} more.`}</Text> : null}
      </Section>
    </Stack>
  );
}

export function BacklogPage({ selectedId }: { selectedId?: string }) {
  const { snapshot, request, refresh, navigate, user } = useWorkspace();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const items = [...snapshot.productContext].filter((item) => !["product_area", "product_strategy"].includes(item.type))
    .sort((left, right) => right.feedbackCount - left.feedbackCount || right.updatedAt.localeCompare(left.updatedAt));
  const selected = items.find((item) => item.id === selectedId);
  if (selected) return <WorkDetail item={selected} />;
  const statuses = [...new Set(items.map((item) => item.status))].sort();
  const options = [{ label: "All statuses", value: "all" }, ...statuses.map((value) => ({ label: value, value }))];
  const search = query.trim().toLowerCase();
  const filtered = items.filter((item) => (status === "all" || item.status === status)
    && (!search || [item.title, item.description, item.demand.identifier ?? ""].some((value) => value.toLowerCase().includes(search))));
  const withDemand = items.filter((item) => item.feedbackCount > 0).length;
  return (
    <Stack space="space.300">
      <PageHeader title="Product Backlog" description="Your Jira work, with the customer demand behind each item." actions={items.length > 0 ? <SyncButton /> : null} />
      <WorkspaceStatusNotice snapshot={snapshot} request={request} onRefresh={refresh} />
      {items.length === 0 ? (
        <Stack space="space.200" alignInline="center">
          {/* The sync button has its own dialog, so it sits under the empty state rather than inside it. */}
          <EmptyState header="Your Jira backlog hasn’t synced yet" description={user.admin ? "Choose the Jira projects Happy Morse should read, and their issues appear here." : "Ask a Jira administrator to sync the projects Happy Morse should read."} />
          <SyncButton appearance="primary" />
        </Stack>
      ) : (
        <>
          <Section>
            <Facts items={[
              { label: "Work items", value: String(items.length) },
              { label: "With customer demand", value: String(withDemand) },
              { label: "Customer reports filed", value: String(items.reduce((sum, item) => sum + item.feedbackCount, 0)) },
            ]} />
          </Section>
          <Section>
            <Toolbar count={`${filtered.length} of ${items.length}`}>
              <Box xcss={searchBox}><Textfield placeholder="Search by title or issue key" value={query} onChange={(event) => setQuery(event.target.value)} /></Box>
              <Box xcss={filterBox}><Select options={options} value={options.find((item) => item.value === status)} onChange={(value: { value: string } | null) => setStatus(value?.value ?? "all")} /></Box>
            </Toolbar>
            <DataTable
              head={{ cells: [
                { key: "work", content: "Work item", width: 40 },
                { key: "status", content: "Status", width: 12 },
                { key: "companies", content: "Companies", width: 11 },
                { key: "arr", content: "ARR asking", width: 12 },
                { key: "reports", content: "Reports", width: 10 },
                { key: "last", content: "Last report", width: 15 },
              ] }}
              rows={filtered.map((item) => ({
                key: item.id,
                cells: [
                  { key: "work", content: <Cell main={<TitleLink onClick={() => navigate("backlog", item.id)}>{`${item.demand.identifier ? `${item.demand.identifier} ` : ""}${item.title}`}</TitleLink>} sub={typeLabel(item.type)} /> },
                  { key: "status", content: <Lozenge>{item.status}</Lozenge> },
                  { key: "companies", content: <Text>{item.feedbackCount ? String(item.demand.accountCount) : "–"}</Text> },
                  { key: "arr", content: <Text>{formatMoney(item.demand.totalArr, item.demand.currency) || "–"}</Text> },
                  { key: "reports", content: <Text>{item.feedbackCount ? String(item.feedbackCount) : "–"}</Text> },
                  { key: "last", content: <Text>{formatAgo(item.demand.lastEvidenceAt) || "–"}</Text> },
                ],
              }))}
              emptyView={<Text color="color.text.subtle">No work items match your search.</Text>}
              rowsPerPage={25}
            />
          </Section>
        </>
      )}
    </Stack>
  );
}
