"use client";

import { useEffect, useRef, useState } from "react";
import { PageHeader as SectionHeader, ProductIcon } from "@happymorse/design-system";
import type { ProductIconName } from "@happymorse/design-system";
import type { WorkspaceSectionName } from "@/lib/workspace-navigation";
import { useDialog } from "./use-dialog";
import styles from "@happymorse/design-system/modules/walkthrough.module.css";

export type WalkthroughId = "home" | "decision-inbox" | "customer-problems" | "customer-feedback" | "product-backlog" | "decision-history" | "integrations";
type GuidedSection = Exclude<WorkspaceSectionName, "Walkthrough">;

type WalkthroughStep = { title: string; copy: string; target: string[]; controls?: string };
type Guide = { id: WalkthroughId; section: GuidedSection; icon: ProductIconName; duration: string; summary: string; steps: WalkthroughStep[] };

const walkthroughGuides: Guide[] = [
  {
    id: "home", section: "Home", icon: "home", duration: "4 min",
    summary: "Read customer demand, planning coverage, decision health, and workspace readiness from one evidence-backed view.",
    steps: [
      { title: "Home is your workspace pulse", copy: "This page summarizes the evidence and product work already in Happy Morse. It never invents a metric; an empty panel explains which data must arrive first.", target: ['[data-walkthrough="home-header"]', '#main-content'] },
      { title: "Finish the evidence foundation", copy: "For an incomplete workspace, the setup checklist keeps product context ahead of feedback so matching is useful. It disappears after the required steps are complete and never takes over the Decision Inbox.", controls: "Setup checklist · Connect Linear or Jira · Import feedback", target: ['[data-walkthrough="home-setup"]', '#main-content'] },
      { title: "Scan the operational summary", copy: "These four totals link directly to the Decision Inbox, customer feedback, grouped problems, and product work behind them.", controls: "Needs your decision · Customer feedback · Customer problems · Product work", target: ['[data-walkthrough="home-summary"]', '#main-content'] },
      { title: "Follow demand through the product system", copy: "The analytics show how demand changes, what has the most impact, where it sits in the plan, how decisions move, whether shipped work still receives demand, and whether every signal was processed.", controls: "Trends · Impact · Plan coverage · Decision flow · Post-ship demand · Processing coverage", target: ['[data-walkthrough="home-analytics"]', '#main-content'] },
    ],
  },
  {
    id: "decision-inbox", section: "Decision Inbox", icon: "inbox", duration: "4 min",
    summary: "Review questions that need human judgement and act with the recommendation, evidence, and consequence in view.",
    steps: [
      { title: "This is your decision queue", copy: "The inbox contains only questions Happy Morse cannot safely answer for you. The heading tells you how many need attention; an empty state means you are caught up.", target: ['[data-walkthrough="decision-header"]', '#main-content'] },
      { title: "Find the right question", copy: "Search by problem, customer, or work item. Kind of question filters the queue into product decisions, evidence placement, and existing work needing attention.", controls: "Search decisions · Kind of question · Result count", target: ['[data-walkthrough="decision-filters"]', '[data-walkthrough="decision-content"]', '#main-content'] },
      { title: "Review one question at a time", copy: "A collapsed card shows only the question and factual summary. Review opens Happy Morse’s view, the strongest evidence, and the reasoning without changing any data.", controls: "Review · Close review · Happy Morse’s reasoning · More detail", target: ['[data-walkthrough="decision-card"]', '[data-walkthrough="decision-content"]', '#main-content'] },
      { title: "See where every action leads", copy: "The visual flow connects the source to the named destination. Each card gives you one main action and one clear alternative; Linear updates show the exact comment before anything is posted.", controls: "Source → action → destination · Main action · Alternative · Exact external preview", target: ['[data-walkthrough="decision-actions"]', '[data-walkthrough="decision-card"]', '[data-walkthrough="decision-content"]', '#main-content'] },
      { title: "Undo when the result is wrong", copy: "After a reversible action, the confirmation message offers Undo. Record links open the related problem, report, or backlog item for a more specific correction.", controls: "Undo · Record links · Browse problems", target: ['[data-walkthrough="decision-content"]', '#main-content'] },
    ],
  },
  {
    id: "customer-problems", section: "Customer Problems", icon: "opportunity", duration: "5 min",
    summary: "Explore grouped customer problems, understand impact, and record an evidence-backed product decision.",
    steps: [
      { title: "Problems are ranked by impact", copy: "Happy Morse groups related reports and ranks each problem using companies affected, ARR, severity, recency, and trend.", target: ['[data-walkthrough="problems-header"]', '#main-content'] },
      { title: "Move between active and completed work", copy: "Open contains problems awaiting a decision. Decided contains committed, not-now, and declined problems with their rationale preserved.", controls: "Open · Decided", target: ['[data-walkthrough="problems-tabs"]', '#main-content'] },
      { title: "Search and narrow the list", copy: "Search by problem, customer, or outcome. Trend isolates new, growing, steady, or cooling demand. Select a problem row to open its evidence workspace.", controls: "Search problems · Trend · Problem row", target: ['[data-walkthrough="problems-filters"]', '[data-walkthrough="problems-list"]', '#main-content'] },
      { title: "Understand the evidence", copy: "Inside a problem you can inspect the statement, impact score, customer reports, linked backlog work, documents, and delivery status. Why ranked explains the score.", controls: "Why ranked · See all reports · Manage report", target: ['[data-walkthrough="problems-list"]', '#main-content'] },
      { title: "Make and deliver the decision", copy: "Commit records the decision and drafts a brief. Not now records a reason and revisit trigger. Decline records why it is out of scope. Committed work can generate documents and be sent to connected tools.", controls: "Commit · Not now · Decline · Draft a document · Send to tools", target: ['[data-walkthrough="problems-list"]', '#main-content'] },
    ],
  },
  {
    id: "customer-feedback", section: "Customer Feedback", icon: "feedback", duration: "5 min",
    summary: "Import every customer report, inspect the original evidence and analysis, and correct where it is filed.",
    steps: [
      { title: "Every report stays traceable", copy: "This section preserves the customer’s original words beside Happy Morse’s analysis and the problem or backlog item where the report was filed.", target: ['[data-walkthrough="feedback-header"]', '#main-content'] },
      { title: "Add feedback in the format you have", copy: "Add feedback opens manual entry, CSV upload, conversation or call, and connected-source options. Conversations are split into separate problem statements before analysis.", controls: "+ Add feedback · Manual entry · CSV upload · Conversation or call · Connected sources", target: ['[data-walkthrough="feedback-add"]', '[data-walkthrough="feedback-header"]', '#main-content'] },
      { title: "Find and select reports", copy: "Search customer, company, source, or report text. Status and Source filters narrow the table. Select all applies only to currently visible reports.", controls: "Search feedback · Status · Source · Select all", target: ['[data-walkthrough="feedback-filters"]', '[data-walkthrough="feedback-list"]', '#main-content'] },
      { title: "Manage processing and deletion safely", copy: "Stop processing before deleting an in-progress report. Delete asks for confirmation and offers Undo. Open any row to inspect or retry its analysis.", controls: "Stop processing · Delete selected · Delete · Undo · Retry processing", target: ['[data-walkthrough="feedback-bulk-actions"]', '[data-walkthrough="feedback-list"]', '#main-content'] },
      { title: "Correct where evidence belongs", copy: "In report detail, change its filing destination, track it as a new problem, or remove an incorrect placement without deleting the report.", controls: "Move · Track as its own problem · It doesn’t belong there", target: ['[data-walkthrough="feedback-list"]', '#main-content'] },
    ],
  },
  {
    id: "product-backlog", section: "Product Backlog", icon: "context", duration: "4 min",
    summary: "Give Happy Morse the product context needed to match signals against shipped, planned, and active work.",
    steps: [
      { title: "This is the product context layer", copy: "Features, known bugs, backlog items, roadmap work, product areas, and strategy records prevent customer feedback from creating duplicate problems.", target: ['[data-walkthrough="backlog-header"]', '#main-content'] },
      { title: "Add or import existing work", copy: "Add work opens manual entry and CSV import. Linear and Jira can synchronize the same product context automatically.", controls: "+ Add work · Manual entry · CSV import · Save · Import", target: ['[data-walkthrough="backlog-add"]', '[data-walkthrough="backlog-header"]', '#main-content'] },
      { title: "Read the demand summary", copy: "The summary shows total work items, how many have customer demand, and how many reports are already filed against known work.", target: ['[data-walkthrough="backlog-summary"]', '#main-content'] },
      { title: "Find and inspect work", copy: "Search title, external ID, product area, or description. Type and Status filters narrow the catalog. Select a row for linked demand, planning context, and its source link.", controls: "Search work · Type · Status · Work item row · Open in source", target: ['[data-walkthrough="backlog-filters"]', '[data-walkthrough="backlog-list"]', '#main-content'] },
    ],
  },
  {
    id: "decision-history", section: "Decision History", icon: "memory", duration: "3 min",
    summary: "Understand what was decided, why it was decided, and when new evidence should reopen the question.",
    steps: [
      { title: "History preserves the reasoning", copy: "Every committed, not-now, declined, changed, or merged decision keeps its rationale, decision maker, evidence snapshot, and date.", target: ['[data-walkthrough="history-header"]', '#main-content'] },
      { title: "Reconsideration is automatic", copy: "When a Not now decision’s customer, date, or evidence condition is met, the review callout appears. Review sends the question back to Decision Inbox.", controls: "Review", target: ['[data-walkthrough="history-review"]', '[data-walkthrough="history-content"]', '#main-content'] },
      { title: "Find a past decision", copy: "Search by problem or rationale and filter by decision or review state. Select a problem title to open its current evidence and status.", controls: "Search decisions · Decision filter · Review state · Problem title · Clear filters", target: ['[data-walkthrough="history-filters"]', '[data-walkthrough="history-content"]', '#main-content'] },
    ],
  },
  {
    id: "integrations", section: "Integrations", icon: "integrations", duration: "4 min",
    summary: "Connect delivery tools for product context and signal tools for evidence, then monitor connection and sync health.",
    steps: [
      { title: "Choose the source or destination", copy: "Linear and Jira provide product-delivery context. Intercom, Slack, and Notion provide customer evidence; Notion can also receive approved documents.", target: ['[data-walkthrough="integrations-header"]', '#main-content'] },
      { title: "Open an integration", copy: "Select a row to see its purpose, connection health, workspace, last sync, imported counts, and controls.", controls: "Integration row", target: ['[data-walkthrough="integrations-directory"]', '#main-content'] },
      { title: "Connect and synchronize", copy: "Connect opens the provider’s secure authorization flow. Sync now fetches current records. Import and indexing status are shown separately.", controls: "Connect · Sync now", target: ['[data-walkthrough="integration-row"]', '[data-walkthrough="integrations-directory"]', '#main-content'] },
      { title: "Maintain the connection", copy: "Reconnect refreshes permissions or credentials. Disconnect stops future syncs after confirmation but keeps records already imported.", controls: "Reconnect · Disconnect · Cancel · Back", target: ['[data-walkthrough="integration-row"]', '[data-walkthrough="integrations-directory"]', '#main-content'] },
    ],
  },
];

const walkthroughDirectory = ["home", "decision-inbox", "customer-feedback", "customer-problems", "product-backlog", "decision-history", "integrations"]
  .map((id) => walkthroughGuides.find((guide) => guide.id === id)!) satisfies Guide[];

function SectionPicker({ onStartWalkthrough }: { onStartWalkthrough: (section: GuidedSection, guideId: WalkthroughId) => void }) {
  return <div className={`${styles.view} workspace-view`}>
    <SectionHeader title="Walkthrough" description="Choose a section. Happy Morse will open the real workspace and explain its controls in place." />
    <div className={styles.scrollRegion}>
      <section className={styles.intro} aria-labelledby="walkthrough-select-title"><p className="home-kicker">GUIDED WORKSPACE TOURS</p><h2 id="walkthrough-select-title">Which section do you want to walk through?</h2><p>Choose a tour to open that section and learn directly in your real workspace. You can replay every tour whenever you want.</p></section>
      <section className={styles.directory} aria-label="Available walkthroughs">{walkthroughDirectory.map((guide, index) => <button type="button" key={guide.id} onClick={() => onStartWalkthrough(guide.section, guide.id)}><span className={styles.number}>{String(index + 1).padStart(2, "0")}</span><ProductIcon name={guide.icon} /><span className={styles.cardCopy}><b>{guide.section}</b><small>{guide.summary}</small></span><em>{guide.duration}</em><i aria-hidden="true">→</i></button>)}</section>
    </div>
  </div>;
}

type TargetRect = { top: number; left: number; width: number; height: number };

function TourCard({ guide, step, onPrevious, onNext, onClose }: { guide: Guide; step: number; onPrevious: () => void; onNext: () => void; onClose: () => void }) {
  const dialog = useDialog<HTMLElement>(onClose);
  const current = guide.steps[step];
  return <section ref={dialog} tabIndex={-1} className={styles.tourCard} role="dialog" aria-modal="true" aria-labelledby="workspace-walkthrough-title" aria-describedby="workspace-walkthrough-copy"><header><span>{guide.section}</span><button type="button" onClick={onClose} aria-label="Exit walkthrough">×</button></header><div className={styles.progress}><span style={{ width: `${((step + 1) / guide.steps.length) * 100}%` }} /></div><div className={styles.tourBody}><small>Step {step + 1} of {guide.steps.length}</small><h2 id="workspace-walkthrough-title">{current.title}</h2><p id="workspace-walkthrough-copy">{current.copy}</p>{current.controls && <div><b>Controls here</b><span>{current.controls}</span></div>}</div><footer><button type="button" className="secondary-action" disabled={step === 0} onClick={onPrevious}>← Back</button><button type="button" className="teal-action" data-autofocus onClick={onNext}>{step === guide.steps.length - 1 ? "Finish" : "Next"} <span aria-hidden="true">→</span></button></footer></section>;
}

export function WorkspaceWalkthrough({ guideId, onClose }: { guideId?: string; onClose: () => void }) {
  const guide = walkthroughGuides.find((item) => item.id === guideId);
  const [step, setStep] = useState(0);
  const [targetRect, setTargetRect] = useState<TargetRect>();
  const previousTarget = useRef<Element | null>(null);
  useEffect(() => { setStep(0); }, [guide?.id]);
  useEffect(() => {
    if (!guide) return;
    let frame = 0;
    const update = () => {
      const target = guide.steps[step].target.map((selector) => document.querySelector(selector)).find(Boolean) ?? null;
      if (target !== previousTarget.current) { previousTarget.current = target; target?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" }); }
      if (!target) return setTargetRect(undefined);
      const bounds = target.getBoundingClientRect();
      setTargetRect({ top: Math.max(8, bounds.top - 8), left: Math.max(8, bounds.left - 8), width: Math.min(window.innerWidth - 16, bounds.width + 16), height: Math.min(window.innerHeight - 16, bounds.height + 16) });
    };
    const schedule = () => { window.cancelAnimationFrame(frame); frame = window.requestAnimationFrame(update); };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "aria-expanded"] });
    window.addEventListener("resize", schedule); window.addEventListener("scroll", schedule, true); schedule();
    return () => { observer.disconnect(); window.cancelAnimationFrame(frame); window.removeEventListener("resize", schedule); window.removeEventListener("scroll", schedule, true); };
  }, [guide, step]);
  if (!guide) return null;
  return <div className={styles.tourLayer}>{targetRect ? <div className={styles.spotlight} style={targetRect} aria-hidden="true" /> : <div className={styles.shade} aria-hidden="true" />}<TourCard guide={guide} step={step} onClose={onClose} onPrevious={() => setStep((value) => Math.max(0, value - 1))} onNext={() => step === guide.steps.length - 1 ? onClose() : setStep((value) => value + 1)} /></div>;
}

export default function WalkthroughScreen({ onStartWalkthrough }: { onStartWalkthrough: (section: GuidedSection, guideId: WalkthroughId) => void }) {
  return <SectionPicker onStartWalkthrough={onStartWalkthrough} />;
}
