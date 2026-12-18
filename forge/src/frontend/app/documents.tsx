import React, { useEffect, useState } from "react";
import { AdfRenderer, Box, EmptyState, Inline, Lozenge, ModalTransition, ProgressBar, SectionMessage, Select, Stack, Text, TextArea, Textfield, xcss } from "@forge/react";
import type { ArtifactType, ArtifactView, OpportunityView } from "../../shared/contracts";
import { markdownToAdf } from "../../markdown";
import { documentMarkdown } from "../../shared/artifact-format";
import { call } from "../call";
import { useWorkspace } from "./workspace";
import { formatDate, plural } from "./format";
import { PlanModal } from "./send-to-jira";
import { Btn, Cell, DataTable, PageHeader, Section, TitleLink, Toolbar, filterBox, notify, openIssue, openUrl, searchBox } from "./ui";

// Artifacts: every document Happy Morse drafted from a customer problem (problem brief, PRD, user
// stories…). Each one has its own page to read, edit, revise, download and send to Jira.

export const documentTypes: ArtifactType[] = ["PRD", "Opportunity Brief", "User Stories", "Acceptance Criteria", "Bug Report"];
export const documentLabel = (type: ArtifactType) => type === "Opportunity Brief" ? "Problem brief" : type;

// The same Draft buttons wherever Happy Morse can write a document (a problem's page, a Decision Inbox
// question), so it always reads the same: these are the documents it can draft.
export const draftTypes: Array<{ label: string; type: ArtifactType }> = [
  { label: "Write a PRD", type: "PRD" },
  { label: "Write a problem brief", type: "Opportunity Brief" },
  { label: "Write user stories", type: "User Stories" },
  { label: "Write acceptance criteria", type: "Acceptance Criteria" },
];
const rowLabel = xcss({ width: "48px" });

export function DraftRow({ onDraft, drafting, isDisabled }: { onDraft: (type: ArtifactType) => void; drafting: ArtifactType | null; isDisabled?: boolean }) {
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Box xcss={rowLabel}><Text size="small" weight="semibold" color="color.text.subtle">Draft</Text></Box>
      {draftTypes.map((item) => (
        <Btn key={item.type} appearance="happyMorse" iconBefore="page" spacing="compact" isDisabled={isDisabled || Boolean(drafting)} onClick={() => onDraft(item.type)}>
          {drafting === item.type ? "Drafting… (up to a minute)" : item.label}
        </Btn>
      ))}
    </Inline>
  );
}

/** Drafts a document for a committed problem and opens it. */
export function useDraft() {
  const { request, refresh, navigate } = useWorkspace();
  const [drafting, setDrafting] = useState<ArtifactType | null>(null);
  async function draft(opportunityId: string, artifactType: ArtifactType) {
    setDrafting(artifactType);
    try {
      const created = await request({ action: "generate-artifact", opportunityId, artifactType }) as { artifactId?: string; id?: string };
      await refresh();
      notify(`${documentLabel(artifactType)} drafted. It’s in Artifacts.`);
      const id = created.artifactId ?? created.id;
      if (id) navigate("artifacts", String(id));
    } catch (error) {
      notify(error instanceof Error ? error.message : "The document could not be drafted. Try again.", { tone: "error" });
    } finally { setDrafting(null); }
  }
  return { draft, drafting };
}

async function download(artifact: ArtifactView, format: "doc" | "pdf") {
  try {
    const result = await call<{ url?: string; error?: string }>("artifactDownload", { artifactId: artifact.id, format });
    if (result.error || !result.url) throw new Error(result.error ?? "The download could not start. Try again.");
    openUrl(result.url);
  } catch (error) {
    notify(error instanceof Error ? error.message : "The download could not start. Try again.", { tone: "error" });
  }
}

/** One document: read it, change it, download it, and turn it into Jira issues. */
function DocumentPage({ artifact }: { artifact: ArtifactView }) {
  const { request, refresh, navigate, user } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(artifact.content);
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState("");
  const [sending, setSending] = useState(false);
  const [revising, setRevising] = useState("");
  const [reviseResult, setReviseResult] = useState<{ ok: true; version: number; instruction: string } | { ok: false; error: string } | null>(null);
  useEffect(() => { setContent(artifact.content); setEditing(false); }, [artifact.id, artifact.currentVersion]);
  useEffect(() => { setReviseResult(null); }, [artifact.id]);

  // The result shows right here, next to the request, not only in the notice at the top of the page.
  async function revise() {
    const asked = instruction.trim();
    setRevising(asked);
    setReviseResult(null);
    setBusy("revise");
    try {
      await request({ action: "revise-artifact", artifactId: artifact.id, instruction: asked });
      await refresh();
      setReviseResult({ ok: true, version: artifact.currentVersion + 1, instruction: asked });
      setInstruction("");
      notify("Happy Morse wrote a new version.");
    } catch (error) {
      setReviseResult({ ok: false, error: error instanceof Error ? error.message : "That didn’t work. Try again." });
    } finally { setBusy(""); }
  }

  async function act(body: Parameters<typeof request>[0], label: string, done: string) {
    setBusy(label);
    try {
      await request(body);
      await refresh();
      notify(done);
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : "That didn’t work. Try again.", { tone: "error" });
      return false;
    } finally { setBusy(""); }
  }

  // Where this document lives in Jira, if it was sent there, and which version Jira has.
  const [jira, setJira] = useState<{ parentKey: string; url: string | null; version: number } | null>(null);
  async function loadJira() {
    const result = await call<{ jira?: { parentKey: string; url: string | null; version: number } | null }>("artifactJira", { artifactId: artifact.id }).catch(() => null);
    setJira(result?.jira ?? null);
  }
  useEffect(() => { void loadJira(); }, [artifact.id]);
  const jiraOutdated = Boolean(jira && jira.version < artifact.currentVersion);

  async function updateOnJira() {
    if (!jira) return;
    setBusy("jira");
    try {
      const result = await call<{ jira?: { parentKey: string; url: string | null; version: number }; error?: string }>("updateArtifactOnJira", { artifactId: artifact.id, version: artifact.currentVersion, title: artifact.title, content: documentMarkdown(artifact.content, artifact.citations) });
      if (result.error || !result.jira) throw new Error(result.error ?? "Jira couldn’t be updated. Try again.");
      setJira(result.jira);
      notify(`${result.jira.parentKey} now has version ${artifact.currentVersion}.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Jira couldn’t be updated. Try again.", { tone: "error" });
    } finally { setBusy(""); }
  }

  async function sendToJira() {
    // Jira issues are planned from an approved document. Sending is the approval, so there is no
    // separate Approve step to remember.
    if (artifact.status !== "approved") {
      setBusy("prepare");
      try { await request({ action: "approve-artifact", artifactId: artifact.id }); await refresh(); }
      catch (error) { notify(error instanceof Error ? error.message : "That didn’t work. Try again.", { tone: "error" }); return; }
      finally { setBusy(""); }
    }
    setSending(true);
  }

  return (
    <Stack space="space.300">
      <PageHeader
        back={{ label: "Back to Artifacts", onClick: () => navigate("artifacts") }}
        meta={<><Lozenge>{documentLabel(artifact.type)}</Lozenge>{jira ? <Lozenge appearance={jiraOutdated ? "moved" : "success"}>{jiraOutdated ? `${jira.parentKey} has version ${jira.version}` : `In Jira as ${jira.parentKey}`}</Lozenge> : null}</>}
        title={artifact.title}
        description={`Version ${artifact.currentVersion} · Updated ${formatDate(artifact.updatedAt)}`}
        actions={<>
          <Btn iconBefore="download" onClick={() => { void download(artifact, "pdf"); }}>PDF</Btn>
          <Btn iconBefore="download" onClick={() => { void download(artifact, "doc"); }}>Word</Btn>
          {jira && !jiraOutdated
            ? <Btn iconBefore="shortcut" onClick={() => openIssue(jira.parentKey, jira.url)}>{`Open ${jira.parentKey} in Jira`}</Btn>
            : jira && user.admin
              ? <Btn appearance="primary" iconBefore="refresh" isDisabled={Boolean(busy)} onClick={() => { void updateOnJira(); }}>{busy === "jira" ? "Updating…" : `Update ${jira.parentKey} on Jira`}</Btn>
              : jira
                ? <Btn iconBefore="shortcut" onClick={() => openIssue(jira.parentKey, jira.url)}>{`Open ${jira.parentKey} in Jira`}</Btn>
                : user.admin ? <Btn appearance="primary" iconBefore="send" isDisabled={Boolean(busy)} onClick={() => { void sendToJira(); }}>{busy === "prepare" ? "Preparing…" : "Send to Jira"}</Btn> : null}
        </>}
      />

      <Section title="Customer problem" description="The problem this document was written for.">
        <Inline space="space.100" alignBlock="center">
          <TitleLink onClick={() => navigate("problems", artifact.opportunityId)}>{artifact.opportunityTitle}</TitleLink>
        </Inline>
      </Section>

      <Section tone="happyMorse" title="Ask Happy Morse to change it" description="Say what to change. Happy Morse writes a new version below from the same customer reports. Documents are text, so ask for sections or tables rather than charts.">
        <Inline space="space.100" alignBlock="center">
          <Box xcss={searchBox}><Textfield placeholder="For example: add success metrics as a table" value={instruction} onChange={(event) => setInstruction(event.target.value)} /></Box>
          <Btn appearance="discovery" isDisabled={Boolean(busy) || instruction.trim().length < 3} onClick={() => { void revise(); }}>{busy === "revise" ? "Writing…" : "Ask Happy Morse"}</Btn>
        </Inline>
        {busy === "revise" ? (
          <SectionMessage appearance="information" title={`Writing version ${artifact.currentVersion + 1}`}>
            <Text>{`“${revising}”. This takes up to a minute. You can keep reading.`}</Text>
            <ProgressBar isIndeterminate ariaLabel="Writing a new version" />
          </SectionMessage>
        ) : reviseResult?.ok ? (
          <SectionMessage appearance="success" title={`Version ${reviseResult.version} is ready`}>
            <Text>{`Happy Morse applied “${reviseResult.instruction}”. The document below now shows the new version. Earlier versions are listed at the bottom.`}</Text>
          </SectionMessage>
        ) : reviseResult ? (
          <SectionMessage appearance="error" title="Happy Morse couldn’t change the document">
            <Text>{reviseResult.error}</Text>
          </SectionMessage>
        ) : null}
      </Section>

      <Section
        title="Document"
        description="Every claim cites the customer reports it came from."
        actions={editing ? <>
          <Btn appearance="subtle" onClick={() => { setContent(artifact.content); setEditing(false); }}>Cancel</Btn>
          <Btn appearance="primary" isDisabled={Boolean(busy) || content === artifact.content} onClick={async () => {
            if (await act({ action: "save-artifact", artifactId: artifact.id, content }, "save", "Saved as a new version.")) setEditing(false);
          }}>{busy === "save" ? "Saving…" : "Save"}</Btn>
        </> : <>
          <Btn iconBefore="edit" onClick={() => setEditing(true)}>Edit</Btn>
        </>}
      >
        {editing
          ? <TextArea value={content} onChange={(event) => setContent(event.target.value)} minimumRows={24} />
          : <AdfRenderer document={markdownToAdf(documentMarkdown(artifact.content, artifact.citations)) as never} />}
      </Section>


      <Section title="Versions">
        <DataTable
          head={{ cells: [
            { key: "version", content: "Version", width: 12 },
            { key: "change", content: "What changed", width: 58 },
            { key: "by", content: "By", width: 15 },
            { key: "date", content: "Date", width: 15 },
          ] }}
          rows={[...(artifact.versions ?? [])].sort((left, right) => right.version - left.version).map((version) => ({
            key: version.id,
            cells: [
              { key: "version", content: <Text>{`Version ${version.version}`}</Text> },
              { key: "change", content: <Text>{version.revisionInstruction ? `Asked: ${version.revisionInstruction}` : version.version === 1 ? "First draft" : "Edited by hand"}</Text> },
              { key: "by", content: <Text>{version.createdByName}</Text> },
              { key: "date", content: <Text>{formatDate(version.createdAt)}</Text> },
            ],
          }))}
        />
      </Section>

      <ModalTransition>
        {sending ? <PlanModal entityType="artifact" entityId={artifact.id} version={artifact.currentVersion} onClose={(published) => {
          setSending(false);
          if (published) void loadJira();
          if (published) notify(`Created ${published.parent.key} with ${plural(published.children.length, "child issue")} in Jira.`);
        }} /> : null}
      </ModalTransition>
    </Stack>
  );
}

/** The documents section on a problem's page: what exists, and the same Draft buttons as everywhere. */
export function Documents({ opportunity, onDraft, drafting }: { opportunity: OpportunityView; onDraft: (type: ArtifactType) => void; drafting: ArtifactType | null }) {
  const { snapshot, navigate, user } = useWorkspace();
  const documents = snapshot.artifacts.filter((item) => item.opportunityId === opportunity.id);
  const committed = opportunity.status === "accepted";
  return (
    <Section
      tone="happyMorse"
      title="Documents"
      description={committed ? "Drafted by Happy Morse from this problem’s customer reports, every claim cited. Open one to edit, download or send it to Jira." : "Happy Morse drafts documents from this problem’s customer reports. Drafting one commits to the problem first."}
    >
      {documents.length > 0 ? (
        <Stack space="space.100">
          {documents.map((item) => (
            <Inline key={item.id} space="space.150" alignBlock="center">
              <TitleLink onClick={() => navigate("artifacts", item.id)}>{item.title}</TitleLink>
              <Text size="small" color="color.text.subtle">{`${documentLabel(item.type)} · Updated ${formatDate(item.updatedAt)}`}</Text>
            </Inline>
          ))}
        </Stack>
      ) : null}
      {user.admin && opportunity.status !== "merged" && opportunity.status !== "rejected" ? <DraftRow onDraft={onDraft} drafting={drafting} /> : null}
    </Section>
  );
}

export function ArtifactsPage({ selectedId }: { selectedId?: string }) {
  const { snapshot, navigate } = useWorkspace();
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const selected = snapshot.artifacts.find((item) => item.id === selectedId);
  if (selected) return <DocumentPage artifact={selected} />;

  const search = query.trim().toLowerCase();
  const items = [...snapshot.artifacts].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .filter((item) => (type === "all" || item.type === type) && (!search || [item.title, item.opportunityTitle].some((value) => value.toLowerCase().includes(search))));
  const options = [{ label: "All documents", value: "all" }, ...documentTypes.map((value) => ({ label: documentLabel(value), value }))];
  return (
    <Stack space="space.300">
      <PageHeader title="Artifacts" description="Every document Happy Morse has written, and the customer problem it was written for." />
      {snapshot.artifacts.length === 0 ? (
        <EmptyState header="No documents yet" description="Commit to a customer problem, then ask for a PRD, problem brief or user stories. They appear here." />
      ) : (
        <Section>
          <Toolbar count={`${items.length} of ${snapshot.artifacts.length}`}>
            <Box xcss={searchBox}><Textfield placeholder="Search documents or problems" value={query} onChange={(event) => setQuery(event.target.value)} /></Box>
            <Box xcss={filterBox}><Select options={options} value={options.find((item) => item.value === type)} onChange={(value: { value: string } | null) => setType(value?.value ?? "all")} /></Box>
          </Toolbar>
          <DataTable
            head={{ cells: [
              { key: "document", content: "Document", width: 40 },
              { key: "type", content: "Type", width: 15 },
              { key: "problem", content: "Customer problem", width: 33 },
              { key: "updated", content: "Updated", width: 12 },
            ] }}
            rows={items.map((item) => ({
              key: item.id,
              cells: [
                { key: "document", content: <TitleLink onClick={() => navigate("artifacts", item.id)}>{item.title}</TitleLink> },
                { key: "type", content: <Text>{documentLabel(item.type)}</Text> },
                { key: "problem", content: <Cell main={<TitleLink onClick={() => navigate("problems", item.opportunityId)}>{item.opportunityTitle}</TitleLink>} /> },
                { key: "updated", content: <Text>{formatDate(item.updatedAt)}</Text> },
              ],
            }))}
            emptyView={<Text color="color.text.subtle">No documents match your search.</Text>}
            rowsPerPage={25}
          />
        </Section>
      )}
    </Stack>
  );
}
