"use client";

import { useEffect, useState } from "react";
import type { WorkspaceSnapshot } from "@happymorse/product-intelligence/contracts";
import type { Navigate } from "./pm-workflow";

type SetupSource = "intercom" | "slack" | "notion";

export default function WorkspaceSetupChecklist({ snapshot, onNavigate }: { snapshot: WorkspaceSnapshot; onNavigate: Navigate }) {
  const productContextReady = snapshot.productContext.length > 0;
  const feedbackReady = snapshot.feedback.length > 0;
  const [connectedSources, setConnectedSources] = useState<SetupSource[]>([]);
  const [checkingSources, setCheckingSources] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.allSettled(([
      "intercom",
      "slack",
      "notion",
    ] as SetupSource[]).map(async (source) => {
      const response = await fetch(`/api/integrations/${source}`, { cache: "no-store" });
      if (!response.ok) return null;
      const payload = await response.json() as { connected?: boolean };
      return payload.connected ? source : null;
    })).then((results) => {
      if (!active) return;
      setConnectedSources(results.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []));
      setCheckingSources(false);
    });
    return () => { active = false; };
  }, []);

  return <section className="hm-setup-checklist" data-coachmark="setup-checklist" aria-labelledby="setup-checklist-title">
    <header><div><p className="home-kicker">GET READY FOR YOUR FIRST DECISION</p><h2 id="setup-checklist-title">Complete your workspace setup</h2><p>Happy Morse needs your existing product work before it can place customer feedback correctly.</p></div><span>{Number(productContextReady) + Number(feedbackReady)} of 2 required</span></header>
    <ol>
      <li className={productContextReady ? "complete" : "current"}>
        <span className="hm-checklist-marker" aria-hidden="true">{productContextReady ? "✓" : "1"}</span>
        <div><div className="hm-checklist-title"><b>Add your product context</b><em>Required</em></div><p>Connect Linear or Jira and sync your work. If you cannot connect a board, add features, bugs, backlog, and roadmap items manually or from a CSV.</p>{!productContextReady && <div className="hm-checklist-actions"><button type="button" className="teal-action" onClick={() => onNavigate("Integrations", "linear")}>Connect Linear</button><button type="button" className="secondary-action" onClick={() => onNavigate("Integrations", "jira")}>Connect Jira</button><button type="button" className="secondary-action" onClick={() => onNavigate("Product Backlog", undefined, "product-context")}>Add or import work</button></div>}</div>
      </li>
      <li className={connectedSources.length > 0 ? "complete" : "optional"}>
        <span className="hm-checklist-marker" aria-hidden="true">{connectedSources.length > 0 ? "✓" : "2"}</span>
        <div><div className="hm-checklist-title"><b>Connect customer-signal sources</b><em>Optional</em></div><p>Connect Intercom, Slack, or Notion so new customer evidence can flow into Happy Morse.</p>{connectedSources.length > 0 ? <small>{connectedSources.map((source) => source[0].toUpperCase() + source.slice(1)).join(", ")} connected</small> : <div className="hm-checklist-actions"><button type="button" className="secondary-action" disabled={checkingSources} onClick={() => onNavigate("Integrations")}>{checkingSources ? "Checking connections…" : "Connect sources"}</button></div>}</div>
      </li>
      <li className={feedbackReady ? "complete" : productContextReady ? "current" : "locked"}>
        <span className="hm-checklist-marker" aria-hidden="true">{feedbackReady ? "✓" : "3"}</span>
        <div><div className="hm-checklist-title"><b>Import your first feedback</b><em>Required</em></div><p>Add feedback manually, import a CSV or conversation, or use a feedback source you connected above.</p>{!feedbackReady && <div className="hm-checklist-actions"><button type="button" className="teal-action" disabled={!productContextReady} onClick={() => onNavigate("Customer Feedback", undefined, "feedback")}>{productContextReady ? "Import your first feedback" : "Add product context first"}</button></div>}</div>
      </li>
    </ol>
  </section>;
}
