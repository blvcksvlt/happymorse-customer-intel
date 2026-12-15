"use client";

import { useContext, useEffect, useState } from "react";
import { MorseLoader } from "@happymorse/design-system";
import type { DeliveryPlan, DeliveryProvider, PublicationView } from "@happymorse/product-intelligence/contracts";
import { useDialog } from "./use-dialog";
import { DemoWorkspaceContext, send } from "./use-workspace";
import { safeExternalUrl } from "@/lib/safe-url";

// "Send to Linear / Jira / Notion" for approved work. The PM always reviews exactly what will be created —
// ticket titles, which tickets to include, destination — before anything leaves Happy Morse.

const providerNames: Record<DeliveryProvider, string> = { linear: "Linear", jira: "Jira", notion: "Notion" };
const providerLogos: Record<DeliveryProvider, string> = {
  linear: "https://www.google.com/s2/favicons?domain=linear.app&sz=64",
  jira: "https://www.google.com/s2/favicons?domain=atlassian.com&sz=64",
  notion: "https://www.google.com/s2/favicons?domain=notion.so&sz=64",
};
const priorityLabels: Record<DeliveryPlan["priority"], string> = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };

type Status = { connected: Record<DeliveryProvider, boolean>; publications: PublicationView[] };
type Entity = { entityType: "opportunity" | "artifact"; entityId: string };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  return await send(url, init) as T;
}

function SentSummary({ provider, publications }: { provider: DeliveryProvider; publications: PublicationView[] }) {
  const created = publications.filter((item) => item.provider === provider && item.status === "created");
  const failed = publications.filter((item) => item.provider === provider && item.status === "failed");
  if (created.length === 0 && failed.length === 0) return null;
  const parent = created.find((item) => item.itemKey === "parent" || item.itemKey === "page");
  const children = created.filter((item) => item.itemKey.startsWith("child:"));
  return <p className="hm-sent">
    <img src={providerLogos[provider]} alt="" />
    {safeExternalUrl(parent?.url) ? <a href={safeExternalUrl(parent?.url)!} target="_blank" rel="noreferrer">{provider === "notion" ? "Notion page" : parent?.externalKey ?? parent?.title} ↗</a> : <span>{providerNames[provider]}</span>}
    {parent?.stateName && <span className={`hm-delivery-chip hm-delivery-${parent.stateType === "completed" ? "done" : parent.stateType === "canceled" || parent.stateType === "deleted" ? "canceled" : parent.stateType === "started" ? "in_progress" : "not_started"}`}>{parent.stateName}</span>}
    {children.length > 0 && <span> + {children.length} {children.length === 1 ? "child ticket" : "child tickets"}</span>}
    {failed.length > 0 && <span className="hm-sent-failed"> · {failed.length} failed — send again to retry</span>}
  </p>;
}

// The landing page tour shows Linear and Jira connected, without asking the API.
const demoStatus: Status = { connected: { linear: true, jira: true, notion: false }, publications: [] };

export function SendToTools({ entity, description }: { entity: Entity; description: string }) {
  const demo = useContext(DemoWorkspaceContext);
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [open, setOpen] = useState<DeliveryProvider | null>(null);
  const load = () => demo
    ? Promise.resolve(setStatus(demoStatus))
    : api<Status>(`/api/delivery?entityType=${entity.entityType}&entityId=${entity.entityId}`).then(setStatus).catch((reason) => setError(reason.message));
  useEffect(() => { setStatus(undefined); load(); }, [entity.entityId]);
  const connected = status ? (Object.keys(providerNames) as DeliveryProvider[]).filter((provider) => status.connected[provider]) : [];
  return <section className="hm-send">
    <div><b>Send to your team’s tools</b><p>{description}</p></div>
    {status && (Object.keys(providerNames) as DeliveryProvider[]).map((provider) => <SentSummary key={provider} provider={provider} publications={status.publications} />)}
    {!status ? (error ? <p className="workflow-error" role="alert">{error} <button type="button" className="pm-link" onClick={() => { setError(""); load(); }}>Try again</button></p> : <p className="pm-muted">Checking connected tools…</p>)
      : connected.length === 0 ? <p className="pm-muted">Connect Linear, Jira, or Notion in Integrations to send approved work there.</p>
        : <div className="hm-send-buttons">{connected.map((provider) => {
          const sent = status.publications.some((item) => item.provider === provider && item.status === "created");
          return <button type="button" key={provider} className="secondary-action" onClick={() => setOpen(provider)}><img src={providerLogos[provider]} alt="" />{sent ? `Send to ${providerNames[provider]} again` : `Send to ${providerNames[provider]}`}</button>;
        })}</div>}
    {open && <SendDialog provider={open} entity={entity} publications={status?.publications ?? []} onClose={() => setOpen(null)} onSent={load} />}
  </section>;
}

type Destinations = {
  teams?: Array<{ id: string; name: string; key: string }>;
  projects?: Array<{ id: string; name: string; key?: string; teamIds?: string[] }>;
  pages?: Array<{ id: string; title: string }>;
  defaultPageId?: string | null;
};

type Result = { results: Array<{ itemKey: string; title: string; key: string | null; url: string | null; created: boolean }>; failed: number };

function SendDialog({ provider, entity, publications, onClose, onSent }: { provider: DeliveryProvider; entity: Entity; publications: PublicationView[]; onClose: () => void; onSent: () => void }) {
  const [plan, setPlan] = useState<DeliveryPlan>();
  const [destinations, setDestinations] = useState<Destinations>();
  const [included, setIncluded] = useState<Record<string, boolean>>({});
  const [teamId, setTeamId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [pageId, setPageId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result>();
  const name = providerNames[provider];
  const alreadySent = new Set(publications.filter((item) => item.provider === provider && item.status === "created").map((item) => item.itemKey));

  const dialog = useDialog<HTMLElement>(onClose, { busy });

  const prepare = () => {
    setError("");
    Promise.all([
      api<DeliveryPlan>("/api/delivery", { method: "POST", body: JSON.stringify({ action: "plan", ...entity }) }),
      api<Destinations>(`/api/delivery?provider=${provider}`),
    ]).then(([nextPlan, nextDestinations]) => {
      setPlan(nextPlan);
      setDestinations(nextDestinations);
      setIncluded(Object.fromEntries(nextPlan.children.map((child) => [child.key, true])));
      setTeamId(nextDestinations.teams?.[0]?.id ?? "");
      setProjectId(provider === "jira" ? nextDestinations.projects?.[0]?.key ?? "" : "");
      setPageId(nextDestinations.defaultPageId ?? nextDestinations.pages?.[0]?.id ?? "");
    }).catch((reason) => setError(reason.message));
  };
  useEffect(prepare, [provider, entity.entityId]);

  const updateChild = (key: string, title: string) => setPlan((current) => current && { ...current, children: current.children.map((child) => child.key === key ? { ...child, title } : child) });
  const children = plan?.children.filter((child) => included[child.key]) ?? [];
  const newCount = provider === "notion" ? 1 : (alreadySent.has("parent") ? 0 : 1) + children.filter((child) => !alreadySent.has(`child:${child.key}`)).length;
  const linearProjects = (destinations?.projects ?? []).filter((project) => !project.teamIds || project.teamIds.includes(teamId));
  const ready = provider === "linear" ? Boolean(teamId) : provider === "jira" ? Boolean(projectId) : Boolean(pageId);

  async function publish() {
    if (!plan) return;
    setBusy(true); setError("");
    try {
      const sent = await api<Result>("/api/delivery", {
        method: "POST",
        body: JSON.stringify({
          action: "publish", provider, ...entity, approvalConfirmed: true,
          destination: provider === "linear" ? { teamId, projectId: projectId || undefined } : provider === "jira" ? { projectKey: projectId } : { pageId },
          plan: { priority: plan.priority, parent: plan.parent, children, document: plan.document },
        }),
      });
      setResult(sent);
      onSent();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : `Could not send to ${name}`);
    } finally { setBusy(false); }
  }

  return <div className="workflow-modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
    <section ref={dialog} tabIndex={-1} className="workflow-modal hm-send-dialog" role="dialog" aria-modal="true" aria-label={`Send to ${name}`}>
      <header><div><h2>Send to {name}</h2><p>{provider === "notion" ? "Publishes the approved document as a Notion page." : "Review the tickets. Nothing is created until you confirm."}</p></div><button type="button" onClick={onClose} disabled={busy} aria-label={`Close send to ${name}`}>×</button></header>
      <div className="hm-send-body">
        {result ? <div className="hm-send-result">
          <b>{result.failed ? `Sent with ${result.failed} ${result.failed === 1 ? "problem" : "problems"}` : `Sent to ${name}`}</b>
          <ul>{result.results.map((item) => <li key={item.itemKey}>{safeExternalUrl(item.url) ? <a href={safeExternalUrl(item.url)!} target="_blank" rel="noreferrer">{item.key ? `${item.key} · ` : ""}{item.title} ↗</a> : <span className="hm-sent-failed">{item.title} — not created</span>}{!item.created && safeExternalUrl(item.url) ? <small> (already existed)</small> : null}</li>)}</ul>
          {result.failed > 0 && <p className="pm-muted">Send again to retry the ones that failed; existing tickets are not duplicated.</p>}
        </div>
          : error && !plan ? <div className="workflow-error" role="alert">{error} <button type="button" className="pm-link" onClick={prepare}>Try again</button></div>
            : !plan || !destinations ? <div className="hm-recommendation loading"><MorseLoader compact label={provider === "notion" ? "Preparing the document…" : "Breaking the approved work into tickets…"} /></div>
              : <>
                {provider === "linear" && <div className="hm-send-destination">
                  <label>Team<select value={teamId} onChange={(event) => { setTeamId(event.target.value); setProjectId(""); }}>{destinations.teams?.map((team) => <option key={team.id} value={team.id}>{team.name} ({team.key})</option>)}</select></label>
                  <label>Project <span className="optional">Optional</span><select value={projectId} onChange={(event) => setProjectId(event.target.value)}><option value="">No project</option>{linearProjects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
                </div>}
                {provider === "jira" && <div className="hm-send-destination">
                  <label>Project<select value={projectId} onChange={(event) => setProjectId(event.target.value)}>{destinations.projects?.map((project) => <option key={project.id} value={project.key}>{project.name} ({project.key})</option>)}</select></label>
                </div>}
                {provider === "notion" && <div className="hm-send-destination">
                  <label>Add under page{destinations.pages?.length ? <select value={pageId} onChange={(event) => setPageId(event.target.value)}>{destinations.pages.map((page) => <option key={page.id} value={page.id}>{page.title}</option>)}</select> : <span className="pm-muted">No pages are shared with Happy Morse. In Notion, open a page → ••• → Connections → add Happy Morse.</span>}</label>
                </div>}
                {provider === "notion" ? <div className="hm-send-ticket parent"><small>Page</small><b>{plan.document.title}</b><p className="pm-muted">{alreadySent.has("page") ? "Sending again replaces the previous page with the current approved version." : "Includes the document and a customer evidence summary."}</p></div>
                  : <>
                    <p className="pm-muted">Priority: <b>{priorityLabels[plan.priority]}</b> — {plan.priorityReason}{plan.planner === "document_structure" ? " Tickets were taken from the document’s sections because no AI model is set up for ticket planning." : ""}</p>
                    <div className="hm-send-ticket parent">
                      <small>{provider === "jira" ? "Epic" : "Parent issue"}{alreadySent.has("parent") ? " · already created" : ""}</small>
                      <input value={plan.parent.title} maxLength={250} disabled={alreadySent.has("parent")} onChange={(event) => setPlan({ ...plan, parent: { ...plan.parent, title: event.target.value } })} aria-label="Parent ticket title" />
                      <details><summary>Description</summary><pre>{plan.parent.description}</pre></details>
                    </div>
                    {plan.children.length > 0 && <div className="hm-send-children">
                      <small>{plan.children.length} child {plan.children.length === 1 ? "ticket" : "tickets"}</small>
                      {plan.children.map((child) => {
                        const exists = alreadySent.has(`child:${child.key}`);
                        return <div key={child.key} className={`hm-send-ticket ${included[child.key] ? "" : "excluded"}`}>
                          <label className="hm-check"><input type="checkbox" checked={Boolean(included[child.key])} disabled={exists} onChange={(event) => setIncluded({ ...included, [child.key]: event.target.checked })} /><span className="hm-kind">{child.kind}</span>{exists && <small>already created</small>}</label>
                          <input value={child.title} maxLength={250} disabled={exists} onChange={(event) => updateChild(child.key, event.target.value)} aria-label="Ticket title" />
                          {child.acceptanceCriteria.length > 0 && <small>{child.acceptanceCriteria.length} acceptance {child.acceptanceCriteria.length === 1 ? "criterion" : "criteria"}</small>}
                        </div>;
                      })}
                    </div>}
                    {plan.openQuestions.length > 0 && <div className="hm-send-questions"><small>Open questions (added to the parent ticket)</small><ul>{plan.openQuestions.map((question) => <li key={question}>{question}</li>)}</ul></div>}
                  </>}
                {error && <p className="workflow-error" role="alert">{error}</p>}
              </>}
      </div>
      <footer className="hm-send-footer">
        {result ? <button type="button" className="teal-action" onClick={onClose}>Done</button> : <>
          <button type="button" className="secondary-action" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="teal-action" disabled={busy || !plan || !ready || newCount === 0} onClick={publish}>
            {busy ? "Sending…" : provider === "notion" ? `Publish to Notion` : newCount === 0 ? "Everything is already in " + name : `Create ${newCount} ${newCount === 1 ? "ticket" : "tickets"} in ${name}`}
          </button>
        </>}
      </footer>
    </section>
  </div>;
}
