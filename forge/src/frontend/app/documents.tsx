import React, { useState } from "react";
import { AdfRenderer, Box, Button, ButtonGroup, Heading, Inline, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, Select, Stack, Tab, TabList, TabPanel, Tabs, Text, TextArea, Textfield } from "@forge/react";
import type { ArtifactType, ArtifactView, OpportunityView } from "../../shared/contracts";
import { markdownToAdf } from "../../markdown";
import { useWorkspace } from "./workspace";
import { formatDate } from "./format";
import { filterBox, notify, panel, searchBox } from "./ui";

// Documents Happy Morse drafts from a customer problem (brief, PRD, user stories…), with the same
// edit, AI revision, version history and approval as the web app.

const documentTypes: ArtifactType[] = ["Opportunity Brief", "PRD", "User Stories", "Acceptance Criteria", "Bug Report"];
export const documentLabel = (type: ArtifactType) => type === "Opportunity Brief" ? "Problem brief" : type;

export function DocumentModal({ artifact, onClose }: { artifact: ArtifactView; onClose: () => void }) {
  const { request, refresh } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(artifact.content);
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState("");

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

  return (
    <Modal onClose={onClose} width="x-large">
      <ModalHeader>
        <Inline space="space.100" alignBlock="center">
          <ModalTitle>{artifact.title}</ModalTitle>
          <Lozenge appearance={artifact.status === "approved" ? "success" : "default"}>{artifact.status}</Lozenge>
        </Inline>
      </ModalHeader>
      <ModalBody>
        <Tabs id={`document-${artifact.id}`}>
          <TabList>
            <Tab>Document</Tab>
            <Tab>Version history</Tab>
          </TabList>
          <TabPanel>
            <Stack space="space.200">
              {editing
                ? <TextArea value={content} onChange={(event) => setContent(event.target.value)} minimumRows={18} />
                : <AdfRenderer document={markdownToAdf(artifact.content) as never} />}
              <Inline space="space.100" alignBlock="center" shouldWrap>
                {editing ? (
                  <ButtonGroup>
                    <Button appearance="subtle" onClick={() => { setContent(artifact.content); setEditing(false); }}>Cancel</Button>
                    <Button isDisabled={Boolean(busy) || content === artifact.content} onClick={async () => {
                      if (await act({ action: "save-artifact", artifactId: artifact.id, content }, "save", "Revision saved.")) setEditing(false);
                    }}>{busy === "save" ? "Saving…" : "Save revision"}</Button>
                  </ButtonGroup>
                ) : <Button onClick={() => setEditing(true)}>Edit</Button>}
              </Inline>
              <Inline space="space.100" alignBlock="center">
                <Box xcss={searchBox}><Textfield placeholder="Ask AI to revise this document…" value={instruction} onChange={(event) => setInstruction(event.target.value)} /></Box>
                <Button isDisabled={Boolean(busy) || instruction.trim().length < 3} onClick={async () => {
                  if (await act({ action: "revise-artifact", artifactId: artifact.id, instruction }, "revise", "Revised with AI. Check the new version.")) setInstruction("");
                }}>{busy === "revise" ? "Revising…" : "Revise with AI"}</Button>
              </Inline>
            </Stack>
          </TabPanel>
          <TabPanel>
            <Stack space="space.150">
              {(artifact.versions ?? []).map((version) => (
                <Box key={version.id} xcss={panel}>
                  <Stack space="space.050">
                    <Text weight="semibold">{`Version ${version.version} · ${version.createdByName} · ${formatDate(version.createdAt)}`}</Text>
                    {version.revisionInstruction ? <Text color="color.text.subtle">{`Instruction: ${version.revisionInstruction}`}</Text> : null}
                  </Stack>
                </Box>
              ))}
            </Stack>
          </TabPanel>
        </Tabs>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>Close</Button>
        {artifact.status !== "approved" ? (
          <Button appearance="primary" isDisabled={Boolean(busy)} onClick={() => { void act({ action: "approve-artifact", artifactId: artifact.id }, "approve", "Approved."); }}>
            {busy === "approve" ? "Approving…" : "Approve"}
          </Button>
        ) : null}
      </ModalFooter>
    </Modal>
  );
}

export function Documents({ opportunity }: { opportunity: OpportunityView }) {
  const { snapshot, request, refresh } = useWorkspace();
  const documents = snapshot.artifacts.filter((item) => item.opportunityId === opportunity.id);
  const [type, setType] = useState<ArtifactType>(documents.some((item) => item.type === "Opportunity Brief") ? "PRD" : "Opportunity Brief");
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = snapshot.artifacts.find((item) => item.id === openId) ?? null;
  const options = documentTypes.map((value) => ({ label: documentLabel(value), value }));
  return (
    <Stack space="space.150">
      <Heading size="small">Documents</Heading>
      {documents.length === 0 ? <Text color="color.text.subtle">No documents yet. Draft one from the evidence below; every claim cites the customer reports.</Text> : null}
      {documents.map((item) => (
        <Inline key={item.id} space="space.100" alignBlock="center">
          <Button appearance="subtle" onClick={() => setOpenId(item.id)}>{item.title}</Button>
          <Lozenge appearance={item.status === "approved" ? "success" : "default"}>{item.status}</Lozenge>
          <Text size="small" color="color.text.subtle">{`v${item.currentVersion} · ${formatDate(item.updatedAt)}`}</Text>
        </Inline>
      ))}
      <Inline space="space.100" alignBlock="center">
        <Box xcss={filterBox}><Select options={options} value={options.find((item) => item.value === type)} onChange={(value: { value: ArtifactType } | null) => value && setType(value.value)} /></Box>
        <Button isDisabled={busy} onClick={async () => {
          setBusy(true);
          try {
            const created = await request({ action: "generate-artifact", opportunityId: opportunity.id, artifactType: type }) as { artifactId?: string; id?: string };
            await refresh();
            const id = created.artifactId ?? created.id;
            if (id) setOpenId(String(id));
            notify(`${documentLabel(type)} drafted.`);
          } catch (error) {
            notify(error instanceof Error ? error.message : "The document could not be drafted. Try again.", { tone: "error" });
          } finally { setBusy(false); }
        }}>{busy ? "Drafting… (up to a minute)" : "Draft a document"}</Button>
      </Inline>
      <ModalTransition>{open ? <DocumentModal artifact={open} onClose={() => setOpenId(null)} /> : null}</ModalTransition>
    </Stack>
  );
}
