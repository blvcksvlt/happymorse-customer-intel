"use client";

import { useEffect, useState } from "react";
import { useDialog } from "./use-dialog";

const steps = [
  {
    target: "setup-checklist",
    title: "Start with the setup checklist",
    copy: "These steps are ordered deliberately. Add product context first, then bring in customer evidence.",
  },
  {
    target: "integrations",
    title: "Connect product context first",
    copy: "Connect Linear or Jira so Happy Morse knows what is shipped, in progress, or planned. Intercom, Slack, and Notion are optional signal sources.",
  },
  {
    target: "product-backlog",
    title: "Or add existing work yourself",
    copy: "If you cannot connect Linear or Jira, add features, bugs, backlog, and roadmap items manually or import them from a CSV here.",
  },
  {
    target: "customer-feedback",
    title: "Import customer evidence last",
    copy: "Once product context is ready, add feedback here. Happy Morse can then match each signal to existing or planned work.",
  },
] as const;

type TargetRect = { top: number; left: number; width: number; height: number };

function CoachmarkDialog({ step, onNext, onClose }: { step: number; onNext: () => void; onClose: () => void }) {
  const dialog = useDialog<HTMLElement>(onClose);
  const current = steps[step];
  return <section ref={dialog} tabIndex={-1} className="hm-coachmark" role="dialog" aria-modal="true" aria-labelledby="hm-coachmark-title" aria-describedby="hm-coachmark-copy">
    <div className="hm-coachmark-progress"><span>Workspace tour</span><span>{step + 1} of {steps.length}</span></div>
    <h2 id="hm-coachmark-title">{current.title}</h2>
    <p id="hm-coachmark-copy">{current.copy}</p>
    <footer><button type="button" className="secondary-action" onClick={onClose}>Skip tour</button><button type="button" className="teal-action" data-autofocus onClick={onNext}>{step === steps.length - 1 ? "Finish" : "Next"} <span aria-hidden="true">→</span></button></footer>
  </section>;
}

export default function FirstRunCoachmarks({ organizationId }: { organizationId?: string }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [targetRect, setTargetRect] = useState<TargetRect>();
  const storageKey = organizationId ? `happy-morse-tour:${organizationId}` : "";

  useEffect(() => {
    if (!storageKey) return;
    const requested = new URLSearchParams(window.location.search).get("tour") === "1";
    if (requested && window.localStorage.getItem(storageKey) !== "complete") setOpen(true);
  }, [storageKey]);

  useEffect(() => {
    if (!open) return;
    const update = () => {
      const element = document.querySelector<HTMLElement>(`[data-coachmark="${steps[step].target}"]`);
      if (!element) return setTargetRect(undefined);
      const bounds = element.getBoundingClientRect();
      setTargetRect({ top: Math.max(8, bounds.top - 7), left: Math.max(8, bounds.left - 7), width: bounds.width + 14, height: bounds.height + 14 });
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", update);
    return () => { observer.disconnect(); window.removeEventListener("resize", update); };
  }, [open, step]);

  function finish() {
    if (storageKey) window.localStorage.setItem(storageKey, "complete");
    setOpen(false);
  }

  if (!open) return null;
  return <div className="hm-first-run-tour">
    {targetRect && <div className="hm-coachmark-spotlight" style={targetRect} aria-hidden="true" />}
    <CoachmarkDialog step={step} onClose={finish} onNext={() => step === steps.length - 1 ? finish() : setStep((value) => value + 1)} />
  </div>;
}
