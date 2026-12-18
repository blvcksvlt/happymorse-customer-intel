import React, { useEffect, useState } from "react";
import ForgeReconciler, { Box, Button, DynamicTable, Heading, Inline, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, SectionMessage, Spinner, Stack, Text, xcss } from "@forge/react";
import { call } from "./call";
import type { ChallengeRecord, HealthView, IssueInsight, Quote, ScoreView } from "../types";
import { ChallengeView, ErrorMessage, Explanation, IssueLink, Quotes, ScoreLozenge, StrengthLozenge, TrendLozenge } from "./components";

// Project page: the project's open work ranked by customer impact, and the customer problems Jira does
// not cover yet. Committing one runs the challenge first and creates a Jira issue with the evidence.
type Problem = { id: string; title: string; problemStatement: string; summary: string; score: ScoreView | null; health: HealthView | null; fingerprint: string | null; quotes: Quote[] };
type Status = { feedback: number; analyzing: number; problems: number; jiraIssues: number; lastBacklogSyncAt: string | null };
type Backlog = { projectKey: string | null; issues: IssueInsight[]; problems: Problem[]; status: Status; error?: string };

const section = xcss({ paddingBlock: "space.200" });

function CommitDialog(props: { problem: Problem; projectKey: string | null; onClose: (createdKey?: string) => void }) {
  const [challenge, setChallenge] = useState<ChallengeRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [created, setCreated] = useState<{ key: string; url: string } | null>(null);

  useEffect(() => {
    call<{ challenge?: ChallengeRecord; error?: string }>("runProblemChallenge", { opportunityId: props.problem.id }).then((result) => {
      if (result.error) setError(result.error);
      setChallenge(result.challenge ?? null);
      setBusy(false);
    });
  }, [props.problem.id]);

  const acknowledge = async () => {
    if (!challenge) return;
    setBusy(true);
    const result = await call<{ challenge?: ChallengeRecord; error?: string }>("acknowledgeProblemChallenge", { opportunityId: props.problem.id, fingerprint: challenge.fingerprint });
    if (result.error) setError(result.error);
    if (result.challenge) setChallenge(result.challenge);
    setBusy(false);
  };

  const commit = async () => {
    setBusy(true);
    setError(null);
    const result = await call<{ key?: string; url?: string; error?: string }>("createIssueForProblem", { opportunityId: props.problem.id, projectKey: props.projectKey });
    if (result.error) setError(result.error);
    if (result.key) setCreated({ key: result.key, url: result.url ?? "" });
    setBusy(false);
  };

  return (
    <Modal onClose={() => props.onClose(created?.key)} width="large">
      <ModalHeader><ModalTitle>{`Commit to: ${props.problem.title}`}</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <ErrorMessage error={error} />
          {created ? (
            <SectionMessage appearance="success" title="Jira issue created">
              <IssueLink url={created.url} label={`${created.key}: ${props.problem.title}`} />
            </SectionMessage>
          ) : challenge ? (
            <ChallengeView record={challenge} acknowledged={Boolean(challenge.acknowledgedAt)} busy={busy} onAcknowledge={acknowledge} />
          ) : (
            <Spinner label="Checking the evidence and writing the case against" />
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button onClick={() => props.onClose(created?.key)}>{created ? "Close" : "Cancel"}</Button>
        {!created && (
          <Button appearance="primary" isDisabled={busy || !challenge?.acknowledgedAt} onClick={commit}>Commit and create Jira issue</Button>
        )}
      </ModalFooter>
    </Modal>
  );
}

function App() {
  const [data, setData] = useState<Backlog | null>(null);
  const [loading, setLoading] = useState(true);
  const [committing, setCommitting] = useState<Problem | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    call<Backlog>("getRankedBacklog").then((result) => {
      setData(result);
      setLoading(false);
    });
  };
  useEffect(load, []);

  if (loading && !data) return <Spinner label="Ranking the backlog by customer evidence" />;
  if (!data || data.error) return <ErrorMessage error={data?.error ?? "The ranked backlog could not be loaded."} />;

  const withEvidence = data.issues.filter((issue) => issue.score);
  const rows = data.issues.map((issue, index) => ({
    key: issue.issueId,
    cells: [
      { key: "rank", content: <Text>{issue.score ? String(index + 1) : "–"}</Text> },
      { key: "issue", content: <Stack space="space.050"><IssueLink url={issue.url} label={`${issue.key} ${issue.summary}`} />{expanded === issue.issueId && <Box xcss={section}><Stack space="space.150"><Explanation score={issue.score} /><Quotes quotes={issue.quotes} /></Stack></Box>}</Stack> },
      { key: "impact", content: <ScoreLozenge score={issue.score} /> },
      { key: "customers", content: <Text>{issue.score ? `${issue.score.accountCount}${issue.score.arrLabel ? ` · ${issue.score.arrLabel}` : ""}` : "–"}</Text> },
      { key: "trend", content: <TrendLozenge trend={issue.score?.trend} /> },
      { key: "evidence", content: <StrengthLozenge health={issue.health} /> },
      { key: "status", content: <Lozenge>{issue.status}</Lozenge> },
      { key: "why", content: issue.score ? <Button appearance="subtle" onClick={() => setExpanded(expanded === issue.issueId ? null : issue.issueId)}>{expanded === issue.issueId ? "Hide" : "Why"}</Button> : <Text>{" "}</Text> },
    ],
  }));

  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="center">
        <Text>{`${data.status.feedback} customer reports · ${data.status.problems} customer problems · ${data.status.jiraIssues} Jira issues tracked${data.status.analyzing ? ` · ${data.status.analyzing} reports still being analyzed` : ""}`}</Text>
        <Button appearance="subtle" onClick={load} isDisabled={loading}>Refresh</Button>
      </Inline>

      {data.problems.length > 0 && (
        <Stack space="space.150">
          <Heading size="small">Customer problems with no Jira issue yet</Heading>
          {data.problems.slice(0, 5).map((problem) => (
            <Inline key={problem.id} spread="space-between" alignBlock="center">
              <Stack space="space.050">
                <Inline space="space.100" alignBlock="center"><ScoreLozenge score={problem.score} /><StrengthLozenge health={problem.health} /><Text weight="semibold">{problem.title}</Text></Inline>
                <Text size="small">{problem.score?.explanation.slice(0, 2).join(" · ") ?? problem.problemStatement}</Text>
              </Stack>
              <Button onClick={() => setCommitting(problem)}>Challenge and commit</Button>
            </Inline>
          ))}
        </Stack>
      )}

      <Stack space="space.150">
        <Heading size="small">{`Open work ranked by customer impact${data.projectKey ? ` in ${data.projectKey}` : ""}`}</Heading>
        {withEvidence.length === 0 && (
          <SectionMessage appearance="information">
            <Text>No customer feedback is matched to these issues yet. An admin can load the demo or import feedback under Apps, then Happy Morse.</Text>
          </SectionMessage>
        )}
        <DynamicTable
          head={{ cells: ["#", "Issue", "Impact", "Customers · ARR", "Trend", "Evidence", "Status", ""].map((content, index) => ({ key: `h${index}`, content })) }}
          rows={rows}
          rowsPerPage={25}
          isLoading={loading}
        />
      </Stack>

      <ModalTransition>
        {committing && <CommitDialog problem={committing} projectKey={data.projectKey} onClose={(createdKey) => { setCommitting(null); if (createdKey) load(); }} />}
      </ModalTransition>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
