"use client";

import { Badge, Button, MorseLoader, PageHeader, Panel, SelectField, TextField } from "@happymorse/design-system";
import Link from "next/link";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import CollectionToolbar from "./collection-toolbar";

type DirectoryUser = {
  clerkUserId: string;
  primaryEmail: string;
  firstName: string;
  lastName: string;
  name: string;
  status: "active" | "blocked" | "deleted";
  signedUpAt: string;
  lastAccessAt: string | null;
  inviteCode: string | null;
  accessGrantedAt: string | null;
  organizations: Array<{ clerkOrganizationId: string; name: string; slug: string | null; role: string }>;
};

function formatDate(value: string | null) {
  return value ? new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "Never";
}

function statusTone(status: DirectoryUser["status"]) {
  return status === "active" ? "progress" : status === "blocked" ? "coral" : "neutral";
}

function useDelayedLoading(active: boolean) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!active) { setVisible(false); return; }
    const timeout = window.setTimeout(() => setVisible(true), 250);
    return () => window.clearTimeout(timeout);
  }, [active]);
  return visible;
}

async function requestUsers(body?: unknown, userId?: string) {
  const response = await fetch(userId ? `/api/users?userId=${encodeURIComponent(userId)}` : "/api/users", body ? {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  } : undefined);
  const result = await response.json() as { users?: DirectoryUser[]; user?: DirectoryUser; error?: string; syncWarning?: string | null };
  if (!response.ok) throw new Error(result.error ?? "Could not load users");
  return result;
}

function UsersIndex() {
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const showLoader = useDelayedLoading(loading);

  useEffect(() => {
    requestUsers().then((result) => {
      setUsers(result.users ?? []);
      setWarning(result.syncWarning ?? "");
    }).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load users")).finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return users.filter((user) => (status === "all" || user.status === status) && (!needle || `${user.name} ${user.primaryEmail} ${user.inviteCode ?? ""} ${user.organizations.map((organization) => organization.name).join(" ")}`.toLowerCase().includes(needle)));
  }, [search, status, users]);

  async function sync() {
    setSyncing(true); setError(""); setWarning("");
    try {
      const result = await requestUsers({ action: "sync-users" });
      setUsers(result.users ?? []);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not sync users"); }
    finally { setSyncing(false); }
  }

  return <>
    <PageHeader title="Users" description="Application identities, workspace membership, and access status.">
      <Button variant="primary" type="button" onClick={sync} disabled={syncing}>{syncing ? "Syncing…" : "Sync identities"}</Button>
    </PageHeader>
    <CollectionToolbar search={search} onSearch={setSearch} placeholder="Name, email, organization, or invite code" filterLabel="Status" filter={status} onFilter={setStatus} options={[{ value: "all", label: "All statuses" }, { value: "active", label: "Active" }, { value: "blocked", label: "Blocked" }, { value: "deleted", label: "Deleted" }]} visible={filtered.length} total={users.length} ariaLabel="Filter users" />
    {error && <div className="die-page-error" role="alert"><b>Users could not be loaded</b><p>{error}</p></div>}
    {warning && <p className="die-inline-warning" role="status">The saved directory is shown, but Clerk sync needs attention: {warning}</p>}
    {showLoader && <MorseLoader label="Loading users" />}
    {!loading && !error && <div className="die-data-table-region die-scroll-region" role="region" aria-label="Users" tabIndex={0}><table className="die-data-table die-user-table">
      <thead><tr><th>Name</th><th>Email</th><th>Organization</th><th>Invite code</th><th>Last access</th><th>Signed up</th><th>Status</th></tr></thead>
      <tbody>{filtered.map((user) => <tr key={user.clerkUserId}>
        <td data-label="Name"><Link href={`/users/${encodeURIComponent(user.clerkUserId)}`}>{user.name}</Link></td>
        <td data-label="Email">{user.primaryEmail}</td>
        <td data-label="Organization">{user.organizations.map((organization) => organization.name).join(", ") || "No organization"}</td>
        <td data-label="Invite code">{user.inviteCode ?? (user.accessGrantedAt ? "Existing access" : "—")}</td>
        <td data-label="Last access"><time dateTime={user.lastAccessAt ?? undefined}>{formatDate(user.lastAccessAt)}</time></td>
        <td data-label="Signed up"><time dateTime={user.signedUpAt}>{formatDate(user.signedUpAt)}</time></td>
        <td data-label="Status"><Badge tone={statusTone(user.status)}>{user.status}</Badge></td>
      </tr>)}</tbody>
    </table>{filtered.length === 0 && <p className="die-empty">No users match these filters.</p>}</div>}
  </>;
}

function UserDetail({ userId }: { userId: string }) {
  const [user, setUser] = useState<DirectoryUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"active" | "blocked">("active");
  const [organizationName, setOrganizationName] = useState("");
  const showLoader = useDelayedLoading(loading);

  function setForm(next: DirectoryUser) {
    setUser(next); setFirstName(next.firstName); setLastName(next.lastName); setEmail(next.primaryEmail);
    setStatus(next.status === "blocked" ? "blocked" : "active"); setOrganizationName(next.organizations[0]?.name ?? "");
  }

  useEffect(() => {
    requestUsers(undefined, userId).then((result) => { if (result.user) setForm(result.user); })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load user"))
      .finally(() => setLoading(false));
  }, [userId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    setSaving(true); setError(""); setSuccess("");
    try {
      const result = await requestUsers({
        action: "update-user", userId: user.clerkUserId, firstName, lastName, email, status,
        organizationId: user.organizations[0]?.clerkOrganizationId ?? null,
        organizationName: user.organizations[0] ? organizationName : null,
      });
      if (result.user) setForm(result.user);
      setSuccess("User and access details updated.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update user"); }
    finally { setSaving(false); }
  }

  async function deleteUser() {
    if (!user || deleteConfirmation.trim().toLowerCase() !== user.primaryEmail.toLowerCase()) return;
    setDeleting(true); setError(""); setSuccess("");
    try {
      const result = await requestUsers({ action: "delete-user", userId: user.clerkUserId, confirmation: "DELETE" });
      if (result.user) setForm(result.user);
      setConfirmingDelete(false); setDeleteConfirmation("");
      setSuccess("User deleted. Sign-in access and organization memberships were removed; the database audit record was retained.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not delete user"); }
    finally { setDeleting(false); }
  }

  if (loading) return <>{showLoader && <MorseLoader label="Loading user" />}</>;
  if (!user) return <div className="die-page-error" role="alert"><b>User could not be loaded</b><p>{error || "User not found"}</p><Link className="die-back-button" href="/users">Back to users</Link></div>;
  const readOnly = user.status === "deleted";

  return <div className="die-user-detail">
    <Link className="die-back-button" href="/users">← All users</Link>
    <PageHeader title={user.name} description={`${user.primaryEmail} · Signed up ${formatDate(user.signedUpAt)}`}><Badge tone={statusTone(user.status)}>{user.status}</Badge></PageHeader>
    <div className="die-user-metrics">
      <Panel><span>Plan</span><strong>Free</strong><small>All product features included</small></Panel>
      <Panel><span>Cost</span><strong>$0</strong><small>No subscription or payment required</small></Panel>
      <Panel><span>Access</span><strong>{user.status}</strong><small>Managed through Clerk</small></Panel>
      <Panel><span>Invite code</span><strong>{user.inviteCode ?? (user.accessGrantedAt ? "Existing access" : "Pending")}</strong><small>{user.accessGrantedAt ? `Granted ${formatDate(user.accessGrantedAt)}` : "Invite access not granted"}</small></Panel>
      <Panel><span>Last access</span><strong>{user.lastAccessAt ? formatDate(user.lastAccessAt) : "Never"}</strong><small>Latest Clerk activity</small></Panel>
    </div>
    <Panel className="die-user-editor">
      <div className="die-panel-head"><div><p className="die-eyebrow">Identity and access</p><h2>Edit user</h2><p>Updates are written to Clerk and the Happy Morse database.</p></div></div>
      {readOnly && <p className="die-inline-warning">This user was deleted in Clerk. The record is retained for audit and cannot be edited.</p>}
      <form onSubmit={save}>
        <div className="die-user-form-grid">
          <TextField label="First name" value={firstName} onChange={(event) => setFirstName(event.target.value)} disabled={readOnly} />
          <TextField label="Last name" value={lastName} onChange={(event) => setLastName(event.target.value)} disabled={readOnly} />
          <TextField label="Email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} disabled={readOnly} required />
          <SelectField label="Status" value={status} onChange={(event) => setStatus(event.target.value as "active" | "blocked")} disabled={readOnly}><option value="active">Active</option><option value="blocked">Blocked</option></SelectField>
          {user.organizations[0] && <TextField label="Primary organization" value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} disabled={readOnly} />}
        </div>
        {user.organizations.length > 1 && <div className="die-user-orgs"><span>Other organizations</span>{user.organizations.slice(1).map((organization) => <Badge key={organization.clerkOrganizationId}>{organization.name} · {organization.role}</Badge>)}</div>}
        {error && <p className="die-form-error" role="alert">{error}</p>}
        {success && <p className="die-inline-success" role="status">{success}</p>}
        <div className="die-user-form-actions"><Button variant="primary" type="submit" disabled={readOnly || saving}>{saving ? "Saving…" : "Save changes"}</Button></div>
      </form>
    </Panel>
    {!readOnly && <Panel className="die-user-danger">
      <div className="die-panel-head"><div><p className="die-eyebrow">Danger zone</p><h2>Delete user</h2><p>Permanently remove this identity, active sessions, and organization access. A read-only database tombstone is retained for audit integrity.</p></div></div>
      {!confirmingDelete ? <Button variant="danger" type="button" onClick={() => { setConfirmingDelete(true); setError(""); setSuccess(""); }}>Delete user</Button> : <div className="die-user-delete-confirm">
        <p>Type <strong>{user.primaryEmail}</strong> to confirm this irreversible action.</p>
        <TextField label="Confirm email address" type="email" value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} autoComplete="off" />
        <div className="die-user-delete-actions">
          <Button type="button" onClick={() => { setConfirmingDelete(false); setDeleteConfirmation(""); }}>Cancel</Button>
          <Button variant="danger" type="button" onClick={deleteUser} disabled={deleting || deleteConfirmation.trim().toLowerCase() !== user.primaryEmail.toLowerCase()}>{deleting ? "Deleting…" : "Delete permanently"}</Button>
        </div>
      </div>}
    </Panel>}
  </div>;
}

export default function UsersScreen({ userId }: { userId?: string }) {
  return userId ? <UserDetail userId={userId} /> : <UsersIndex />;
}
