"use client";

import { useEffect, useState } from "react";
import { send } from "./use-workspace";

// Shown only in the shared demo workspace: lets a judge empty it and start fresh with their own data.
// Nothing is reloaded and no AI runs; connected integrations stay connected.
export function ClearDemoWorkspace() {
  const [available, setAvailable] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    send("/api/demo/clear").then((result: { available?: boolean }) => setAvailable(Boolean(result.available))).catch(() => setAvailable(false));
  }, []);

  if (!available) return null;

  async function clear() {
    setBusy(true); setError("");
    try {
      await send("/api/demo/clear", { method: "POST", body: "{}" }, "The workspace could not be cleared. Try again.");
      window.location.reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The workspace could not be cleared.");
      setBusy(false);
    }
  }

  return <div className="sidebar-demo-clear" role="group" aria-label="Demo workspace">
    {!confirming
      ? <button type="button" className="secondary-action" onClick={() => setConfirming(true)}>Clear workspace</button>
      : <>
        <p>This deletes all feedback, customer problems, decisions and documents in the demo workspace so you can start fresh. It can't be undone.</p>
        <div className="sidebar-demo-clear-actions">
          <button type="button" className="secondary-action" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          <button type="button" className="secondary-action hm-decline-action" disabled={busy} onClick={clear}>{busy ? "Clearing…" : "Clear everything"}</button>
        </div>
      </>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </div>;
}
