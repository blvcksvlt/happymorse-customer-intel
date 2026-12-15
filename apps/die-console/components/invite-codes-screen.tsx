"use client";

import { Badge, Button, MorseLoader, PageHeader } from "@happymorse/design-system";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import CollectionToolbar from "./collection-toolbar";

type InviteCode = { id: string; code: string; status: "unused" | "used"; maxUses: number; useCount: number; remainingUses: number; usedByUserId: string | null; usedByEmail: string | null; usedByEmails: string[]; usedAt: string | null; createdAt: string };
type InviteRequest = { id: string; clerkUserId: string | null; email: string; name: string | null; companyName: string | null; companyWebsite: string | null; teamSize: string | null; status: "pending" | "approved" | "declined"; submittedAt: string };

function date(value: string | null) {
  return value ? new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
}

function safeWebsite(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch { return null; }
}

export default function InviteCodesScreen() {
  const [codes, setCodes] = useState<InviteCode[]>([]);
  const [requests, setRequests] = useState<InviteRequest[]>([]);
  const [appOrigin, setAppOrigin] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");
  const [newCodeMaxUses, setNewCodeMaxUses] = useState("1");
  const [limitDrafts, setLimitDrafts] = useState<Record<string, string>>({});
  const [codeSearch, setCodeSearch] = useState("");
  const [codeStatus, setCodeStatus] = useState("all");
  const [requestSearch, setRequestSearch] = useState("");
  const [requestStatus, setRequestStatus] = useState("all");

  const filteredCodes = useMemo(() => {
    const needle = codeSearch.trim().toLowerCase();
    return codes.filter((code) => (codeStatus === "all" || code.status === codeStatus) && (!needle || `${code.code} ${code.usedByEmails.join(" ")}`.toLowerCase().includes(needle)));
  }, [codeSearch, codeStatus, codes]);

  const filteredRequests = useMemo(() => {
    const needle = requestSearch.trim().toLowerCase();
    return requests.filter((request) => (requestStatus === "all" || request.status === requestStatus) && (!needle || `${request.name ?? ""} ${request.email} ${request.companyName ?? ""} ${request.companyWebsite ?? ""} ${request.teamSize ?? ""}`.toLowerCase().includes(needle)));
  }, [requestSearch, requestStatus, requests]);

  async function load(body?: unknown) {
    const response = await fetch("/api/invite-codes", body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
    const result = await response.json() as { codes?: InviteCode[]; requests?: InviteRequest[]; appOrigin?: string; error?: string };
    if (!response.ok) throw new Error(result.error ?? "Invite data could not be loaded");
    const nextCodes = result.codes ?? [];
    setCodes(nextCodes);
    setLimitDrafts(Object.fromEntries(nextCodes.map((code) => [code.id, String(code.maxUses)])));
    setRequests(result.requests ?? []); setAppOrigin(result.appOrigin ?? "");
  }

  useEffect(() => { load().catch((reason) => setError(reason instanceof Error ? reason.message : "Invite data could not be loaded")).finally(() => setLoading(false)); }, []);

  async function act(key: string, body: unknown) {
    setBusy(key); setError("");
    try { await load(body); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Invite action failed"); }
    finally { setBusy(""); }
  }

  async function copyLink(code: string) {
    const link = `${appOrigin || window.location.origin}/#invite-code=${encodeURIComponent(code)}`;
    try { await navigator.clipboard.writeText(link); setCopied(code); window.setTimeout(() => setCopied(""), 1800); }
    catch { setError("The link could not be copied. Copy it from the browser address bar instead."); }
  }

  function createCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const maxUses = Number(newCodeMaxUses);
    if (!Number.isSafeInteger(maxUses) || maxUses < 1) return setError("Usage limit must be a whole number greater than zero.");
    void act("create", { action: "create-code", maxUses });
  }

  function updateLimit(code: InviteCode) {
    const maxUses = Number(limitDrafts[code.id]);
    if (!Number.isSafeInteger(maxUses) || maxUses < 1) return setError("Usage limit must be a whole number greater than zero.");
    void act(`limit:${code.id}`, { action: "set-max-uses", id: code.id, maxUses });
  }

  return <>
    <PageHeader title="Invite codes" description="Create access codes, control how many times each one can be redeemed, and review invite requests.">
      <form className="die-invite-create" onSubmit={createCode}>
        <div className="die-invite-create-limit">
          <label htmlFor="new-code-max-uses">Uses per code</label>
          <input id="new-code-max-uses" type="number" min="1" max="100000" step="1" inputMode="numeric" value={newCodeMaxUses} onChange={(event) => setNewCodeMaxUses(event.target.value)} disabled={Boolean(busy)} required />
        </div>
        <Button variant="primary" type="submit" disabled={Boolean(busy)}>{busy === "create" ? "Creating…" : "Create invite code"}</Button>
      </form>
    </PageHeader>
    {error && <div className="die-page-error" role="alert"><b>Invite action failed</b><p>{error}</p></div>}
    {loading ? <MorseLoader label="Loading invite codes" /> : <>
      <section className="die-invite-section" aria-labelledby="invite-code-heading">
        <div className="die-collection-heading"><div><p className="die-eyebrow">Access inventory</p><h2 id="invite-code-heading">Codes</h2></div><Badge tone={codes.some((code) => code.status === "unused") ? "progress" : "neutral"}>{codes.filter((code) => code.status === "unused").length} unused</Badge></div>
        <CollectionToolbar search={codeSearch} onSearch={setCodeSearch} placeholder="Code or email address" filterLabel="Status" filter={codeStatus} onFilter={setCodeStatus} options={[{ value: "all", label: "All statuses" }, { value: "unused", label: "Unused" }, { value: "used", label: "Used" }]} visible={filteredCodes.length} total={codes.length} ariaLabel="Filter invite codes" />
        <div className="die-data-table-region die-scroll-region die-invite-table-region" role="region" aria-label="Invite codes" tabIndex={0}><table className="die-data-table die-invite-table"><thead><tr><th>Code</th><th>Status</th><th>Usage</th><th>Last used by</th><th>Last used</th><th>Created</th><th>Actions</th></tr></thead><tbody>{filteredCodes.map((code) => <tr key={code.id}>
          <td data-label="Code"><code>{code.code}</code></td>
          <td data-label="Status"><Badge tone={code.status === "unused" ? "progress" : "neutral"}>{code.status}</Badge></td>
          <td data-label="Usage"><div className="die-invite-usage"><strong>{code.useCount} / {code.maxUses}</strong><small>{code.remainingUses} remaining</small><div><label className="hm-visually-hidden" htmlFor={`limit-${code.id}`}>Usage limit for {code.code}</label><input id={`limit-${code.id}`} type="number" min={Math.max(1, code.useCount)} max="100000" step="1" inputMode="numeric" value={limitDrafts[code.id] ?? String(code.maxUses)} onChange={(event) => setLimitDrafts((current) => ({ ...current, [code.id]: event.target.value }))} disabled={Boolean(busy)} /><Button type="button" disabled={Boolean(busy) || Number(limitDrafts[code.id]) === code.maxUses} onClick={() => updateLimit(code)}>{busy === `limit:${code.id}` ? "Saving…" : "Save limit"}</Button></div></div></td>
          <td data-label="Last used by" title={code.usedByEmails.join(", ")}>{code.usedByEmail ?? "—"}{code.usedByEmails.length > 1 && <small className="die-invite-more">+{code.usedByEmails.length - 1} more</small>}</td><td data-label="Last used">{date(code.usedAt)}</td><td data-label="Created">{date(code.createdAt)}</td>
          <td data-label="Actions"><div className="die-invite-actions"><Button type="button" disabled={Boolean(busy)} onClick={() => copyLink(code.code)}>{copied === code.code ? "Copied" : "Copy link"}</Button><Button type="button" title={code.status === "used" && code.remainingUses === 0 ? "Increase the usage limit to make this code available again." : undefined} disabled={Boolean(busy) || (code.status === "used" && code.remainingUses === 0)} onClick={() => act(code.id, { action: "set-status", id: code.id, status: code.status === "unused" ? "used" : "unused" })}>{busy === code.id ? "Updating…" : code.status === "unused" ? "Mark used" : code.remainingUses === 0 ? "Limit reached" : "Mark unused"}</Button></div></td>
        </tr>)}</tbody></table>{codes.length === 0 ? <p className="die-empty">No invite codes yet. Create the first one to share access.</p> : filteredCodes.length === 0 && <p className="die-filter-empty">No invite codes match these filters.</p>}</div>
      </section>
      <section className="die-invite-section" aria-labelledby="invite-request-heading">
        <div className="die-collection-heading"><div><p className="die-eyebrow">Waiting list</p><h2 id="invite-request-heading">Invite requests</h2></div><Badge tone={requests.length ? "blue" : "neutral"}>{requests.length} requests</Badge></div>
        <CollectionToolbar search={requestSearch} onSearch={setRequestSearch} placeholder="Name, email, company, or website" filterLabel="Status" filter={requestStatus} onFilter={setRequestStatus} options={[{ value: "all", label: "All statuses" }, { value: "pending", label: "Pending" }, { value: "approved", label: "Approved" }, { value: "declined", label: "Declined" }]} visible={filteredRequests.length} total={requests.length} ariaLabel="Filter invite requests" />
        <div className="die-data-table-region die-scroll-region die-invite-table-region" role="region" aria-label="Invite requests" tabIndex={0}><table className="die-data-table die-request-table"><thead><tr><th>Name</th><th>Email</th><th>Company</th><th>Website</th><th>Team size</th><th>Submitted</th><th>Status</th></tr></thead><tbody>{filteredRequests.map((request) => { const website = safeWebsite(request.companyWebsite); return <tr key={request.id}><td data-label="Name">{request.name ?? (request.clerkUserId ? "—" : "Landing page")}</td><td data-label="Email">{request.email}</td><td data-label="Company">{request.companyName ?? "—"}</td><td data-label="Website">{website ? <a href={website} target="_blank" rel="noreferrer">Visit site ↗</a> : request.companyWebsite ? "Invalid URL" : "—"}</td><td data-label="Team size">{request.teamSize ?? "—"}</td><td data-label="Submitted">{date(request.submittedAt)}</td><td data-label="Status"><Badge tone={request.status === "pending" ? "blue" : "neutral"}>{request.status}</Badge></td></tr>; })}</tbody></table>{requests.length === 0 ? <p className="die-empty">No invite requests have been submitted.</p> : filteredRequests.length === 0 && <p className="die-filter-empty">No invite requests match these filters.</p>}</div>
      </section>
    </>}
  </>;
}
