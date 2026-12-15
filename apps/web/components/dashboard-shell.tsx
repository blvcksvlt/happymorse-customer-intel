"use client";

import { useEffect, useState } from "react";
import { SignOutButton, useOrganization } from "@clerk/nextjs";
import { ProductBrandMark, ProductIcon as AppIcon } from "@happymorse/design-system";
import { resolveWorkspaceSection, workspaceNavigation, type WorkspaceSectionName } from "@/lib/workspace-navigation";
import DecisionsScreen from "./decisions";
import HomeDashboard from "./home-dashboard";
import FirstRunCoachmarks from "./first-run-coachmarks";
import { ClearDemoWorkspace } from "./clear-demo-workspace";
import { WorkspaceWalkthrough, type WalkthroughId } from "./walkthrough";
import WorkspaceSection from "./workspace-sections";

const colorThemes = [
  { id: "carbon-blueprint", label: "Carbon Blueprint" },
  { id: "studio-green", label: "Studio Green" },
  { id: "minimal-hardware", label: "Minimal Hardware" },
] as const;
type ColorTheme = (typeof colorThemes)[number]["id"];
type WalkthroughSession = { id: WalkthroughId; run: number };

export default function DashboardShell() {
  const { organization } = useOrganization();
  const workspace = organization?.name || "My workspace";
  const [active, setActive] = useState<WorkspaceSectionName>("Home");
  const [focusId, setFocusId] = useState<string>();
  const [walkthrough, setWalkthrough] = useState<WalkthroughSession>();
  const [colorTheme, setColorTheme] = useState<ColorTheme>("studio-green");

  // The section lives in the URL, so Back and Forward move between sections and links can be shared.
  function readLocation() {
    const params = new URLSearchParams(window.location.search);
    const callback = ["linear", "intercom", "slack", "jira", "notion"].some((provider) => params.has(provider));
    const section = resolveWorkspaceSection(params.get("section"), callback ? "Integrations" : "Home");
    setActive(section);
    setFocusId(params.get("id") ?? undefined);
    const walkthroughId = params.get("walkthrough") as WalkthroughId | null;
    setWalkthrough(walkthroughId ? { id: walkthroughId, run: Date.now() } : undefined);
  }

  useEffect(() => {
    readLocation();
    const savedTheme = window.localStorage.getItem("happy-morse-color-theme");
    if (colorThemes.some((theme) => theme.id === savedTheme)) setColorTheme(savedTheme as ColorTheme);
    else window.localStorage.setItem("happy-morse-color-theme", "studio-green");
    window.addEventListener("popstate", readLocation);
    return () => window.removeEventListener("popstate", readLocation);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const callback = ["linear", "intercom", "slack", "jira", "notion"].some((provider) => params.has(provider));
    const section = resolveWorkspaceSection(params.get("section"), callback ? "Integrations" : "Home");
    document.title = `Happy Morse - ${section}`;
  }, [active]);

  function changeColorTheme(theme: ColorTheme) {
    setColorTheme(theme);
    window.localStorage.setItem("happy-morse-color-theme", theme);
  }

  function navigate(section: WorkspaceSectionName, id?: string, action?: "product-context" | "feedback") {
    const next = resolveWorkspaceSection(section);
    const url = new URL(window.location.href);
    url.search = "";
    url.searchParams.set("section", next);
    if (id) url.searchParams.set("id", id);
    if (action === "product-context") url.searchParams.set("onboardingAction", "product-context");
    if (action === "feedback") url.searchParams.set("onboardingAction", "manual");
    if (url.toString() !== window.location.href) window.history.pushState(null, "", url);
    setFocusId(id);
    setWalkthrough(undefined);
    setActive(next);
    // Move focus to the new screen so keyboard and screen-reader users start at the top of it.
    requestAnimationFrame(() => document.getElementById("main-content")?.focus({ preventScroll: false }));
  }

  function startWalkthrough(section: WorkspaceSectionName, guideId: WalkthroughId) {
    const next = resolveWorkspaceSection(section);
    const url = new URL(window.location.href);
    url.search = "";
    url.searchParams.set("section", next);
    url.searchParams.set("walkthrough", guideId);
    window.history.pushState(null, "", url);
    setFocusId(undefined);
    setActive(next);
    // A unique run value remounts the guide even when someone immediately repeats the same tour.
    setWalkthrough({ id: guideId, run: Date.now() });
    requestAnimationFrame(() => document.getElementById("main-content")?.focus({ preventScroll: false }));
  }

  function closeWalkthrough() {
    const url = new URL(window.location.href);
    url.searchParams.delete("walkthrough");
    window.history.replaceState(null, "", url);
    setWalkthrough(undefined);
  }

  return <div className="app-shell" data-color-theme={colorTheme}><a className="hm-skip-link" href="#main-content">Skip to content</a><aside id="app-navigation" className="app-sidebar"><div className="sidebar-brand" role="img" aria-label="Happy Morse"><ProductBrandMark /><span className="sidebar-brand-name">Happy Morse</span></div><nav className="sidebar-nav" aria-label="Sections">{workspaceNavigation.map((item) => {
    const tooltipId = `nav-tooltip-${item.label.toLowerCase().replace(/ /g, "-")}`;
    return <button type="button" key={item.label} data-coachmark={item.label.toLowerCase().replaceAll(" ", "-")} aria-current={active === item.label ? "page" : undefined} aria-describedby={tooltipId} className={`${active === item.label ? "active" : ""} ${item.label === "Integrations" ? "nav-separated" : ""}`} onClick={() => navigate(item.label)}><AppIcon name={item.icon} /><span>{item.label}</span><span id={tooltipId} className="nav-item-tooltip" role="tooltip">{item.description}</span></button>;
  })}</nav><div className="sidebar-footer"><ClearDemoWorkspace /><a className="sidebar-doc-link" href="/documentation" target="_blank" rel="noreferrer">Documentation <span aria-hidden="true">↗</span><span className="hm-visually-hidden">(opens in a new tab)</span></a><label className="theme-picker sidebar-theme-picker"><span>Theme</span><select aria-label="Color theme" value={colorTheme} onChange={(event) => changeColorTheme(event.target.value as ColorTheme)}>{colorThemes.map((theme) => <option key={theme.id} value={theme.id}>{theme.label}</option>)}</select></label><div className="sidebar-workspace-row"><span className="sidebar-workspace-avatar" aria-hidden="true">{workspace.slice(0, 1).toUpperCase()}</span><div><small>Workspace</small><b>{workspace}</b></div><SignOutButton redirectUrl="/"><button type="button" className="logout-button" aria-label={`Log out of ${workspace}`}>Log out</button></SignOutButton></div></div></aside><main id="main-content" tabIndex={-1} className="app-main">{active === "Home" ? <HomeDashboard workspace={workspace} onNavigate={navigate} /> : active === "Decision Inbox" ? <DecisionsScreen workspace={workspace} onNavigate={navigate} /> : <WorkspaceSection name={active} focusId={focusId} onNavigate={navigate} onStartWalkthrough={startWalkthrough} />}</main><FirstRunCoachmarks organizationId={organization?.id} />{walkthrough && <WorkspaceWalkthrough key={`${walkthrough.id}:${walkthrough.run}`} guideId={walkthrough.id} onClose={closeWalkthrough} />}</div>;
}
