"use client";

import { useOrganizationList } from "@clerk/nextjs";
import { ProductBrandMark } from "@happymorse/design-system";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

const onboardingDestination = "/onboarding";

export default function OrganizationSessionTask() {
  const organizationList = useOrganizationList({ userMemberships: { pageSize: 20 } });
  const [name, setName] = useState("");
  const [busyOrganizationId, setBusyOrganizationId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const recovered = useRef(false);
  const setActive = organizationList.isLoaded ? organizationList.setActive : undefined;

  const activate = useCallback(async (organizationId: string) => {
    if (!setActive) return;
    setBusyOrganizationId(organizationId);
    setError("");
    let navigationStarted = false;
    const navigateOnce = (destination: string) => {
      if (navigationStarted) return;
      navigationStarted = true;
      window.location.assign(destination);
    };
    const navigationFallback = window.setTimeout(() => navigateOnce(onboardingDestination), 6000);
    try {
      await setActive({
        organization: organizationId,
        navigate: async ({ decorateUrl }) => {
          window.clearTimeout(navigationFallback);
          navigateOnce(decorateUrl(onboardingDestination));
        },
      });
      // Some Clerk clients resolve setActive without invoking navigate. Give
      // that callback one tick, then use a full document navigation so the
      // server receives the active-session token rather than stale route data.
      window.setTimeout(() => {
        window.clearTimeout(navigationFallback);
        navigateOnce(onboardingDestination);
      }, 0);
    } catch (reason) {
      window.clearTimeout(navigationFallback);
      setError(reason instanceof Error ? reason.message : "Your workspace could not be opened. Try again.");
      setBusyOrganizationId(null);
    }
  }, [setActive]);

  const memberships = organizationList.userMemberships.data ?? [];
  const membershipsLoading = organizationList.userMemberships.isLoading;

  useEffect(() => {
    // If Clerk created the organization but its hosted task stalled before the
    // redirect, recover that membership automatically on the next render.
    if (!organizationList.isLoaded || membershipsLoading || memberships.length !== 1 || recovered.current) return;
    recovered.current = true;
    void activate(memberships[0]!.organization.id);
  }, [activate, memberships, membershipsLoading, organizationList.isLoaded]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organizationList.isLoaded || busyOrganizationId) return;
    const workspaceName = name.trim();
    if (!workspaceName) return setError("Enter an organization name to continue.");
    setBusyOrganizationId("new");
    setError("");
    try {
      const organization = await organizationList.createOrganization({ name: workspaceName });
      await activate(organization.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your organization could not be created. Try again.");
      setBusyOrganizationId(null);
    }
  }

  const ready = organizationList.isLoaded && !membershipsLoading;
  const hasChoices = memberships.length > 1;

  return <main className="onboarding-page clerk-task-page">
    <section className="onboarding-card organization-task-card" aria-busy={!ready || Boolean(busyOrganizationId)}>
      <div className="organization-task-brand"><ProductBrandMark className="onboarding-mark" /><strong>Happy Morse</strong></div>
      {!ready || memberships.length === 1 ? <>
        <p className="step-label">SETTING UP YOUR WORKSPACE</p>
        <h1>{error ? "Your organization is ready" : busyOrganizationId ? "Opening your organization…" : "Checking your organization…"}</h1>
        <p>{error ? "We found it, but could not open it automatically. Try once more." : "This should only take a moment."}</p>
        {error && memberships[0] ? <button className="button" type="button" disabled={Boolean(busyOrganizationId)} onClick={() => void activate(memberships[0]!.organization.id)}>Open organization<span>→</span></button> : <span className="organization-task-progress" aria-hidden="true" />}
      </> : hasChoices ? <>
        <p className="step-label">CHOOSE YOUR WORKSPACE</p>
        <h1>Where are you working?</h1>
        <p>Select an organization to finish setting up Happy Morse.</p>
        <div className="organization-task-options">{memberships.map((membership) => <button className="button button-secondary" type="button" key={membership.id} disabled={Boolean(busyOrganizationId)} onClick={() => void activate(membership.organization.id)}>{busyOrganizationId === membership.organization.id ? "Opening…" : membership.organization.name}<span>→</span></button>)}</div>
      </> : <>
        <p className="step-label">YOUR WORKSPACE</p>
        <h1>Set up your organization</h1>
        <p>Give the workspace your team will share a name. We’ll ask a few short setup questions next.</p>
        <form onSubmit={create}>
          <label htmlFor="organization-name">Organization name</label>
          <input id="organization-name" name="organizationName" value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Acme Product" autoFocus maxLength={80} />
          <button className="button" type="submit" disabled={Boolean(busyOrganizationId)}>{busyOrganizationId ? "Creating organization…" : "Continue"}<span>→</span></button>
        </form>
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  </main>;
}
