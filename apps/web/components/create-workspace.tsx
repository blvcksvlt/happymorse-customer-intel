"use client";

import { useState } from "react";
import { useOrganizationList, useUser } from "@clerk/nextjs";
import { ProductBrandMark } from "@happymorse/design-system";

const roles = [
  ["product", "Product"], ["founder", "Founder"], ["engineering", "Engineering"], ["design", "Design"],
  ["customer-success", "Customer success"], ["sales", "Sales"], ["other", "Other"],
] as const;
const goals = [
  ["centralize-feedback", "Centralize customer feedback"], ["discover-problems", "Discover recurring problems"],
  ["prioritize-roadmap", "Prioritize the roadmap"], ["create-documents", "Create briefs and PRDs"],
  ["connect-delivery", "Connect feedback to delivery"], ["close-the-loop", "Close the loop with customers"], ["other", "Something else"],
] as const;
const sources = [
  ["slack", "Slack"], ["intercom", "Intercom"], ["zendesk", "Zendesk"], ["notion", "Notion"],
  ["csv", "CSV or spreadsheets"], ["calls", "Calls or transcripts"], ["email", "Email"], ["other", "Other"],
] as const;
const startActions = [
  { id: "connect-integration", title: "Connect an integration", copy: "Start with your product delivery tools, then connect the places where customer signals live.", icon: "↗" },
  { id: "explore-workspace", title: "Explore the workspace", copy: "Take the guided tour first. Your setup checklist will be waiting on Home.", icon: "→" },
] as const;

type StartAction = typeof startActions[number]["id"];

function ChoiceGrid({ options, selected, onChange }: {
  options: ReadonlyArray<readonly [string, string]>;
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  return <div className="onboarding-choice-grid">{options.map(([id, label]) => {
    const checked = selected.includes(id);
    return <button key={id} type="button" className={checked ? "selected" : ""} aria-pressed={checked} onClick={() => onChange(checked ? selected.filter((item) => item !== id) : [...selected, id])}><span aria-hidden="true">{checked ? "✓" : "+"}</span>{label}</button>;
  })}</div>;
}

export default function CreateWorkspace({ existingOrganization }: { existingOrganization?: { id: string; name: string } }) {
  const [step, setStep] = useState(0);
  const [workspace, setWorkspace] = useState(existingOrganization?.name ?? "");
  const [companyWebsite, setCompanyWebsite] = useState("");
  const [companySize, setCompanySize] = useState("");
  const [productType, setProductType] = useState("");
  const [productTypeOther, setProductTypeOther] = useState("");
  const [role, setRole] = useState("");
  const [roleOther, setRoleOther] = useState("");
  const [selectedGoals, setSelectedGoals] = useState<string[]>([]);
  const [goalOther, setGoalOther] = useState("");
  const [feedbackSources, setFeedbackSources] = useState<string[]>([]);
  const [feedbackSourceOther, setFeedbackSourceOther] = useState("");
  const [firstProductArea, setFirstProductArea] = useState("");
  const [startingAction, setStartingAction] = useState<StartAction | "">("");
  const [createdOrganizationId, setCreatedOrganizationId] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const organizationList = useOrganizationList();
  const { user } = useUser();
  const { isLoaded } = organizationList;
  const createOrganization = organizationList.isLoaded ? organizationList.createOrganization : undefined;
  const setActive = organizationList.isLoaded ? organizationList.setActive : undefined;
  const firstName = user?.firstName?.trim();

  function advance() {
    setError("");
    if (step === 0 && !workspace.trim()) return setError("Give your workspace a name to continue.");
    if (step === 0 && productType === "other" && !productTypeOther.trim()) return setError("Tell us what kind of product you work on.");
    if (step === 1 && !role) return setError("Choose the role that best matches how you work.");
    if (step === 1 && role === "other" && !roleOther.trim()) return setError("Tell us what your role is.");
    if (step === 1 && selectedGoals.length === 0) return setError("Choose at least one outcome for Happy Morse.");
    if (step === 1 && selectedGoals.includes("other") && !goalOther.trim()) return setError("Tell us what else you want Happy Morse to help with.");
    if (step === 2 && feedbackSources.length === 0) return setError("Choose at least one place where customer feedback lives.");
    if (step === 2 && feedbackSources.includes("other") && !feedbackSourceOther.trim()) return setError("Tell us where else your feedback lives.");
    setStep((current) => Math.min(current + 1, 3));
  }

  async function finish() {
    if (!startingAction) return setError("Choose where you would like to start.");
    if (!isLoaded || !setActive || saving) return;
    setSaving(true);
    setError("");
    try {
      let organizationId = existingOrganization?.id || createdOrganizationId;
      if (!organizationId) {
        if (!createOrganization) throw new Error("Workspace creation is not available yet. Try again.");
        const organization = await createOrganization({ name: workspace.trim() });
        organizationId = organization.id;
        setCreatedOrganizationId(organizationId);
      }
      await setActive({ organization: organizationId });
      const response = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          organizationId, companyWebsite, companySize, productType, productTypeOther, role, roleOther,
          goals: selectedGoals, goalOther, feedbackSources, feedbackSourceOther, firstProductArea, startingAction,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Your workspace could not be prepared.");
      window.location.replace(payload.destination || "/home");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your workspace could not be prepared.");
      setSaving(false);
    }
  }

  const stepContent = [
    <div className="onboarding-step" key="workspace">
      <p className="step-label">YOUR WORKSPACE</p>
      <h1>{existingOrganization ? `Tell us about ${existingOrganization.name}.` : firstName ? `Welcome, ${firstName}.` : "Welcome to Happy Morse."}</h1>
      <p>{existingOrganization ? "Your organization is ready. A little context helps Happy Morse tailor the workspace to your team." : "Start with a little context. It helps us make the workspace feel like yours."}</p>
      <div className="onboarding-fields">
        {!existingOrganization && <label className="full" htmlFor="workspace">Workspace name <em>Required</em><input id="workspace" value={workspace} onChange={(event) => setWorkspace(event.target.value)} placeholder="e.g. Acme Product" autoFocus maxLength={80} /></label>}
        <label className="full" htmlFor="company-website">Company website <em>Optional</em><input id="company-website" type="text" inputMode="url" value={companyWebsite} onChange={(event) => setCompanyWebsite(event.target.value)} placeholder="www.acme.com" autoFocus={Boolean(existingOrganization)} /></label>
        <label htmlFor="company-size">Company size <em>Optional</em><select id="company-size" value={companySize} onChange={(event) => setCompanySize(event.target.value)}><option value="">Select size</option><option value="1-10">1–10</option><option value="11-50">11–50</option><option value="51-200">51–200</option><option value="201-1000">201–1,000</option><option value="1000+">1,000+</option></select></label>
        <label htmlFor="product-type">Product type <em>Optional</em><select id="product-type" value={productType} onChange={(event) => setProductType(event.target.value)}><option value="">Select type</option><option value="b2b-saas">B2B SaaS</option><option value="b2c">B2C</option><option value="marketplace">Marketplace</option><option value="internal">Internal product</option><option value="agency">Agency</option><option value="other">Other</option></select></label>
        {productType === "other" && <label className="full onboarding-other-field" htmlFor="product-type-other">What kind of product? <em>Required</em><input id="product-type-other" value={productTypeOther} onChange={(event) => setProductTypeOther(event.target.value)} placeholder="e.g. Developer platform" maxLength={120} autoFocus /></label>}
      </div>
    </div>,
    <div className="onboarding-step" key="goals">
      <p className="step-label">MAKE IT RELEVANT</p><h1>What brings you here?</h1><p>We’ll use this to emphasize the workflows that matter to you. You can choose more than one.</p>
      <fieldset><legend>Your role</legend><div className="onboarding-role-grid">{roles.map(([id, label]) => <button key={id} type="button" className={role === id ? "selected" : ""} aria-pressed={role === id} onClick={() => setRole(id)}>{label}</button>)}</div>{role === "other" && <label className="onboarding-other-field" htmlFor="role-other">What is your role? <em>Required</em><input id="role-other" value={roleOther} onChange={(event) => setRoleOther(event.target.value)} placeholder="e.g. Research lead" maxLength={120} autoFocus /></label>}</fieldset>
      <fieldset><legend>What would you like Happy Morse to help with?</legend><ChoiceGrid options={goals} selected={selectedGoals} onChange={setSelectedGoals} />{selectedGoals.includes("other") && <label className="onboarding-other-field" htmlFor="goal-other">What else should Happy Morse help with? <em>Required</em><input id="goal-other" value={goalOther} onChange={(event) => setGoalOther(event.target.value)} placeholder="Describe the outcome you need" maxLength={180} autoFocus /></label>}</fieldset>
    </div>,
    <div className="onboarding-step" key="signals">
      <p className="step-label">FIND THE SIGNAL</p><h1>Where does feedback live?</h1><p>Choose every source your team uses today. Connecting them is optional and can happen later.</p>
      <fieldset><legend>Feedback sources</legend><ChoiceGrid options={sources} selected={feedbackSources} onChange={setFeedbackSources} />{feedbackSources.includes("other") && <label className="onboarding-other-field" htmlFor="feedback-source-other">Where else does feedback live? <em>Required</em><input id="feedback-source-other" value={feedbackSourceOther} onChange={(event) => setFeedbackSourceOther(event.target.value)} placeholder="e.g. Gong calls or app-store reviews" maxLength={180} autoFocus /></label>}</fieldset>
      <div className="onboarding-fields"><label className="full" htmlFor="product-area">First product area <em>Optional</em><input id="product-area" value={firstProductArea} onChange={(event) => setFirstProductArea(event.target.value)} maxLength={100} placeholder="e.g. Onboarding, Reporting, Mobile app" /><small>This gives your first insights a useful product context.</small></label></div>
    </div>,
    <div className="onboarding-step" key="start">
      <p className="step-label">READY TO BEGIN</p><h1>How do you want to begin?</h1><p>Connect your tools now, or explore first and use the guided setup checklist when you are ready.</p>
      <div className="onboarding-action-grid">{startActions.map((action) => <button key={action.id} type="button" className={startingAction === action.id ? "selected" : ""} aria-pressed={startingAction === action.id} onClick={() => setStartingAction(action.id)}><i aria-hidden="true">{action.icon}</i><span><b>{action.title}</b><small>{action.copy}</small></span></button>)}</div>
    </div>,
  ][step];

  return <main className="onboarding-page onboarding-flow"><div className="onboarding-shell">
    <aside className="onboarding-progress"><div className="onboarding-brand"><ProductBrandMark className="onboarding-mark" /><span><b>Happy Morse</b><small>Turn user signals into features they love.</small></span></div><ol>{["Workspace", "Goals", "Feedback", "First steps"].map((label, index) => <li key={label} className={index === step ? "active" : index < step ? "complete" : ""}><span>{index < step ? "✓" : index + 1}</span><div><b>{label}</b><small>{index === 0 ? "Set the context" : index === 1 ? "Choose outcomes" : index === 2 ? "Locate the evidence" : "Enter the workspace"}</small></div></li>)}</ol></aside>
    <section className="onboarding-panel" aria-live="polite"><div className="onboarding-mobile-progress"><span>Step {step + 1} of 4</span><i style={{ width: `${((step + 1) / 4) * 100}%` }} /></div>{stepContent}{error && <p className="form-error" role="alert">{error}</p>}<footer>{step > 0 ? <button type="button" className="button onboarding-back" disabled={saving} onClick={() => { setError(""); setStep((current) => current - 1); }}><span aria-hidden="true">←</span> Back</button> : <span />}{step < 3 ? <button type="button" className="button" onClick={advance}>Continue <span>→</span></button> : <button type="button" className="button" disabled={saving || !isLoaded} onClick={finish}>{saving ? "Preparing workspace…" : "Finish setup"} <span>→</span></button>}</footer></section>
  </div></main>;
}
