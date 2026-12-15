"use client";

import { useEffect, useRef, useState } from "react";
import { Badge as Pill, PageHeader as SectionHeader } from "@happymorse/design-system";
import ProductWorkflowSection from "./product-workflow";
import ProductContextScreen from "./product-context";
import { JiraIntegrationCard, NotionIntegrationCard, SlackIntegrationCard } from "./integration-cards";
import type { WorkspaceSectionName } from "@/lib/workspace-navigation";
import { BackNavigation, type Navigate } from "./pm-workflow";
import WalkthroughScreen, { type WalkthroughId } from "./walkthrough";

const comingLater = [
  { name: "Zendesk", logo: "https://cdn.simpleicons.org/zendesk?viewbox=auto", fallback: "https://www.google.com/s2/favicons?domain=zendesk.com&sz=128" },
  { name: "Gong", logo: "https://www.google.com/s2/favicons?domain=gong.io&sz=128", fallback: "https://cdn.simpleicons.org/gong?viewbox=auto" },
  { name: "GitHub", logo: "https://cdn.simpleicons.org/github?viewbox=auto", fallback: "https://www.google.com/s2/favicons?domain=github.com&sz=128" },
];

const integrationDirectory = [
  { id: "intercom", name: "Intercom", category: "Customer feedback", description: "Import closed conversations as individual customer reports.", logo: "https://cdn.simpleicons.org/intercom?viewbox=auto" },
  { id: "slack", name: "Slack", category: "Customer feedback", description: "Turn messages from selected channels into customer feedback.", logo: "https://www.google.com/s2/favicons?domain=slack.com&sz=128" },
  { id: "notion", name: "Notion", category: "Feedback and documents", description: "Import interview notes and publish approved product documents.", logo: "https://cdn.simpleicons.org/notion?viewbox=auto" },
  { id: "linear", name: "Linear", category: "Product delivery", description: "Sync existing work and send approved problems to your team.", logo: "https://cdn.simpleicons.org/linear?viewbox=auto" },
  { id: "jira", name: "Jira", category: "Product delivery", description: "Sync projects and send approved work as epics and tickets.", logo: "https://cdn.simpleicons.org/jira?viewbox=auto" },
] as const;

type IntegrationId = typeof integrationDirectory[number]["id"];

type LinearState = {
  connected: boolean;
  workspaceName?: string;
  status: string;
  connectionHealth?: { status: string };
  canonicalSync?: {
    status: string; itemsFound: number; itemsCreated: number; itemsUpdated: number; itemsUnchanged: number;
    canonicalFailures: number; startedAt: string | null; completedAt: string | null; errorSummary: string | null;
  };
  semanticIndexing?: { status: "pending" | "indexed" | "failed"; pending: number; indexed: number; failed: number };
  lastSyncAt?: string | null;
  lastSyncStatus?: string | null;
  lastSyncError?: string | null;
  lastSyncResult?: {
    runId: string; outcome: "SUCCESS" | "SUCCESS_WITH_WARNINGS" | "FAILED" | null;
    itemsFound: number; itemsImported: number; itemsUpdated: number; itemsUnchanged: number;
    itemsIndexed: number; indexingFailures: number;
  } | null;
  teams: Array<{ id: string; name: string; key: string }>;
  canManage?: boolean;
};

function LinearSyncSummary({ connection, syncing }: { connection: LinearState; syncing: boolean }) {
  const result = connection.lastSyncResult;
  const canonical = connection.canonicalSync;
  const semantic = connection.semanticIndexing;
  if (syncing) return <p className="integration-note" role="status">{connection.lastSyncStatus === "indexing" ? "Linear issues saved. Making them searchable…" : "Importing Linear issues…"}</p>;
  if (canonical?.status === "failed" || connection.lastSyncStatus === "failed" || result?.outcome === "FAILED") return <p className="workflow-error" role="alert"><b>Import failed</b><br />The Linear connection itself is unaffected. Try Sync now.</p>;
  if (!result?.outcome) return <p className="integration-note">Sync Linear to get current item counts.</p>;
  const canonicalWarnings = canonical?.status === "completed_with_warnings" || (canonical?.canonicalFailures ?? 0) > 0;
  const semanticWarnings = (semantic?.failed ?? result.indexingFailures) > 0 || (semantic?.pending ?? 0) > 0;
  return <div role="status">
    <p className={canonicalWarnings ? "integration-note" : "integration-success"}>
      <b>Import: {canonicalWarnings ? "Completed with warnings" : "Completed"}</b><br />
      {result.itemsFound === 0 ? "0 records found. The sync completed successfully." : `${result.itemsFound} issues found; ${canonical?.canonicalFailures ?? 0} could not be saved.`}
    </p>
    <p className={semanticWarnings ? "integration-note" : "integration-success"}>
      <b>Search: {semanticWarnings ? "Needs attention" : "All issues searchable"}</b><br />
      {semantic ? `${semantic.indexed} searchable, ${semantic.failed} failed, ${semantic.pending} pending.` : `${result.itemsIndexed} indexed, ${result.indexingFailures} failed.`}
    </p>
    <div className="integration-facts">
      <span>Items found<b>{result.itemsFound}</b></span>
      <span>Created<b>{canonical?.itemsCreated ?? result.itemsImported}</b></span>
      <span>Updated<b>{result.itemsUpdated}</b></span>
      <span>Unchanged<b>{result.itemsUnchanged}</b></span>
      <span>Could not save<b>{canonical?.canonicalFailures ?? 0}</b></span>
      <span>{semantic ? "Searchable" : "Made searchable"}<b>{semantic?.indexed ?? result.itemsIndexed}</b></span>
      <span>Search failures<b>{semantic?.failed ?? result.indexingFailures}</b></span>
    </div>
  </div>;
}

function LinearIntegrationCard() {
  const loadVersion = useRef(0);
  const [connection, setConnection] = useState<LinearState>();
  const [busy, setBusy] = useState<"sync" | "disconnect" | "">("");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [error, setError] = useState("");
  const [callbackResult, setCallbackResult] = useState<string | null>(null);
  async function load() {
    const version = ++loadVersion.current;
    const response = await fetch("/api/integrations/linear", { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Linear connection status could not be loaded");
    if (version === loadVersion.current) { setConnection(payload); setError(""); }
  }
  async function act(action: "sync" | "disconnect") {
    loadVersion.current += 1;
    setBusy(action); setError("");
    try {
      const response = await fetch("/api/integrations/linear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || `Linear ${action} could not be completed`);
      setConfirmDisconnect(false); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Linear could not complete this action"); }
    finally { setBusy(""); }
  }
  useEffect(() => {
    const callbackValue = new URLSearchParams(window.location.search).get("linear");
    setCallbackResult(callbackValue);
    load().catch((reason) => setError(reason instanceof Error ? reason.message : "Linear connection status could not be loaded"));
    if (callbackValue !== "cancelled") return;
    const timer = window.setTimeout(() => setCallbackResult(null), 7_000);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!connection || !["syncing", "pending", "indexing"].includes(connection.lastSyncStatus || "")) return;
    const interval = window.setInterval(() => load().catch(() => undefined), 3_000);
    return () => window.clearInterval(interval);
  }, [connection?.lastSyncStatus]);
  const syncing = Boolean(connection?.connected && ["syncing", "pending", "indexing"].includes(connection.lastSyncStatus || ""));
  const connectionLabel = !connection ? "Checking" : connection.status === "connected" ? "Connected" : connection.status === "reauth_required" ? "Reauthentication required" : connection.status === "credentials_invalid" ? "Credentials invalid" : "Disconnected";
  return <article className="integration-card linear-card"><div className="integration-card-head"><span className="integration-logo"><img src="https://cdn.simpleicons.org/linear?viewbox=auto" alt="Linear logo" /></span><Pill tone={connection?.connected ? "progress" : connection?.status === "reauth_required" || connection?.status === "credentials_invalid" ? "coral" : "neutral"}>{connectionLabel}</Pill></div><h3>Linear</h3><div className="integration-facts"><span>Workspace/account<b>{connection?.workspaceName || "—"}</b></span><span>Last successful sync<b>{connection?.lastSyncAt ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(connection.lastSyncAt)) : "Never"}</b></span><span>Connection health<b>{!connection ? "Checking connection…" : connectionLabel}</b></span></div>{connection && <LinearSyncSummary connection={connection} syncing={syncing} />}{callbackResult === "cancelled" && <p className="integration-note hm-notification-info hm-transient-notification" role="status">Linear connection was cancelled. Nothing was changed.</p>}{callbackResult === "permission-denied" && <p className="workflow-error" role="alert">Only a workspace admin can connect Linear.</p>}{callbackResult === "signed-out" && <p className="workflow-error" role="alert">You weren’t signed in when Linear sent you back. Open Happy Morse at the same address as your redirect URL, sign in, and connect again.</p>}{callbackResult === "expired" && <p className="workflow-error" role="alert">That connection link expired or was already used. Click Connect again.</p>}{callbackResult && ["configuration-error", "invalid-callback", "connection-failed"].includes(callbackResult) && <p className="workflow-error" role="alert">Linear could not be connected. Check the OAuth credentials and redirect URI, then try again.</p>}{(error || connection?.lastSyncError) && <p className="workflow-error" role="alert">{error || connection?.lastSyncError}</p>}{connection && connection.canManage === false && !connection.connected && <p className="integration-note">Ask a workspace admin to connect Linear.</p>}<div className="integration-actions">{!connection ? <button type="button" disabled>Checking…</button> : connection.connected ? <><button disabled={!!busy || syncing} onClick={() => act("sync")}>{busy === "sync" ? "Starting sync…" : syncing ? "Syncing…" : "Sync now"}</button>{connection.canManage !== false && <><a href="/api/integrations/linear/connect">Reconnect</a><button className="disconnect-action" disabled={!!busy} onClick={() => setConfirmDisconnect(true)}>Disconnect</button></>}</> : connection.canManage !== false ? <a className="integration-connect" href="/api/integrations/linear/connect">{connection.status === "disconnected" ? "Connect" : "Reconnect"}</a> : null}</div>{confirmDisconnect && <div className="integration-confirm" role="group" aria-label="Confirm disconnect Linear"><p><b>Disconnect Linear?</b><span>Future syncs will stop. Work items already imported will remain.</span></p><div><button disabled={!!busy} onClick={() => setConfirmDisconnect(false)}>Cancel</button><button className="destructive-action" disabled={!!busy} onClick={() => act("disconnect")}>{busy === "disconnect" ? "Disconnecting…" : "Disconnect Linear"}</button></div></div>}</article>;
}

type IntercomState = {
  connected: boolean; status: string; workspaceName: string | null; lastSyncAt: string | null; lastSyncStatus: string | null;
  lastSyncError: string | null; conversations: number; feedbackItems: number; canManage?: boolean;
};

function IntercomIntegrationCard() {
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [connection, setConnection] = useState<IntercomState>();
  const [busy, setBusy] = useState<"sync" | "disconnect" | "">("");
  const [error, setError] = useState("");
  const [callbackResult, setCallbackResult] = useState<string | null>(null);
  async function load() {
    const response = await fetch("/api/integrations/intercom", { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Intercom connection status could not be loaded");
    setConnection(payload); setError("");
  }
  async function act(action: "sync" | "disconnect") {
    setBusy(action); setError("");
    try {
      const response = await fetch("/api/integrations/intercom", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || `Intercom ${action} could not be completed`);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Intercom could not complete this action"); }
    finally { setBusy(""); }
  }
  useEffect(() => {
    setCallbackResult(new URLSearchParams(window.location.search).get("intercom"));
    load().catch((reason) => setError(reason instanceof Error ? reason.message : "Intercom connection status could not be loaded"));
  }, []);
  const statusLabel = !connection ? "Checking" : connection.connected ? "Connected" : connection.status === "reauth_required" ? "Reconnect required" : "Disconnected";
  return <article className="integration-card"><div className="integration-card-head"><span className="integration-logo"><img src="https://cdn.simpleicons.org/intercom?viewbox=auto" alt="Intercom logo" /></span><Pill tone={connection?.connected ? "progress" : connection?.status === "reauth_required" ? "coral" : "neutral"}>{statusLabel}</Pill></div><h3>Intercom</h3>
    <div className="integration-facts"><span>Workspace<b>{connection?.workspaceName || "—"}</b></span><span>Last import<b>{connection?.lastSyncAt ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(connection.lastSyncAt)) : "Never"}</b></span><span>Conversations<b>{connection?.conversations ?? 0}</b></span><span>Feedback items<b>{connection?.feedbackItems ?? 0}</b></span></div>
    <p className="integration-note">Closed conversations are imported continuously and split into one feedback item per problem the customer raised.</p>
    {connection?.lastSyncStatus === "syncing" && <p className="integration-note" role="status">Importing conversations…</p>}
    {callbackResult === "permission-denied" && <p className="workflow-error" role="alert">Only a workspace admin can connect Intercom.</p>}{callbackResult === "signed-out" && <p className="workflow-error" role="alert">You weren’t signed in when Intercom sent you back. Open Happy Morse at the same address as your redirect URL, sign in, and connect again.</p>}{callbackResult === "expired" && <p className="workflow-error" role="alert">That connection link expired or was already used. Click Connect again.</p>}
    {callbackResult && ["configuration-error", "invalid-callback", "connection-failed"].includes(callbackResult) && <p className="workflow-error" role="alert">Intercom could not be connected. Check INTERCOM_CLIENT_ID, INTERCOM_CLIENT_SECRET, and the redirect URI, then try again.</p>}
    {(error || connection?.lastSyncError) && <p className="workflow-error" role="alert">{error || connection?.lastSyncError}</p>}
    <div className="integration-actions">{!connection ? <button type="button" disabled>Checking…</button> : connection.connected ? <><button disabled={!!busy} onClick={() => act("sync")}>{busy === "sync" ? "Starting…" : "Sync now"}</button>{connection.canManage !== false && (confirmDisconnect
      ? <span className="integration-confirm" role="group" aria-label="Confirm disconnect Intercom"><span><b>Disconnect Intercom?</b> Conversations stop importing. Feedback already imported stays.</span><button type="button" disabled={!!busy} onClick={() => setConfirmDisconnect(false)}>Cancel</button><button type="button" className="destructive-action" disabled={!!busy} onClick={async () => { await act("disconnect"); setConfirmDisconnect(false); }}>{busy === "disconnect" ? "Disconnecting…" : "Disconnect Intercom"}</button></span>
      : <button type="button" className="disconnect-action" disabled={!!busy} onClick={() => setConfirmDisconnect(true)}>Disconnect</button>)}</> : connection.canManage !== false ? <a className="integration-connect" href="/api/integrations/intercom/connect">Connect</a> : <p className="integration-note">Ask a workspace admin to connect Intercom.</p>}</div>
  </article>;
}

function IntegrationSettings({ id }: { id: IntegrationId }) {
  switch (id) {
    case "intercom": return <IntercomIntegrationCard />;
    case "slack": return <SlackIntegrationCard />;
    case "notion": return <NotionIntegrationCard />;
    case "linear": return <LinearIntegrationCard />;
    case "jira": return <JiraIntegrationCard />;
  }
}

function Integrations({ focusId, onNavigate }: { focusId?: string; onNavigate: Navigate }) {
  const [callbackId, setCallbackId] = useState<IntegrationId>();
  useEffect(() => { setCallbackId(integrationDirectory.find((item) => new URLSearchParams(window.location.search).has(item.id))?.id); }, []);
  const selectedId = integrationDirectory.some((item) => item.id === focusId) ? (focusId as IntegrationId) : callbackId;
  const selected = integrationDirectory.find((item) => item.id === selectedId);
  if (selected) return <div className="workspace-view record-workspace-view"><div className="record-page integration-record-page">
    <header className="record-page-header"><BackNavigation section="Integrations" onNavigate={onNavigate} onBeforeNavigate={() => setCallbackId(undefined)} /><span className="record-page-location">{selected.name} settings</span></header>
    <main className="integration-detail-content">
      <div className="integration-detail-intro"><span className="integration-logo"><img src={selected.logo} alt={`${selected.name} logo`} /></span><div><p className="record-eyebrow">{selected.category}</p><h1>{selected.name}</h1><p>{selected.description}</p></div></div>
      <div className="integration-detail-card" data-walkthrough="integration-row"><IntegrationSettings id={selected.id} /></div>
    </main>
  </div></div>;
  return <div className="workspace-view integrations-view"><div data-walkthrough="integrations-header"><SectionHeader title="Integrations" description="Choose a tool to connect it, configure what Happy Morse reads, or manage syncing." /></div>
    <div className="integration-scroll-region">
      <section className="integration-directory" data-walkthrough="integrations-directory" aria-label="Available integrations">{integrationDirectory.map((item) => <button type="button" key={item.id} className="integration-directory-item" onClick={() => onNavigate("Integrations", item.id)}><span className="integration-logo"><img src={item.logo} alt="" /></span><span className="integration-directory-name"><small>{item.category}</small><b>{item.name}</b></span><span className="integration-directory-description">{item.description}</span><i aria-hidden="true">→</i></button>)}</section>
      <section className="integration-later"><div className="integration-group-title"><h2>Coming later</h2><p>Additional sources and delivery tools planned for Happy Morse.</p></div><div>{comingLater.map((item) => <button type="button" disabled key={item.name}><span className="integration-logo"><img src={item.logo} alt="" loading="lazy" onError={(event) => { if (event.currentTarget.src !== item.fallback) event.currentTarget.src = item.fallback; }} /></span><b>{item.name}</b><Pill>Coming later</Pill></button>)}</div></section>
    </div>
  </div>;
}

export default function WorkspaceSection({ name, focusId, onNavigate, onStartWalkthrough }: { name: WorkspaceSectionName; focusId?: string; onNavigate: Navigate; onStartWalkthrough: (section: WorkspaceSectionName, guideId: WalkthroughId) => void }) {
  if (["Customer Feedback", "Customer Problems", "Decision History"].includes(name)) {
    return <ProductWorkflowSection name={name as "Customer Feedback" | "Customer Problems" | "Decision History"} selectedId={focusId} onNavigate={onNavigate} />;
  }
  switch (name) {
    case "Product Backlog": return <ProductContextScreen focusId={focusId} onNavigate={onNavigate} />;
    case "Integrations": return <Integrations focusId={focusId} onNavigate={onNavigate} />;
    case "Walkthrough": return <WalkthroughScreen onStartWalkthrough={onStartWalkthrough} />;
    default: return null;
  }
}
