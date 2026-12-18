import React, { useEffect, useState } from "react";
import { Box, Button, Checkbox, DynamicTable, EmptyState, Heading, Inline, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, ProgressBar, SectionMessage, Select, Stack, Text, Textfield } from "@forge/react";
import type { ProductContextItemView } from "../../shared/contracts";
import { call } from "../call";
import { useWorkspace } from "./workspace";
import { formatDate, formatMoney, plainLabel, plural, shorten } from "./format";
import { Facts, PageHeader, Quote, WorkspaceStatusNotice, filterBox, notify, searchBox, subtlePanel } from "./ui";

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
        <Button appearance="subtle" onClick={() => onClose(false)}>Cancel</Button>
        <Button appearance="primary" isDisabled={busy || !state || selected.length === 0} onClick={async () => {
          setBusy(true);
          const keys = allChecked ? [] : selected;
          const result = await call<{ error?: string }>("syncBacklog", { projectKeys: keys }).catch(() => ({ error: "The sync could not start. Try again." }));
          setBusy(false);
          if (result.error) { setError(result.error); return; }
          onClose(true);
        }}>{busy ? "Starting…" : selected.length === 0 ? "Choose a project" : `Sync ${plural(allChecked ? projects.length : selected.length, "project")}`}</Button>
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
      <Button appearance={appearance} iconBefore="refresh" isDisabled={syncing} onClick={() => setOpen(true)}>{syncing ? "Syncing…" : "Sync Jira"}</Button>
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

function WorkDetail({ item }: { item: ProductContextItemView }) {
  const { snapshot, navigate, request, refresh, user } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const linked = snapshot.feedback.filter((feedback) => feedback.matchedContext.some((context) => context.id === item.id));
  const problems = snapshot.opportunities.filter((problem) => problem.linkedWork?.id === item.id || problem.relatedContext.some((context) => context.id === item.id));
  const issueKey = item.demand.identifier ?? item.externalId ?? "";
  const shareable = item.source === "jira" && linked.length > 0 && user.admin;
  return (
    <Stack space="space.300">
      <Inline><Button appearance="subtle" onClick={() => navigate("backlog")}>← Product Backlog</Button></Inline>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center"><Lozenge>{plainLabel(item.type)}</Lozenge><Lozenge appearance="inprogress">{item.status}</Lozenge></Inline>
        <Heading size="large">{`${item.demand.identifier ? `${item.demand.identifier} ` : ""}${item.title}`}</Heading>
        {item.url ? <Link href={item.url} openNewTab>Open in Jira</Link> : null}
      </Stack>
      <Facts items={[
        { label: "Customer reports", value: String(item.feedbackCount) },
        { label: "Companies", value: String(item.demand.accountCount) },
        ...(item.demand.totalArr ? [{ label: "ARR asking", value: formatMoney(item.demand.totalArr, item.demand.currency) }] : []),
        ...(item.demand.lastEvidenceAt ? [{ label: "Last report", value: formatDate(item.demand.lastEvidenceAt) }] : []),
        ...(item.demand.pushedAt ? [{ label: "Shared on the issue", value: formatDate(item.demand.pushedAt) }] : []),
      ]} />
      {item.description ? <Text>{shorten(item.description, 800)}</Text> : null}
      {problems.length > 0 ? (
        <Stack space="space.100">
          <Heading size="small">Customer problems behind it</Heading>
          {problems.map((problem) => <Inline key={problem.id}><Button appearance="subtle" onClick={() => navigate("problems", problem.id)}>{problem.title}</Button></Inline>)}
        </Stack>
      ) : null}
      <Stack space="space.100">
        <Heading size="small">What customers said</Heading>
        {linked.length === 0 ? <Text color="color.text.subtle">No customer reports are linked to this work yet.</Text> : null}
        {linked.slice(0, 10).map((feedback) => <Quote key={feedback.id} text={shorten(feedback.feedbackText, 400)} who={`${feedback.customerName} · ${feedback.company} · ${formatDate(feedback.occurredAt)}`} />)}
        {linked.length > 10 ? <Text color="color.text.subtle">{`And ${linked.length - 10} more.`}</Text> : null}
      </Stack>
      {shareable ? (
        <Box xcss={subtlePanel}>
          <Stack space="space.100">
            <Text>Post a summary of this customer evidence as a comment on the Jira issue, so the team sees who is asking.</Text>
            <Inline><Button isDisabled={busy || !issueKey} onClick={async () => {
              setBusy(true);
              try {
                const quotes = linked.slice(0, 5).map((feedback) => `> ${feedback.feedbackText.replace(/\s+/g, " ").slice(0, 280)}\n> — ${feedback.customerName}, ${feedback.company}`).join("\n\n");
                const comment = `## Customer evidence (Happy Morse)\n\n**${plural(linked.length, "customer request")} from ${plural(item.demand.accountCount, "account")}${item.demand.totalArr ? ` totalling ${formatMoney(item.demand.totalArr, item.demand.currency)} ARR` : ""}.**\n\n${quotes}`;
                await request({ action: "push-jira-evidence", contextItemId: item.id, approvalConfirmed: true }, { issueKey, comment });
                await refresh();
                notify(`Shared on ${issueKey}.`);
              } catch (error) {
                notify(error instanceof Error ? error.message : "The comment could not be posted.", { tone: "error" });
              } finally { setBusy(false); }
            }}>{busy ? "Posting…" : item.demand.pushedAt ? "Update the evidence comment" : "Share evidence on the issue"}</Button></Inline>
          </Stack>
        </Box>
      ) : null}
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
  return (
    <Stack space="space.300">
      <PageHeader kicker="Product Backlog" title="Product Backlog" description="Your Jira work, with the customer demand behind each item. Customer reports are filed here instead of creating duplicate problems." />
      <WorkspaceStatusNotice snapshot={snapshot} request={request} onRefresh={refresh} />
      {items.length > 0 ? <Inline alignInline="end"><SyncButton /></Inline> : null}
      <Inline space="space.400">
        <Stack space="space.025"><Heading size="medium">{String(items.length)}</Heading><Text size="small" color="color.text.subtle">Work items</Text></Stack>
        <Stack space="space.025"><Heading size="medium">{String(items.filter((item) => item.feedbackCount > 0).length)}</Heading><Text size="small" color="color.text.subtle">With customer demand</Text></Stack>
        <Stack space="space.025"><Heading size="medium">{String(items.reduce((sum, item) => sum + item.feedbackCount, 0))}</Heading><Text size="small" color="color.text.subtle">Customer reports filed</Text></Stack>
      </Inline>
      {items.length === 0 ? (
        <EmptyState header="Your Jira backlog hasn’t synced yet" description={user.admin ? "Choose the Jira projects Happy Morse should read, and their issues appear here." : "Ask a Jira administrator to sync the projects Happy Morse should read."} primaryAction={<SyncButton appearance="primary" />} />
      ) : (
        <Stack space="space.200">
          <Inline space="space.150" alignBlock="center" shouldWrap>
            <Box xcss={searchBox}><Textfield placeholder="Title or issue key" value={query} onChange={(event) => setQuery(event.target.value)} /></Box>
            <Box xcss={filterBox}><Select options={options} value={options.find((item) => item.value === status)} onChange={(value: { value: string } | null) => setStatus(value?.value ?? "all")} /></Box>
            <Text color="color.text.subtle">{`${filtered.length} of ${items.length}`}</Text>
          </Inline>
          <DynamicTable
            head={{ cells: [
              { key: "work", content: "Work item" },
              { key: "type", content: "Type" },
              { key: "status", content: "Status" },
              { key: "demand", content: "Customer demand" },
              { key: "last", content: "Last report" },
            ] }}
            rows={filtered.map((item) => ({
              key: item.id,
              cells: [
                { key: "work", content: <Button appearance="subtle" spacing="none" onClick={() => navigate("backlog", item.id)}>{`${item.demand.identifier ? `${item.demand.identifier} ` : ""}${shorten(item.title, 70)}`}</Button> },
                { key: "type", content: <Lozenge>{plainLabel(item.type)}</Lozenge> },
                { key: "status", content: <Text>{item.status}</Text> },
                { key: "demand", content: <Text>{item.feedbackCount ? `${plural(item.feedbackCount, "report")} · ${plural(item.affectedAccounts.length, "company")}${item.demand.totalArr ? ` · ${formatMoney(item.demand.totalArr, item.demand.currency)} ARR` : ""}` : "–"}</Text> },
                { key: "last", content: <Text>{item.demand.lastEvidenceAt ? formatDate(item.demand.lastEvidenceAt) : "–"}</Text> },
              ],
            }))}
            rowsPerPage={25}
          />
        </Stack>
      )}
    </Stack>
  );
}
