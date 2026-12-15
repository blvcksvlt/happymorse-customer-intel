"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ProductBrandMark, ProductIcon as AppIcon } from "@happymorse/design-system";
import type { WorkspaceSnapshot } from "@happymorse/product-intelligence/contracts";
import { workspaceNavigation, type WorkspaceSectionName } from "@/lib/workspace-navigation";
import { ArtifactEditor } from "../artifact-editor";
import DecisionsScreen from "../decisions";
import HomeDashboard from "../home-dashboard";
import { DemoRequestContext, DemoWorkspaceContext } from "../use-workspace";
import WorkspaceSection from "../workspace-sections";
import { actionDelay, applyAction, beforeNewestReport, reportArrives, reportFiled } from "./demo-actions";
import { demoIds, demoWorkspace } from "./demo-workspace";
import type { DemoScreen } from "./screens";

/*
 * One screen of the product tour on the landing page: the real workspace (same shell, screens and
 * styles) running on a made-up company, Northwind, inside an iframe the landing page scales down.
 * While it is on screen, real work happens in it: Dana commits a decision, Happy Morse files
 * a new report, a PRD is revised and approved, evidence is shared to Linear. Nothing scrolls.
 */

const sectionFor: Record<DemoScreen, WorkspaceSectionName> = {
  home: "Home",
  feedback: "Customer Feedback",
  problems: "Customer Problems",
  inbox: "Decision Inbox",
  document: "Customer Problems",
  backlog: "Product Backlog",
};

/** Where each screen's story starts. */
function startingWorkspace(screen: DemoScreen): WorkspaceSnapshot {
  if (screen === "feedback" || screen === "problems") return beforeNewestReport(demoWorkspace);
  return demoWorkspace;
}

const workspaceName = "Northwind";
const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Plays while the landing page says the screen is visible; the parent posts "play" and "pause". */
function usePlaying() {
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data === "hm-demo:play") setPlaying(true);
      if (event.data === "hm-demo:pause") setPlaying(false);
    };
    window.addEventListener("message", onMessage);
    // Opened on its own (not in the landing page), it simply plays.
    if (window.parent === window) setPlaying(true);
    // Visitors can't scroll the screen: it is a picture of the product at work, not a page.
    const block = (event: Event) => event.preventDefault();
    window.addEventListener("wheel", block, { passive: false });
    window.addEventListener("touchmove", block, { passive: false });
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("wheel", block);
      window.removeEventListener("touchmove", block);
    };
  }, []);
  return playing;
}

/* ---------------- Acting on the screen ---------------- */

function find(selector: string, text?: string) {
  const candidates = [...document.querySelectorAll<HTMLElement>(selector)].filter((item) => item.offsetParent !== null);
  return text ? candidates.find((item) => item.textContent?.replace(/\s+/g, " ").trim().includes(text)) : candidates[0];
}

/** Clicks the screen's own button, after a beat so each step can be followed. */
async function clickOn(selector: string, text?: string) {
  await wait(650);
  const target = find(selector, text);
  if (!target) return;
  target.click();
  target.blur();
}

/** Types into a React-controlled field one character at a time. */
async function typeInto(selector: string, text: string, alive: () => boolean) {
  await wait(500);
  const field = find(selector) as HTMLInputElement | HTMLTextAreaElement | undefined;
  if (!field) return;
  field.focus({ preventScroll: true });
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set;
  for (let index = 1; index <= text.length; index++) {
    if (!alive()) return;
    setter?.call(field, text.slice(0, index));
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(45);
  }
  field.blur();
}

/* ---------------- The screens ---------------- */

type Navigate = (section: WorkspaceSectionName, id?: string) => void;
type Tools = { navigate: Navigate; update: (change: (snapshot: WorkspaceSnapshot) => WorkspaceSnapshot) => void; alive: () => boolean };

const sidebar = (label: string) => clickOn(".sidebar-nav button", label);

/** One pass of each screen's story. The loop resets the workspace and plays it again. */
async function play(screen: DemoScreen, { update, alive }: Tools) {
  const step = async (ms: number) => { await wait(ms); return alive(); };
  switch (screen) {
    // The hero follows one decision through the workspace.
    case "home":
      if (!await step(1_600)) return;
      await sidebar("Decision Inbox");
      if (!await step(900)) return;
      await clickOn(".hm-card-list button", "Review");
      if (!await step(1_900)) return;
      await clickOn('button[aria-label^="Commit:"]');
      if (!await step(2_400)) return;
      await sidebar("Decision History");
      if (!await step(2_600)) return;
      await sidebar("Home");
      await step(2_400);
      return;
    case "feedback":
      if (!await step(1_400)) return;
      update(reportArrives);
      if (!await step(2_600)) return;
      update(reportFiled);
      if (!await step(1_600)) return;
      await clickOn(".app-main a, .app-main button", "CSV imports do not finish");
      if (!await step(3_200)) return;
      await sidebar("Customer Feedback");
      await step(1_800);
      return;
    case "problems":
      if (!await step(1_800)) return;
      update(reportArrives);
      update(reportFiled);
      if (!await step(1_800)) return;
      await clickOn(".app-main button, .app-main a", "CSV imports do not finish");
      if (!await step(3_600)) return;
      await clickOn(".app-main button", "Customer Problems");
      await step(1_600);
      return;
    case "inbox":
      if (!await step(1_200)) return;
      await clickOn(".hm-card-list button", "Review");
      if (!await step(2_000)) return;
      await clickOn('button[aria-label^="Commit:"]');
      await step(3_600);
      return;
    case "document":
      if (!await step(1_200)) return;
      await typeInto(".ai-revision input", "Add success metrics", alive);
      if (!await step(300)) return;
      await clickOn(".ai-revision button");
      if (!await step(3_000)) return;
      await clickOn(".approval-action");
      if (!await step(1_800)) return;
      await step(2_400);
      return;
    case "backlog":
      if (!await step(1_200)) return;
      await clickOn(".context-record-trigger", "NW-142");
      if (!await step(1_400)) return;
      await clickOn(".pm-work-row button", "Share evidence to Linear");
      if (!await step(1_200)) return;
      await clickOn(".pm-confirm button", "Share to Linear");
      if (!await step(3_000)) return;
      await clickOn(".app-main button", "Product Backlog");
      await step(1_600);
      return;
  }
}

export default function DemoApp({ screen }: { screen: DemoScreen }) {
  const playing = usePlaying();
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>(() => startingWorkspace(screen));
  const [active, setActive] = useState<WorkspaceSectionName>(sectionFor[screen]);
  const [focusId, setFocusId] = useState<string | undefined>(screen === "document" ? demoIds.csvProblem : undefined);
  const [run, setRun] = useState(0);
  const live = useRef(0);

  const navigate = useCallback<Navigate>((section, id) => { setActive(section); setFocusId(id); }, []);

  // The screens' own buttons call this as they would call the API, and the workspace changes.
  const request = useCallback(async (body: unknown) => {
    await wait(actionDelay(body));
    setSnapshot((current) => applyAction(current, body));
    return {};
  }, []);

  useEffect(() => {
    if (!playing) return;
    const current = ++live.current;
    const alive = () => current === live.current;
    (async () => {
      while (alive()) {
        // Every pass starts fresh: the starting workspace and the starting screen.
        setSnapshot(startingWorkspace(screen));
        navigate(sectionFor[screen], screen === "document" ? demoIds.csvProblem : undefined);
        setRun((value) => value + 1);
        await wait(500);
        if (!alive()) return;
        await play(screen, { navigate, update: setSnapshot, alive });
      }
    })();
    return () => { live.current++; };
  }, [playing, screen, navigate]);

  const artifact = screen === "document" ? snapshot.artifacts[0] : undefined;
  const noop = async () => undefined;

  return <DemoRequestContext.Provider value={request}>
    <DemoWorkspaceContext.Provider value={snapshot}>
      <div className="app-shell" data-color-theme="studio-green" key={run}>
        <aside className="app-sidebar">
          <div className="sidebar-brand"><ProductBrandMark /><span className="sidebar-brand-name">Happy Morse</span></div>
          <nav className="sidebar-nav" aria-label="Sections">{workspaceNavigation.map((item) => <button type="button" key={item.label} aria-current={active === item.label ? "page" : undefined} className={`${active === item.label ? "active" : ""} ${item.label === "Integrations" ? "nav-separated" : ""}`} onClick={() => navigate(item.label)}><AppIcon name={item.icon} /><span>{item.label}</span></button>)}</nav>
          <div className="sidebar-footer">
            <a className="sidebar-doc-link" href="/documentation">Documentation <span aria-hidden="true">↗</span></a>
            <label className="theme-picker sidebar-theme-picker"><span>Theme</span><select aria-label="Color theme" value="studio-green" onChange={() => undefined}><option value="studio-green">Studio Green</option></select></label>
            <div className="sidebar-workspace-row"><span className="sidebar-workspace-avatar" aria-hidden="true">N</span><div><small>Workspace</small><b>{workspaceName}</b></div><button type="button" className="logout-button">Log out</button></div>
          </div>
        </aside>
        <main id="main-content" className="app-main" key={`${active}:${focusId ?? ""}`} data-demo-screen>
          {active === "Home" ? <HomeDashboard workspace={workspaceName} onNavigate={navigate} />
            : active === "Decision Inbox" ? <DecisionsScreen workspace={workspaceName} onNavigate={navigate} />
              : <WorkspaceSection name={active} focusId={focusId} onNavigate={navigate} onStartWalkthrough={() => undefined} />}
        </main>
        {artifact && <div className="workflow-modal-backdrop" role="presentation">
          <section className="workflow-modal hm-document-modal" role="dialog" aria-label={artifact.title}>
            <ArtifactEditor artifact={artifact} request={request} onRefresh={noop} onNavigate={navigate} onClose={() => undefined} />
          </section>
        </div>}
      </div>
    </DemoWorkspaceContext.Provider>
  </DemoRequestContext.Provider>;
}
