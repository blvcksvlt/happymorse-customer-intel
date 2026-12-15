"use client";

import { useEffect, useRef, useState } from "react";
import { Badge as Pill } from "@happymorse/design-system";
import { send } from "./use-workspace";

// Integration cards for Slack, Jira, and Notion. Connecting is one click through each tool's own consent
// screen; the options here only decide what Happy Morse reads and where it posts.

type Base = { connected: boolean; status: string; workspaceName: string | null; lastSyncAt: string | null; lastSyncStatus: string | null; lastSyncError: string | null; canManage?: boolean };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  return await send(url, init) as T;
}

// Disconnecting stops imports and sending, so it asks once before acting.
function DisconnectButton({ name, consequence, busy, onConfirm }: { name: string; consequence: string; busy: boolean; onConfirm: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) return <button type="button" className="disconnect-action" disabled={busy} onClick={() => setConfirming(true)}>Disconnect</button>;
  return <div className="integration-confirm" role="group" aria-label={`Confirm disconnect ${name}`}>
    <p><b>Disconnect {name}?</b><span>{consequence}</span></p>
    <div><button type="button" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button><button type="button" className="destructive-action" disabled={busy} onClick={() => { onConfirm(); setConfirming(false); }}>Disconnect {name}</button></div>
  </div>;
}

function useIntegration<T extends Base>(provider: "slack" | "jira" | "notion") {
  const [state, setState] = useState<T>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [noticeVersion, setNoticeVersion] = useState(0);
  const [callback, setCallback] = useState<string | null>(null);
  const noticeTimer = useRef<number>(undefined);
  const load = () => call<T>(`/api/integrations/${provider}`).then((value) => { setState(value); setError(""); }).catch((reason) => setError(reason.message));
  const showNotice = (message: string) => {
    window.clearTimeout(noticeTimer.current);
    setNotice(message);
    setNoticeVersion((current) => current + 1);
    noticeTimer.current = window.setTimeout(() => setNotice(""), 7_000);
  };
  useEffect(() => {
    const callbackValue = new URLSearchParams(window.location.search).get(provider);
    setCallback(callbackValue);
    load();
    if (!["connected", "cancelled"].includes(callbackValue ?? "")) return () => window.clearTimeout(noticeTimer.current);
    const callbackTimer = window.setTimeout(() => {
      setCallback(null);
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete(provider);
      window.history.replaceState(window.history.state, "", `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
    }, 7_000);
    return () => { window.clearTimeout(callbackTimer); window.clearTimeout(noticeTimer.current); };
  }, []);
  async function act(action: string, body: Record<string, unknown> = {}, done = "") {
    setBusy(action); setError(""); setNotice("");
    try {
      const result = await call<Record<string, unknown>>(`/api/integrations/${provider}`, { method: "POST", body: JSON.stringify({ action, ...body }) });
      if (done) showNotice(done);
      await load();
      return result;
    } catch (reason) { setError(reason instanceof Error ? reason.message : "That didn’t work"); return null; }
    finally { setBusy(""); }
  }
  return { state, error, busy, notice, noticeVersion, callback, act, reload: load };
}

function statusLabel(state: Base | undefined) {
  return !state ? "Checking" : state.connected ? "Connected" : state.status === "reauth_required" ? "Reconnect required" : "Not connected";
}

function CardShell({ name, logo, state, error, notice, noticeVersion, callback, description, children, connectHref, onRetry }: {
  name: string; logo: string; state: Base | undefined; error: string; notice: string; noticeVersion: number; callback: string | null; description: string; children?: React.ReactNode; connectHref: string; onRetry: () => void;
}) {
  return <article className="integration-card hm-integration">
    <div className="integration-card-head"><span className="integration-logo"><img src={logo} alt={`${name} logo`} onError={(event) => {
      // The icon CDN doesn't host every brand (Slack was removed); fall back to the site's own icon.
      const fallback = `https://www.google.com/s2/favicons?domain=${name.toLowerCase() === "jira" ? "atlassian.com" : `${name.toLowerCase()}.com`}&sz=128`;
      if (event.currentTarget.src !== fallback) event.currentTarget.src = fallback;
    }} /></span><Pill tone={state?.connected ? "progress" : state?.status === "reauth_required" ? "coral" : "neutral"}>{statusLabel(state)}</Pill></div>
    <h3>{name}</h3>
    <p className="integration-note">{description}</p>
    {state?.connected && <div className="integration-facts"><span>Workspace<b>{state.workspaceName ?? "—"}</b></span><span>Last sync<b>{state.lastSyncAt ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(state.lastSyncAt)) : "—"}</b></span></div>}
    {callback === "connected" && <p className="integration-success hm-transient-notification" role="status">{name} connected.</p>}
    {callback === "cancelled" && <p className="integration-note hm-notification-info hm-transient-notification" role="status">Connection cancelled. Nothing changed.</p>}
    {callback === "permission-denied" && <p className="workflow-error" role="alert">Only a workspace admin can connect {name}.</p>}
    {callback === "signed-out" && <p className="workflow-error" role="alert">You weren’t signed in when {name} sent you back. Open Happy Morse at the same address as your redirect URL ({typeof window !== "undefined" ? window.location.origin : "this address"} now), sign in, and connect again.</p>}
    {callback === "expired" && <p className="workflow-error" role="alert">That connection link expired or was already used. Click Connect again.</p>}
    {callback && ["configuration-error", "invalid-callback", "connection-failed"].includes(callback) && <p className="workflow-error" role="alert">{name} couldn’t be connected. Check the {name.toUpperCase()}_* settings in the server environment, then try again.</p>}
    {(error || state?.lastSyncError) && <p className="workflow-error" role="alert">{error || state?.lastSyncError}</p>}
    {notice && <p key={noticeVersion} className="integration-success hm-transient-notification" role="status">{notice}</p>}
    {!state && error && <div className="integration-actions"><button type="button" onClick={onRetry}>Try again</button></div>}
    {state?.connected ? children : state && (state.canManage !== false
      ? <div className="integration-actions"><a className="integration-connect" href={connectHref}>{state.status === "reauth_required" ? "Reconnect" : "Connect"}</a></div>
      : <p className="integration-note">Ask a workspace admin to connect {name}.</p>)}
  </article>;
}

type SlackState = Base & { channels: Array<{ id: string; name: string; isPrivate: boolean; isMember: boolean }>; feedbackChannelIds: string[]; digestChannelId: string | null };

export function SlackIntegrationCard() {
  const { state, error, busy, notice, noticeVersion, callback, act, reload } = useIntegration<SlackState>("slack");
  const [feedbackChannels, setFeedbackChannels] = useState<string[]>([]);
  const [digestChannel, setDigestChannel] = useState("");
  const [invite, setInvite] = useState<string[]>([]);
  useEffect(() => { if (state) { setFeedbackChannels(state.feedbackChannelIds); setDigestChannel(state.digestChannelId ?? ""); } }, [state?.feedbackChannelIds.join(","), state?.digestChannelId]);
  const manage = state?.canManage !== false;
  return <CardShell name="Slack" logo="https://cdn.simpleicons.org/slack?viewbox=auto" state={state} error={error} notice={notice} noticeVersion={noticeVersion} callback={callback} connectHref="/api/integrations/slack/connect" onRetry={reload}
    description="Messages in the channels you choose (like #customer-feedback) become customer feedback. A weekly digest of decisions is posted every Monday.">
    <div className="hm-integration-config">
      <label>Feedback channels
        <div className="hm-channel-list">{state?.channels.length ? state.channels.map((channel) => <label key={channel.id} className="hm-check">
          <input type="checkbox" disabled={!manage} checked={feedbackChannels.includes(channel.id)} onChange={(event) => setFeedbackChannels(event.target.checked ? [...feedbackChannels, channel.id] : feedbackChannels.filter((id) => id !== channel.id))} />
          {channel.isPrivate ? "🔒 " : "#"}{channel.name}
        </label>) : <span className="pm-muted">No channels found.</span>}</div>
      </label>
      <label>Weekly digest channel
        <select value={digestChannel} disabled={!manage} onChange={(event) => setDigestChannel(event.target.value)}><option value="">Don’t post a digest</option>{state?.channels.map((channel) => <option key={channel.id} value={channel.id}>{channel.isPrivate ? "🔒 " : "#"}{channel.name}</option>)}</select>
      </label>
      {invite.length > 0 && <p className="integration-note">Invite Happy Morse to {invite.join(", ")} in Slack (type <code>/invite @Happy Morse</code> in the channel).</p>}
    </div>
    <div className="integration-actions">
      {manage && <button type="button" disabled={!!busy} onClick={async () => { const result = await act("configure", { feedbackChannelIds: feedbackChannels, digestChannelId: digestChannel || null }, "Saved."); setInvite((result?.needsInvite as string[] | undefined) ?? []); }}>{busy === "configure" ? "Saving…" : "Save"}</button>}
      <button type="button" disabled={!!busy || feedbackChannels.length === 0} onClick={() => act("sync", {}, "Importing new messages…")}>{busy === "sync" ? "Starting…" : "Sync now"}</button>
      <button type="button" disabled={!!busy || !state?.digestChannelId} onClick={() => act("send-digest", {}, "Digest queued — it will appear in Slack shortly.")}>{busy === "send-digest" ? "Sending…" : "Send digest now"}</button>
      {manage && <DisconnectButton name="Slack" consequence="Feedback channels stop importing and the weekly digest stops. Feedback already imported stays." busy={!!busy} onConfirm={() => act("disconnect", {}, "Slack disconnected.")} />}
    </div>
  </CardShell>;
}

type JiraState = Base & { siteUrl: string | null; projects: Array<{ id: string; key: string; name: string }>; syncProjectKeys: string[]; liveUpdates: boolean; liveUpdatesError: string | null };

export function JiraIntegrationCard() {
  const { state, error, busy, notice, noticeVersion, callback, act, reload } = useIntegration<JiraState>("jira");
  const [keys, setKeys] = useState<string[]>([]);
  useEffect(() => { if (state) setKeys(state.syncProjectKeys); }, [state?.syncProjectKeys.join(",")]);
  const manage = state?.canManage !== false;
  return <CardShell name="Jira" logo="https://cdn.simpleicons.org/jira?viewbox=auto" state={state} error={error} notice={notice} noticeVersion={noticeVersion} callback={callback} connectHref="/api/integrations/jira/connect" onRetry={reload}
    description="Jira issues appear in Product Backlog, so customer reports can be linked to them. Approved problems and documents can be sent back as an epic with child tickets.">
    <p className={state?.liveUpdates ? "integration-success" : "integration-note"}>{state?.liveUpdates ? "Live updates on — changes in Jira appear within a minute." : state?.liveUpdatesError ?? "Syncing hourly."}</p>
    <div className="hm-integration-config">
      <label>Projects to sync <span className="optional">{keys.length ? `${keys.length} selected` : "All projects"}</span>
        <div className="hm-channel-list">{state?.projects.length ? state.projects.map((project) => <label key={project.id} className="hm-check">
          <input type="checkbox" disabled={!manage} checked={keys.includes(project.key)} onChange={(event) => setKeys(event.target.checked ? [...keys, project.key] : keys.filter((key) => key !== project.key))} />
          {project.name} ({project.key})
        </label>) : <span className="pm-muted">No projects found.</span>}</div>
      </label>
    </div>
    <div className="integration-actions">
      {manage && <button type="button" disabled={!!busy} onClick={() => act("configure", { syncProjectKeys: keys }, "Saved. Syncing the selected projects…")}>{busy === "configure" ? "Saving…" : "Save"}</button>}
      <button type="button" disabled={!!busy} onClick={() => act("sync", {}, "Sync started.")}>{busy === "sync" ? "Starting…" : "Sync now"}</button>
      {manage && <DisconnectButton name="Jira" consequence="Jira issues stop syncing and you can’t send tickets to Jira. Work already imported stays." busy={!!busy} onConfirm={() => act("disconnect", {}, "Jira disconnected.")} />}
    </div>
  </CardShell>;
}

type NotionState = Base & { pages: Array<{ id: string; title: string }>; defaultPageId: string | null };

export function NotionIntegrationCard() {
  const { state, error, busy, notice, noticeVersion, callback, act, reload } = useIntegration<NotionState>("notion");
  const [defaultPage, setDefaultPage] = useState("");
  const [importing, setImporting] = useState(false);
  const [importPage, setImportPage] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [company, setCompany] = useState("");
  useEffect(() => { if (state) { setDefaultPage(state.defaultPageId ?? ""); setImportPage((current) => current || state.pages[0]?.id || ""); } }, [state?.defaultPageId, state?.pages.length]);
  const manage = state?.canManage !== false;
  return <CardShell name="Notion" logo="https://cdn.simpleicons.org/notion?viewbox=auto" state={state} error={error} notice={notice} noticeVersion={noticeVersion} callback={callback} connectHref="/api/integrations/notion/connect" onRetry={reload}
    description="Publish approved problem briefs and PRDs as Notion pages, and import interview notes as customer feedback. Happy Morse only sees pages you share with it.">
    <div className="hm-integration-config">
      {state?.pages.length === 0 && <p className="integration-note">No pages are shared yet. In Notion, open a page → ••• → Connections → add Happy Morse.</p>}
      <label>Publish documents under
        <select value={defaultPage} disabled={!manage || !state?.pages.length} onChange={(event) => setDefaultPage(event.target.value)}><option value="">Ask each time</option>{state?.pages.map((page) => <option key={page.id} value={page.id}>{page.title}</option>)}</select>
      </label>
      {importing && <div className="hm-import">
        <label>Notes page<select value={importPage} onChange={(event) => setImportPage(event.target.value)}>{state?.pages.map((page) => <option key={page.id} value={page.id}>{page.title}</option>)}</select></label>
        <label>Customer name<input value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Who was interviewed" /></label>
        <label>Company<input value={company} onChange={(event) => setCompany(event.target.value)} placeholder="Their company" /></label>
      </div>}
    </div>
    <div className="integration-actions">
      {manage && <button type="button" disabled={!!busy} onClick={() => act("configure", { defaultPageId: defaultPage || null }, "Saved.")}>{busy === "configure" ? "Saving…" : "Save"}</button>}
      {importing
        ? <button type="button" disabled={!!busy || !importPage || !customerName.trim() || !company.trim()} onClick={async () => { const result = await act("import-page", { pageId: importPage, customerName, company }, "Imported. Happy Morse is splitting the notes into feedback."); if (result) { setImporting(false); setCustomerName(""); setCompany(""); } }}>{busy === "import-page" ? "Importing…" : "Import notes"}</button>
        : <button type="button" disabled={!!busy || !state?.pages.length} onClick={() => setImporting(true)}>Import interview notes</button>}
      {manage && <DisconnectButton name="Notion" consequence="You can’t publish documents or import notes. Pages already published stay in Notion." busy={!!busy} onConfirm={() => act("disconnect", {}, "Notion disconnected.")} />}
    </div>
  </CardShell>;
}
