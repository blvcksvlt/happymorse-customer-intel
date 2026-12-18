import React, { useState } from "react";
import { Box, Button, ButtonGroup, DynamicTable, EmptyState, FilePicker, Heading, Inline, Label, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, Select, Stack, Text, TextArea, Textfield, xcss } from "@forge/react";
import type { FeedbackView } from "../../shared/contracts";
import { useWorkspace } from "./workspace";
import { type CsvFile, type FeedbackField, type Mapping, csvFields, decodeFileData, feedbackInputs, guessMapping, mappingProblem, readCsv } from "./csv-mapping";
import { formatDate, formatMoney, plainLabel, plural, shorten } from "./format";
import { Facts, PageHeader, Quote, WorkspaceStatusNotice, filterBox, notify, panel, searchBox, subtlePanel } from "./ui";

const tabRow = xcss({ paddingInline: "space.300", paddingBlockEnd: "space.150" });
const mappingLabel = xcss({ width: "200px" });
const mappingSelect = xcss({ width: "320px" });

// Customer Feedback: every report, wherever it came from in Jira (Service Management requests,
// Customer feedback issues, CSV imports, notes added here), with Happy Morse's analysis.

function statusLozenge(item: FeedbackView) {
  if (item.analysisStatus === "failed") return <Lozenge appearance="removed">Needs attention</Lozenge>;
  if (item.analysisStatus === "cancelled") return <Lozenge appearance="default">Stopped</Lozenge>;
  if (!item.analysis) return <Lozenge appearance="inprogress">Analyzing</Lozenge>;
  return item.analysis.productRelevant ? <Lozenge appearance="success">Analyzed</Lozenge> : <Lozenge appearance="default">Not product relevant</Lozenge>;
}

function sourceUrl(item: FeedbackView) {
  const match = /(https:\/\/\S+\/browse\/[A-Z][A-Z0-9_]+-\d+)/.exec(item.notes ?? "");
  return match?.[1] ?? item.sourceDocument?.url ?? null;
}

function FeedbackDetail({ item }: { item: FeedbackView }) {
  const { request, refresh, navigate, snapshot, user } = useWorkspace();
  const [busy, setBusy] = useState("");
  const [target, setTarget] = useState("");
  async function run(label: string, body: Parameters<typeof request>[0], done: string) {
    setBusy(label);
    try { await request(body); await refresh(); notify(done); }
    catch (error) { notify(error instanceof Error ? error.message : "That didn’t work. Try again.", { tone: "error" }); }
    finally { setBusy(""); }
  }
  const link = sourceUrl(item);
  const problems = snapshot.opportunities.filter((problem) => problem.id !== item.opportunity?.id).map((problem) => ({ label: problem.title, value: problem.id }));
  return (
    <Stack space="space.300">
      <Inline><Button appearance="subtle" onClick={() => navigate("feedback")}>← Customer Feedback</Button></Inline>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">{statusLozenge(item)}<Lozenge>{item.source}</Lozenge></Inline>
        <Heading size="large">{`${item.customerName} · ${item.company}`}</Heading>
      </Stack>
      <Facts items={[
        { label: "Company", value: item.company },
        { label: "ARR", value: item.account?.arr ? formatMoney(item.account.arr, item.account.currency) : item.customerValue || "Not provided" },
        ...(item.account?.segment ? [{ label: "Segment", value: item.account.segment }] : []),
        { label: "Source", value: item.source },
        { label: "Received", value: formatDate(item.occurredAt) },
      ]} />
      <Box xcss={panel}>
        <Stack space="space.100">
          <Heading size="small">Customer report</Heading>
          <Text>{item.feedbackText}</Text>
          {link ? <Link href={link} openNewTab>Open in Jira</Link> : null}
        </Stack>
      </Box>
      {item.analysis ? (
        <Box xcss={panel}>
          <Stack space="space.150">
            <Inline space="space.100" alignBlock="center">
              <Heading size="small">Happy Morse analysis</Heading>
              <Lozenge appearance={item.analysis.productRelevant ? "success" : "default"}>{item.analysis.productRelevant ? "Product relevant" : "Not product relevant"}</Lozenge>
            </Inline>
            <Text>{item.analysis.pmExplanation}</Text>
            <Facts items={[
              { label: "Type", value: plainLabel(item.analysis.feedbackType) },
              { label: "Sentiment", value: plainLabel(item.analysis.sentiment) },
              { label: "Severity", value: plainLabel(item.analysis.severity) },
              { label: "Urgency", value: plainLabel(item.analysis.urgency) },
              { label: "Product area", value: item.analysis.productArea },
            ]} />
            <Stack space="space.025"><Text size="small" color="color.text.subtle">Underlying problem</Text><Text>{item.analysis.underlyingProblem}</Text></Stack>
            <Stack space="space.025"><Text size="small" color="color.text.subtle">Requested outcome</Text><Text>{item.analysis.requestedOutcome}</Text></Stack>
          </Stack>
        </Box>
      ) : (
        <Box xcss={subtlePanel}>
          <Stack space="space.100">
            <Text weight="semibold">{item.analysisStatus === "failed" ? "Analysis needs attention" : item.analysisStatus === "cancelled" ? "Analysis stopped" : "Analysis in progress"}</Text>
            <Text>{item.analysisError || "Happy Morse is interpreting the customer problem."}</Text>
          </Stack>
        </Box>
      )}
      {["failed", "cancelled"].includes(item.analysisStatus) ? (
        <Inline><Button isDisabled={Boolean(busy)} onClick={() => { void run("retry", { action: "reanalyze-feedback", feedbackId: item.id }, "Analysis restarted."); }}>{busy === "retry" ? "Restarting…" : "Retry analysis"}</Button></Inline>
      ) : null}
      <Stack space="space.100">
        <Heading size="small">Where this report lives</Heading>
        {item.opportunity ? <Inline space="space.100" alignBlock="center"><Text>Customer problem:</Text><Button appearance="subtle" onClick={() => navigate("problems", item.opportunity!.id)}>{item.opportunity.title}</Button></Inline> : null}
        {item.matchedContext.map((context) => (
          <Inline key={context.id} space="space.100" alignBlock="center">
            <Text>Existing work:</Text>
            <Button appearance="subtle" onClick={() => navigate("backlog", context.id)}>{`${context.identifier ? `${context.identifier} ` : ""}${context.title}`}</Button>
            <Text size="small" color="color.text.subtle">{context.matchReason}</Text>
          </Inline>
        ))}
        {!item.opportunity && item.matchedContext.length === 0 ? <Text color="color.text.subtle">Not filed under a problem or work item yet.</Text> : null}
        {user.admin && problems.length > 0 ? (
          <Inline space="space.100" alignBlock="center">
            <Box xcss={searchBox}><Select options={problems} placeholder="Move to a customer problem" onChange={(value: { value: string } | null) => setTarget(value?.value ?? "")} /></Box>
            <Button isDisabled={!target || Boolean(busy)} onClick={() => { void run("move", { action: "move-feedback", feedbackIds: [item.id], fromOpportunityId: item.opportunity?.id ?? null, to: { type: "opportunity", id: target } }, "Moved."); }}>Move</Button>
          </Inline>
        ) : null}
      </Stack>
      {item.relevantMemory.length > 0 ? (
        <Stack space="space.100">
          <Heading size="small">Earlier decisions on this</Heading>
          {item.relevantMemory.map((memory) => <Text key={memory.id}>{`${plainLabel(memory.decision)}: ${memory.opportunityTitle} (${formatDate(memory.createdAt)}). ${memory.rationale}`}</Text>)}
        </Stack>
      ) : null}
      {user.admin ? (
        <Inline>
          <Button appearance="danger" isDisabled={Boolean(busy)} onClick={async () => {
            await run("delete", { action: "delete-feedback", feedbackId: item.id }, "Report deleted.");
            navigate("feedback");
          }}>Delete report</Button>
        </Inline>
      ) : null}
    </Stack>
  );
}

const doNotImport = { label: "Do not import", value: "" };

function CsvImport({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { request, refresh } = useWorkspace();
  const [file, setFile] = useState<CsvFile | null>(null);
  const [fileName, setFileName] = useState("");
  const [mapping, setMapping] = useState<Mapping>({});
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  const options = [doNotImport, ...(file?.headers ?? []).filter(Boolean).map((header) => ({ label: header, value: header }))];
  const problem = file ? mappingProblem(file, mapping) : null;
  const inputs = file && !problem ? feedbackInputs(file, mapping, today) : [];
  const usable = inputs.filter((input) => input.feedbackText.length >= 3 && input.customerName && input.company);
  const skipped = inputs.length - usable.length;

  async function load(files: Array<{ data: string; name: string }>) {
    setError("");
    const picked = files[0];
    if (!picked) { setFile(null); setFileName(""); return; }
    try {
      const raw = typeof picked.data === "string" ? picked.data : "";
      const parsed = readCsv(decodeFileData(raw));
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        setError(`The CSV needs a header row and at least one feedback row. (Read ${picked.name}: ${raw.length} characters, starting “${raw.slice(0, 24)}”.)`);
        setFile(null);
        return;
      }
      setFile(parsed);
      setFileName(picked.name);
      setMapping(guessMapping(parsed));
    } catch {
      setError("That file could not be read as CSV.");
    }
  }

  async function run() {
    if (!usable.length) return;
    setBusy(true); setError("");
    let imported = 0;
    let rejected = 0;
    const notes: string[] = [];
    try {
      for (let start = 0; start < usable.length; start += 250) {
        const batch = usable.slice(start, start + 250);
        setProgress(`Importing ${Math.min(start + batch.length, usable.length)} of ${usable.length}…`);
        const response = await request({ action: "import-feedback", inputs: batch }) as { results?: Array<{ index: number; status: string; error?: string; rejected?: boolean }> };
        const results = response.results ?? [];
        const bad = results.filter((result) => result.rejected);
        rejected += bad.length;
        imported += results.length - bad.length;
        notes.push(...bad.slice(0, 3 - notes.length).map((result) => `Row ${start + result.index + 2}: ${result.error ?? "rejected"}`));
      }
      await refresh();
      if (rejected) setError(`${imported} of ${usable.length} rows imported. ${rejected} rejected. ${notes.join(" ")}`);
      else { notify(`${plural(imported, "report")} imported. Happy Morse is analyzing them.`); onDone(); }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The CSV could not be imported.");
    } finally { setBusy(false); setProgress(""); }
  }

  return (
    <>
      <ModalBody>
        <Stack space="space.150">
          <FilePicker label="CSV file" description={fileName ? `${fileName} · ${plural(file?.rows.length ?? 0, "row")} found` : "The first row must contain column names."} onChange={(files) => { void load(files); }} />
          {file ? (
            <Stack space="space.100">
              <Heading size="xsmall">Map your columns</Heading>
              {csvFields.map((field) => (
                <Inline key={field.key} space="space.150" alignBlock="center">
                  <Box xcss={mappingLabel}><Label labelFor={`map-${field.key}`}>{`${field.label}${field.required ? " *" : ""}`}</Label></Box>
                  <Box xcss={mappingSelect}>
                    <Select inputId={`map-${field.key}`} options={options} value={options.find((option) => option.value === (mapping[field.key] ?? "")) ?? doNotImport}
                      onChange={(value: { value: string } | null) => setMapping((current) => ({ ...current, [field.key as FeedbackField]: value?.value || undefined }))} />
                  </Box>
                </Inline>
              ))}
              {!mapping.source || !mapping.date ? <Text size="small" color="color.text.subtle">{`Rows without a ${[!mapping.source ? "source" : "", !mapping.date ? "date" : ""].filter(Boolean).join(" or ")} are saved as ${[!mapping.source ? "“CSV import”" : "", !mapping.date ? "today" : ""].filter(Boolean).join(" and ")}.`}</Text> : null}
              {problem ? <Text color="color.text.warning">{problem}</Text> : null}
              {!problem && skipped ? <Text size="small" color="color.text.subtle">{`${plural(skipped, "row")} without feedback text, customer or company will be skipped.`}</Text> : null}
            </Stack>
          ) : null}
          {progress ? <Text color="color.text.subtle">{progress}</Text> : null}
          {error ? <Text color="color.text.danger">{error}</Text> : null}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onCancel}>Cancel</Button>
        <Button appearance="primary" isDisabled={busy || !file || Boolean(problem) || usable.length === 0} onClick={() => { void run(); }}>{busy ? "Importing…" : usable.length ? `Import ${plural(usable.length, "feedback item")}` : "Import"}</Button>
      </ModalFooter>
    </>
  );
}

function AddFeedback({ onClose }: { onClose: () => void }) {
  const { request, refresh } = useWorkspace();
  const [mode, setMode] = useState<"report" | "csv" | "conversation">("report");
  const [text, setText] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [company, setCompany] = useState("");
  const [arr, setArr] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  async function save() {
    setError("");
    if (!customerName.trim() || !company.trim()) { setError("Add the customer and their company."); return; }
    if (text.trim().length < (mode === "conversation" ? 20 : 3)) { setError(mode === "conversation" ? "Paste the conversation (at least a few sentences)." : "Add what the customer said."); return; }
    setBusy(true);
    try {
      if (mode === "conversation") await request({ action: "add-conversation", input: { title: "", transcript: text.trim(), customerName: customerName.trim(), company: company.trim(), date: today, arr: arr.trim(), segment: "", plan: "" } });
      else await request({ action: "add-feedback", input: { feedbackText: text.trim(), customerName: customerName.trim(), company: company.trim(), source: "Jira app", date: today, arr: arr.trim() } });
      await refresh();
      notify(mode === "conversation" ? "Conversation added. Happy Morse is pulling the customer reports out of it." : "Report added. Happy Morse is analyzing it.");
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The report could not be added.");
    } finally { setBusy(false); }
  }
  return (
    <Modal onClose={onClose} width={mode === "csv" ? "large" : "medium"}>
      <ModalHeader><ModalTitle>Add customer feedback</ModalTitle></ModalHeader>
      <Box xcss={tabRow}>
        <ButtonGroup>
          <Button appearance={mode === "report" ? "primary" : "default"} onClick={() => setMode("report")}>One report</Button>
          <Button appearance={mode === "csv" ? "primary" : "default"} onClick={() => setMode("csv")}>CSV upload</Button>
          <Button appearance={mode === "conversation" ? "primary" : "default"} onClick={() => setMode("conversation")}>Call or interview notes</Button>
        </ButtonGroup>
      </Box>
      {mode === "csv" ? <CsvImport onDone={onClose} onCancel={onClose} /> : (
        <>
          <ModalBody>
            <Stack space="space.150">
              <Textfield placeholder="Customer name" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
              <Textfield placeholder="Company" value={company} onChange={(event) => setCompany(event.target.value)} />
              <Textfield placeholder="ARR (optional), for example 48000" value={arr} onChange={(event) => setArr(event.target.value)} />
              <TextArea placeholder={mode === "conversation" ? "Paste the transcript or notes" : "What the customer said"} value={text} minimumRows={6} onChange={(event) => setText(event.target.value)} />
              {error ? <Text color="color.text.danger">{error}</Text> : null}
            </Stack>
          </ModalBody>
          <ModalFooter>
            <Button appearance="subtle" onClick={onClose}>Cancel</Button>
            <Button appearance="primary" isDisabled={busy} onClick={() => { void save(); }}>{busy ? "Adding…" : "Add"}</Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  );
}

export function FeedbackPage({ selectedId }: { selectedId?: string }) {
  const { snapshot, request, refresh, navigate } = useWorkspace();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("all");
  const [adding, setAdding] = useState(false);
  const selected = snapshot.feedback.find((item) => item.id === selectedId);
  if (selected) return <FeedbackDetail item={selected} />;
  const sources = [...new Set(snapshot.feedback.map((item) => item.source))].sort();
  const options = [{ label: "All sources", value: "all" }, ...sources.map((value) => ({ label: value, value }))];
  const search = query.trim().toLowerCase();
  const items = [...snapshot.feedback].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).filter((item) => (source === "all" || item.source === source)
    && (!search || [item.feedbackText, item.customerName, item.company, item.analysis?.underlyingProblem ?? "", item.opportunity?.title ?? ""].some((value) => value.toLowerCase().includes(search))));
  const companies = new Set(snapshot.feedback.map((item) => item.company)).size;
  return (
    <Stack space="space.300">
      <PageHeader kicker="Customer Feedback" title="Customer Feedback" description={`${plural(snapshot.feedback.length, "report")} from ${plural(companies, "company")}. Service Management requests and Customer feedback issues arrive here on their own.`}>
        <Button appearance="primary" onClick={() => setAdding(true)}>Add feedback</Button>
      </PageHeader>
      <WorkspaceStatusNotice snapshot={snapshot} request={request} onRefresh={refresh} />
      {snapshot.unassignedFeedbackCount > 0 ? <Text color="color.text.subtle">{`${plural(snapshot.unassignedFeedbackCount, "report")} not filed under a problem or work item yet.`}</Text> : null}
      {snapshot.feedback.length === 0 ? (
        <EmptyState header="No customer feedback yet"
          description="Choose your Jira Service Management projects in Jira settings → Apps → Happy Morse, create issues of the Customer feedback type (or label them customer-feedback), or use Add feedback to upload a CSV." />
      ) : (
        <Stack space="space.200">
          <Inline space="space.150" alignBlock="center" shouldWrap>
            <Box xcss={searchBox}><Textfield placeholder="Customer, company, or what they said" value={query} onChange={(event) => setQuery(event.target.value)} /></Box>
            <Box xcss={filterBox}><Select options={options} value={options.find((item) => item.value === source)} onChange={(value: { value: string } | null) => setSource(value?.value ?? "all")} /></Box>
            <Text color="color.text.subtle">{`${items.length} of ${snapshot.feedback.length}`}</Text>
          </Inline>
          <DynamicTable
            head={{ cells: [
              { key: "report", content: "Report" },
              { key: "customer", content: "Customer" },
              { key: "problem", content: "Customer problem" },
              { key: "status", content: "Analysis" },
              { key: "date", content: "Received" },
            ] }}
            rows={items.map((item) => ({
              key: item.id,
              cells: [
                { key: "report", content: <Stack space="space.025"><Button appearance="subtle" spacing="none" onClick={() => navigate("feedback", item.id)}>{shorten(item.feedbackText, 90)}</Button><Text size="small" color="color.text.subtle">{item.source}</Text></Stack> },
                { key: "customer", content: <Text>{`${item.customerName} · ${item.company}`}</Text> },
                { key: "problem", content: item.opportunity ? <Button appearance="subtle" spacing="none" onClick={() => navigate("problems", item.opportunity!.id)}>{shorten(item.opportunity.title, 50)}</Button> : <Text color="color.text.subtle">–</Text> },
                { key: "status", content: statusLozenge(item) },
                { key: "date", content: <Text>{formatDate(item.occurredAt)}</Text> },
              ],
            }))}
            rowsPerPage={25}
          />
        </Stack>
      )}
      <ModalTransition>{adding ? <AddFeedback onClose={() => setAdding(false)} /> : null}</ModalTransition>
    </Stack>
  );
}

