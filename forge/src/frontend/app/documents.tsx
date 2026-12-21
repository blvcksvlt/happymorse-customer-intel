import React, { useEffect, useState } from "react";
import { AdfRenderer, Box, EmptyState, Inline, Lozenge, ModalTransition, ProgressBar, SectionMessage, Select, Stack, Text, TextArea, Textfield } from "@forge/react";
import { deliveryDocuments, documentTeam, type ArtifactType, type ArtifactView, type DocumentTeam } from "../../shared/contracts";
import { markdownToAdf } from "../../markdown";
import { documentMarkdown, documentParts } from "../../shared/artifact-format";
import { jiraFileReply, revisionAction } from "../../shared/revision-guard";
import { call } from "../call";
import { useWorkspace } from "./workspace";
import { formatDate, plural } from "./format";
import { PlanModal, attachNote } from "./send-to-jira";
import { DetailTabs } from "./detail-tabs";
import { Btn, Cell, DataTable, PageHeader, Section, TitleLink, Toolbar, filterBox, notify, openIssue, openUrl, searchBox } from "./ui";

// Artifacts: every document Happy Morse drafted from a customer problem (problem brief, PRD, user
// stories…). Each one has its own page to read, edit, revise, download and send to Jira.

export const documentTypes: ArtifactType[] = ["PRD", "Opportunity Brief", "User Stories", "Acceptance Criteria", "Bug Report", "Business Case", "Customer Update", "Support Article", "Release Notes", "Sales Talk Track"];
const teams: DocumentTeam[] = ["Product", "Business", "Customer success", "Support", "Sales", "Marketing"];

export const documentLabel = (type: ArtifactType) => type === "Opportunity Brief" ? "Problem brief" : type === "PRD" ? "PRD" : type.charAt(0) + type.slice(1).toLowerCase();

/**
 * Drafts a document for a committed problem. By default it then opens the document; with `stay`, the page
 * the person is on shows the result instead, and the new document's id is returned (null if it failed).
 */
export function useDraft() {
  const { request, refresh, navigate } = useWorkspace();
  const [drafting, setDrafting] = useState<ArtifactType | null>(null);
  async function draft(opportunityId: string, artifactType: ArtifactType, options: { stay?: boolean } = {}): Promise<string | null> {
    setDrafting(artifactType);
    try {
      const created = await request({ action: "generate-artifact", opportunityId, artifactType }) as { artifactId?: string; id?: string };
      await refresh();
      const id = created.artifactId ?? created.id;
      if (options.stay) return id ? String(id) : "";
      notify(`${documentLabel(artifactType)} drafted. It’s in Artifacts.`);
      if (id) navigate("artifacts", String(id));
      return id ? String(id) : "";
    } catch (error) {
      notify(error instanceof Error ? error.message : "The document could not be drafted. Try again.", { tone: "error" });
      return null;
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
  const [reviseResult, setReviseResult] = useState<{ ok: true; version: number; instruction: string } | { ok: false; error: string } | { ok: "done"; title: string; text: string; info?: boolean } | null>(null);
  useEffect(() => { setContent(artifact.content); setEditing(false); }, [artifact.id, artifact.currentVersion]);
  useEffect(() => { setReviseResult(null); }, [artifact.id]);

  // The result shows right here, next to the request, not only in the notice at the top of the page.
  async function revise() {
    const asked = instruction.trim();
    // Sending or downloading the document is an action, not an edit: do it, and write no new version.
    const action = revisionAction(asked);
    if (action) {
      setInstruction("");
      setReviseResult(null);
      if (action === "jira-file") {
        setReviseResult({ ok: "done", info: true, title: "Documents go into Jira as text", text: `${jiraFileReply} Ask “add it to Jira” to put it in the issue description.` });
        return;
      }
      if (action === "pdf" || action === "doc") {
        await download(artifact, action);
        setReviseResult({ ok: "done", title: `Downloading the ${action === "pdf" ? "PDF" : "Word file"}`, text: `Version ${artifact.currentVersion}, the one shown below.` });
        return;
      }
      const named = /\b([A-Z][A-Z0-9_]+-\d+)\b/.exec(asked.toUpperCase())?.[1];
      if (named && named !== jira?.parentKey) {
        if (!user.admin) { setReviseResult({ ok: false, error: "Only a Jira administrator can add documents to Jira issues." }); return; }
        setBusy("attach");
        try {
          const result = await call<{ ok?: boolean; error?: string }>("attachArtifactToIssue", { issueKey: named, title: artifact.title, version: artifact.currentVersion, content: documentMarkdown(artifact.content, artifact.citations) });
          if (result.error) throw new Error(result.error);
          setReviseResult({ ok: "done", title: `Added to ${named}`, text: `Version ${artifact.currentVersion} is now a comment on ${named}.` });
        } catch (error) {
          setReviseResult({ ok: false, error: error instanceof Error ? error.message : `It couldn’t be added to ${named}.` });
        } finally { setBusy(""); }
        return;
      }
      if (jira && jiraOutdated && user.admin) { await updateOnJira(); return; }
      if (jira) { setReviseResult({ ok: "done", title: `Already in Jira as ${jira.parentKey}`, text: `${jira.parentKey} has version ${jira.version}, the latest. Use Open ${jira.parentKey} in Jira at the top.` }); return; }
      if (!user.admin) { setReviseResult({ ok: false, error: "Only a Jira administrator can send documents to Jira." }); return; }
      await sendToJira();
      return;
    }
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

  const parts = documentParts(artifact.content, artifact.citations);
  const versions = [...(artifact.versions ?? [])].sort((left, right) => right.version - left.version);
  return (
    <Stack space="space.300">
      <PageHeader
        back={{ label: "Back to Artifacts", onClick: () => navigate("artifacts") }}
        meta={<><Lozenge>{documentLabel(artifact.type)}</Lozenge>{jira ? <Lozenge appearance={jiraOutdated ? "moved" : "success"}>{jiraOutdated ? `${jira.parentKey} has version ${jira.version}` : `In Jira as ${jira.parentKey}`}</Lozenge> : null}</>}
        title={artifact.title}
        description={
          <Inline space="space.050" alignBlock="center" shouldWrap>
            <Text color="color.text.subtle">{`Version ${artifact.currentVersion} · Updated ${formatDate(artifact.updatedAt)} · For:`}</Text>
            <TitleLink onClick={() => navigate("inbox", artifact.opportunityId)}>{artifact.opportunityTitle}</TitleLink>
          </Inline>
        }
        actions={<>
          <Btn iconBefore="download" onClick={() => { void download(artifact, "pdf"); }}>PDF</Btn>
          <Btn iconBefore="download" onClick={() => { void download(artifact, "doc"); }}>Word</Btn>
          {jira && !jiraOutdated
            ? <Btn iconBefore="shortcut" onClick={() => openIssue(jira.parentKey, jira.url)}>{`Open ${jira.parentKey} in Jira`}</Btn>
            : jira && user.admin
              ? <Btn appearance="primary" iconBefore="refresh" isDisabled={Boolean(busy)} onClick={() => { void updateOnJira(); }}>{busy === "jira" ? "Updating…" : `Update ${jira.parentKey} on Jira`}</Btn>
              : jira
                ? <Btn iconBefore="shortcut" onClick={() => openIssue(jira.parentKey, jira.url)}>{`Open ${jira.parentKey} in Jira`}</Btn>
                : user.admin && deliveryDocuments.includes(artifact.type) ? <Btn appearance="primary" iconBefore="send" isDisabled={Boolean(busy)} onClick={() => { void sendToJira(); }}>{busy === "prepare" ? "Preparing…" : "Send to Jira"}</Btn> : null}
        </>}
      />

      <Section tone="happyMorse" title="Ask Happy Morse to change it" description="Say what to change. Happy Morse writes a new version from the same customer reports. Documents are text, so ask for sections or tables rather than charts. You can also ask it to add the document to Jira or download it.">
        <Inline space="space.100" alignBlock="center">
          <Box xcss={searchBox}><Textfield placeholder="For example: add success metrics as a table" value={instruction} onChange={(event) => setInstruction(event.target.value)} /></Box>
          <Btn appearance="discovery" isDisabled={Boolean(busy) || instruction.trim().length < 3} onClick={() => { void revise(); }}>{busy === "revise" ? "Writing…" : busy === "attach" ? "Adding…" : "Ask Happy Morse"}</Btn>
        </Inline>
        {busy === "revise" ? (
          <SectionMessage appearance="information" title={`Writing version ${artifact.currentVersion + 1}`}>
            <Text>{`“${revising}”. This takes up to a minute. You can keep reading.`}</Text>
            <ProgressBar isIndeterminate ariaLabel="Writing a new version" />
          </SectionMessage>
        ) : reviseResult?.ok === true ? (
          <SectionMessage appearance="success" title={`Version ${reviseResult.version} is ready`}>
            <Text>{`Happy Morse applied “${reviseResult.instruction}”. The Document tab now shows the new version. Earlier versions are under Versions.`}</Text>
          </SectionMessage>
        ) : reviseResult?.ok === "done" ? (
          <SectionMessage appearance={reviseResult.info ? "information" : "success"} title={reviseResult.title}>
            <Text>{reviseResult.text}</Text>
          </SectionMessage>
        ) : reviseResult ? (
          <SectionMessage appearance="error" title="Happy Morse couldn’t change the document">
            <Text>{reviseResult.error}</Text>
          </SectionMessage>
        ) : null}
      </Section>

      <DetailTabs id={`document-${artifact.id}`} tabs={[
        {
          name: "Document",
          count: null,
          content: (
            <Stack space="space.200">
              <Inline spread="space-between" alignBlock="center" space="space.200">
                <Text color="color.text.subtle">Every claim cites the customer reports it came from.</Text>
                {editing ? (
                  <Inline space="space.100">
                    <Btn appearance="subtle" onClick={() => { setContent(artifact.content); setEditing(false); }}>Cancel</Btn>
                    <Btn appearance="primary" isDisabled={Boolean(busy) || content === artifact.content} onClick={async () => {
                      if (await act({ action: "save-artifact", artifactId: artifact.id, content }, "save", "Saved as a new version.")) setEditing(false);
                    }}>{busy === "save" ? "Saving…" : "Save"}</Btn>
                  </Inline>
                ) : <Btn iconBefore="edit" onClick={() => setEditing(true)}>Edit</Btn>}
              </Inline>
              {editing
                ? <TextArea value={content} onChange={(event) => setContent(event.target.value)} minimumRows={24} />
                : <AdfRenderer document={markdownToAdf(parts.body) as never} />}
            </Stack>
          ),
        },
        {
          name: "Sources",
          count: parts.sources.length,
          content: parts.sources.length
            ? <AdfRenderer document={markdownToAdf(parts.sources.join("\n")) as never} />
            : <Text color="color.text.subtle">This version cites no customer reports.</Text>,
        },
        {
          name: "Versions",
          count: versions.length,
          content: (
            <DataTable
              head={{ cells: [
                { key: "version", content: "Version", width: 12 },
                { key: "change", content: "What changed", width: 46 },
                { key: "by", content: "By", width: 15 },
                { key: "date", content: "Date", width: 15 },
                { key: "restore", content: "", width: 12 },
              ] }}
              rows={versions.map((version) => ({
                key: version.id,
                cells: [
                  { key: "version", content: <Text>{`Version ${version.version}`}</Text> },
                  { key: "change", content: <Text>{version.revisionInstruction ? (/^Restored version \d+$/.test(version.revisionInstruction) ? version.revisionInstruction : `Asked: ${version.revisionInstruction}`) : version.version === 1 ? "First draft" : "Edited by hand"}</Text> },
                  { key: "by", content: <Text>{version.createdByName}</Text> },
                  { key: "date", content: <Text>{formatDate(version.createdAt)}</Text> },
                  { key: "restore", content: version.version === artifact.currentVersion
                    ? <Lozenge appearance="success">Current</Lozenge>
                    : <Btn spacing="compact" isDisabled={Boolean(busy)} onClick={async () => {
                      await act({ action: "restore-artifact-version", artifactId: artifact.id, version: version.version }, "restore", `Version ${version.version} restored as version ${artifact.currentVersion + 1}.`);
                    }}>Restore</Btn> },
                ],
              }))}
            />
          ),
        },
      ]} />

      <ModalTransition>
        {sending ? <PlanModal entityType="artifact" entityId={artifact.id} version={artifact.currentVersion} onClose={(published) => {
          setSending(false);
          if (published) void loadJira();
          if (published) notify(`Created ${published.parent.key} with ${plural(published.children.length, "child issue")} in Jira.${attachNote(published)}`);
        }} /> : null}
      </ModalTransition>
    </Stack>
  );
}

export function ArtifactsPage({ selectedId }: { selectedId?: string }) {
  const { snapshot, navigate } = useWorkspace();
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [team, setTeam] = useState<DocumentTeam | "all">("all");
  const selected = snapshot.artifacts.find((item) => item.id === selectedId);
  if (selected) return <DocumentPage artifact={selected} />;

  const search = query.trim().toLowerCase();
  const items = [...snapshot.artifacts].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .filter((item) => (type === "all" || item.type === type) && (team === "all" || documentTeam[item.type] === team) && (!search || [item.title, item.opportunityTitle].some((value) => value.toLowerCase().includes(search))));
  const options = [{ label: "All documents", value: "all" }, ...documentTypes.filter((value) => team === "all" || documentTeam[value] === team).map((value) => ({ label: documentLabel(value), value }))];
  const teamOptions = [{ label: "For every team", value: "all" }, ...teams.map((value) => ({ label: `For ${value.toLowerCase()}`, value }))];
  return (
    <Stack space="space.300">
      <PageHeader title="Artifacts" description="Every document Happy Morse has written, who it’s for, and the customer problem behind it." />
      {snapshot.artifacts.length === 0 ? (
        <EmptyState header="No documents yet" description="Open a problem in the Decision Inbox and ask Happy Morse for a business case, PRD, customer update or release notes. They appear here." />
      ) : (
        <Section>
          <Toolbar count={`${items.length} of ${snapshot.artifacts.length}`}>
            <Box xcss={searchBox}><Textfield placeholder="Search documents or problems" value={query} onChange={(event) => setQuery(event.target.value)} /></Box>
            <Box xcss={filterBox}><Select options={teamOptions} value={teamOptions.find((item) => item.value === team)} onChange={(value: { value: string } | null) => { setTeam((value?.value ?? "all") as DocumentTeam | "all"); setType("all"); }} /></Box>
            <Box xcss={filterBox}><Select options={options} value={options.find((item) => item.value === type)} onChange={(value: { value: string } | null) => setType(value?.value ?? "all")} /></Box>
          </Toolbar>
          <DataTable
            head={{ cells: [
              { key: "document", content: "Document", width: 36 },
              { key: "type", content: "Type", width: 15 },
              { key: "team", content: "For", width: 13 },
              { key: "problem", content: "Customer problem", width: 25 },
              { key: "updated", content: "Updated", width: 11 },
            ] }}
            rows={items.map((item) => ({
              key: item.id,
              cells: [
                { key: "document", content: <TitleLink onClick={() => navigate("artifacts", item.id)}>{item.title}</TitleLink> },
                { key: "type", content: <Text>{documentLabel(item.type)}</Text> },
                { key: "team", content: <Text>{documentTeam[item.type]}</Text> },
                { key: "problem", content: <Cell main={<TitleLink onClick={() => navigate("inbox", item.opportunityId)}>{item.opportunityTitle}</TitleLink>} /> },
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
