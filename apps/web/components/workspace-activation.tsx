"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useOrganizationList } from "@clerk/nextjs";
import { ProductBrandMark } from "@happymorse/design-system";

// Returning users land here instead of the "Name your workspace" form: their session only needs the
// workspace they already have made active again. The redirect is a full navigation so the server sees
// the refreshed session and cannot bounce back to this screen.
export default function WorkspaceActivation({ organizationId, workspaceName, alreadyTried }: {
  organizationId: string;
  workspaceName: string;
  alreadyTried: boolean;
}) {
  const organizationList = useOrganizationList();
  // Clerk only provides setActive once the list has loaded, so it is read through that check.
  const { isLoaded } = organizationList;
  const setActive = organizationList.isLoaded ? organizationList.setActive : undefined;
  const [error, setError] = useState(alreadyTried ? "Your workspace didn’t open. Try again, or sign out and back in." : "");
  const [busy, setBusy] = useState(false);
  const attempted = useRef(false);

  const open = useCallback(async () => {
    if (!setActive) return;
    setBusy(true);
    setError("");
    try {
      await setActive({ organization: organizationId });
      window.location.replace("/home?workspace=opened");
    } catch {
      setError("Your workspace could not be opened. Try again.");
      setBusy(false);
    }
  }, [organizationId, setActive]);

  useEffect(() => {
    // One automatic attempt only; a second failure asks rather than reloading forever.
    if (!isLoaded || alreadyTried || attempted.current) return;
    attempted.current = true;
    void open();
  }, [alreadyTried, isLoaded, open]);

  return (
    <main className="onboarding-page">
      <div className="onboarding-card" role="status" aria-live="polite">
        <ProductBrandMark className="onboarding-mark" />
        <p className="step-label">WELCOME BACK</p>
        <h1>{error ? "Couldn’t open your workspace" : `Opening ${workspaceName}…`}</h1>
        <p>{error || "Taking you to your workspace."}</p>
        {error && <button className="button" type="button" disabled={busy || !isLoaded} onClick={open}>{busy ? "Opening…" : "Open workspace"} <span>→</span></button>}
      </div>
    </main>
  );
}
