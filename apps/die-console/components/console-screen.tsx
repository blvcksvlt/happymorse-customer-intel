"use client";

import { Badge, Button, MorseLoader, PageHeader, Panel } from "@happymorse/design-system";
import { dieProviders, dieTaskGroups, dieTasks, taskCapability, type ModelCapability, type DieProvider, type DieTask } from "@happymorse/die/contracts";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import CollectionToolbar from "./collection-toolbar";

type Section = "Overview" | "Prompts" | "Models" | "Playground" | "Runs" | "Policies";
type Version = { id: string; promptId: string; version: number; content: string; status: string; changeNote: string; createdBy: string; createdAt: string; publishedAt: string | null };
type Prompt = { id: string; task: DieTask; name: string; description: string | null; draftVersionId: string | null; productionVersionId: string | null; versions: Version[] };
type Provider = { id: string; name: string; provider: string; keyLastFour: string; enabled: boolean; lastTestedAt: string | null; lastTestStatus: string | null };
type Model = { id: string; providerId: string; modelId: string; displayName: string; enabled: boolean; inputCostPerMillion: number | null; outputCostPerMillion: number | null };
type Route = { id: string; task: DieTask; primaryModelId: string | null; fallbackModelId: string | null };
type Configuration = Provider & { model: { id: string; modelId: string; displayName: string; capabilities: ModelCapability[] } | null; tasks: DieTask[] };
type CapabilityModel = { id: string; label: string; capabilities?: ModelCapability[] };
type Policy = { id: string; key: string; name: string; description: string; value: boolean | number | string; updatedAt: string };
type Run = { id: string; task: DieTask; status: string; promptVersion: number | null; modelName: string; providerName: string; entityType: string | null; entityId: string | null; workflowId: string | null; stage: string | null; structuredInput: unknown; structuredOutput: unknown; confidence: number | null; latencyMs: number; inputTokens: number | null; outputTokens: number | null; totalTokens: number | null; estimatedCost: number | null; error: string | null; createdAt: string };
type Workflow = { id: string; feedbackId: string; organizationId: string; status: string; currentStage: string; attempt: number; context: Record<string, unknown>; error: string | null; createdAt: string; updatedAt: string };
type Snapshot = { prompts: Prompt[]; providers: Provider[]; models: Model[]; routes: Route[]; configurations: Configuration[]; policies: Policy[]; runs: Run[]; workflows: Workflow[] };

const emptySnapshot: Snapshot = { prompts: [], providers: [], models: [], routes: [], configurations: [], policies: [], runs: [], workflows: [] };

const providerLabels: Record<DieProvider, string> = {
  openai: "OpenAI", anthropic: "Anthropic", google: "Google", xai: "xAI",
  mistral: "Mistral", groq: "Groq", deepseek: "DeepSeek", cohere: "Cohere",
};

const taskLabels: Record<DieTask, string> = {
  "feedback.analysis": "Feedback analysis",
  "feedback.extraction": "Feedback extraction (long conversations)",
  "delivery.ticket_plan": "Jira work plan",
  "retrieval.embedding": "Semantic embedding",
  "feedback.matching": "Feedback matching",
  "feature.match": "Feature match",
  "work_item.match": "Work item match",
  "product_memory.interpretation": "Product memory interpretation",
  "feedback_match.verify": "Feedback match verification",
  "opportunity_match.verify": "Opportunity match verification",
  "work_item_match.verify": "Work item verification",
  "opportunity.synthesis": "Opportunity synthesis",
  "opportunity.recommendation": "Opportunity recommendation",
  "decision.reconsideration": "Decision reconsideration",
  "artifact.opportunity_brief": "Opportunity brief",
  "artifact.prd": "PRD generation",
  "artifact.user_stories": "User stories",
  "artifact.acceptance_criteria": "Acceptance criteria",
  "artifact.bug_report": "Bug report",
  "artifact.business_case": "Business case",
  "artifact.customer_update": "Customer update",
  "artifact.support_article": "Support article",
  "artifact.release_notes": "Release notes",
  "artifact.sales_talk_track": "Sales talk track",
  "artifact.revision": "Artifact revision",
};

function formatDate(value?: string | null) {
  return value ? new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(value)) : "Never";
}

function taskLabel(task: string) {
  return taskLabels[task as DieTask] ?? task.split(".").map((part) => part.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())).join(" · ");
}

function json(value: unknown) {
  return JSON.stringify(value, (key, item) => key === "embedding" && Array.isArray(item) ? `[${item.length}-dimension vector]` : item, 2);
}

function Metric({ label, value, note }: { label: string; value: string | number; note: string }) {
  return <Panel className="die-metric"><span>{label}</span><strong>{value}</strong><small>{note}</small></Panel>;
}

function Status({ value }: { value: string }) {
  const tone = value === "succeeded" || value === "published" || value === "connected" || value === "enabled" ? "progress" : value === "failed" ? "coral" : "neutral";
  return <Badge tone={tone}>{value}</Badge>;
}

function Overview({ data }: { data: Snapshot }) {
  const successes = data.runs.filter((run) => run.status === "succeeded").length;
  const latency = successes ? Math.round(data.runs.filter((run) => run.status === "succeeded").reduce((sum, run) => sum + run.latencyMs, 0) / successes) : 0;
  const activeConfigurations = data.configurations.filter((configuration) => configuration.enabled);
  return <><PageHeader title="DIE overview" description="Live operating state of the Decision Intelligence Engine." /><div className="die-metrics"><Metric label="Production prompts" value={data.prompts.filter((prompt) => prompt.productionVersionId).length} note={`${data.prompts.length} registered tasks`} /><Metric label="AI configurations" value={activeConfigurations.length} note={`${activeConfigurations.filter((item) => item.model).length} ready to execute`} /><Metric label="Executions" value={data.runs.length} note={`${successes} successful`} /><Metric label="Average latency" value={`${latency} ms`} note="Recent successful runs" /></div><div className="die-overview-grid"><Panel><div className="die-panel-head"><div><h2>Runtime health</h2><p>Recent DIE executions</p></div></div><div className="die-run-list compact">{data.runs.slice(0, 8).map((run) => <div key={run.id}><Status value={run.status} /><b>{taskLabel(run.task)}</b><span>{run.modelName}</span><time>{formatDate(run.createdAt)}</time></div>)}{data.runs.length === 0 && <p className="die-empty">No DIE executions recorded yet.</p>}</div></Panel><Panel><div className="die-panel-head"><div><h2>Task assignments</h2><p>Active AI configurations</p></div></div><div className="die-route-summary">{dieTasks.map((task) => { const configuration = activeConfigurations.find((item) => item.tasks.includes(task)); return <div key={task}><span>{taskLabel(task)}</span><b>{configuration ? `${configuration.name} · ${configuration.model?.displayName ?? "No model"}` : "Unassigned"}</b></div>; })}</div></Panel></div></>;
}

function Prompts({ data, act }: { data: Snapshot; act: (body: unknown) => Promise<unknown> }) {
  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const selected = data.prompts.find((prompt) => prompt.id === selectedId);
  const currentVersion = selected?.versions.find((version) => version.id === selected.draftVersionId) ?? selected?.versions[0];
  const [content, setContent] = useState(currentVersion?.content ?? "");
  const [changeNote, setChangeNote] = useState("");
  const [busy, setBusy] = useState("");
  const normalizedSearch = search.trim().toLowerCase();
  const promptGroups = Object.entries(dieTaskGroups).map(([group, tasks]) => ({
    group,
    prompts: tasks.map((task) => data.prompts.find((prompt) => prompt.task === task)).filter((prompt): prompt is Prompt => Boolean(prompt)).filter((prompt) => {
      const matchesGroup = groupFilter === "all" || group === groupFilter;
      const matchesSearch = !normalizedSearch || `${prompt.name} ${prompt.task} ${prompt.description ?? ""}`.toLowerCase().includes(normalizedSearch);
      return matchesGroup && matchesSearch;
    }),
  })).filter(({ prompts }) => prompts.length > 0);
  const visiblePrompts = promptGroups.flatMap(({ prompts }) => prompts);
  useEffect(() => { setContent(currentVersion?.content ?? ""); setChangeNote(""); }, [selected?.id, currentVersion?.id]);
  async function action(body: unknown, state: string) { setBusy(state); try { await act(body); } finally { setBusy(""); } }
  if (data.prompts.length === 0) return <><PageHeader title="Prompts" description="Versioned intelligence instructions. Published versions are immutable." /><p className="die-empty">Prompt registry is initializing.</p></>;
  if (!selected) return <><PageHeader title="Prompts" description="Versioned intelligence instructions. Published versions are immutable." /><CollectionToolbar search={search} onSearch={setSearch} placeholder="Prompt name, task, or description" filterLabel="Task group" filter={groupFilter} onFilter={setGroupFilter} options={[{ value: "all", label: "All task groups" }, ...Object.keys(dieTaskGroups).map((group) => ({ value: group, label: group }))]} visible={visiblePrompts.length} total={data.prompts.length} selected={selectedIds.size} onSelectAll={() => setSelectedIds(new Set(visiblePrompts.map((prompt) => prompt.id)))} onClear={() => setSelectedIds(new Set())} /><section className="die-record-list die-prompt-groups die-record-index die-scroll-region" aria-label="Prompt list">{promptGroups.map(({ group, prompts }) => <section key={group}><h2><span>{group}</span><small>{prompts.length} {prompts.length === 1 ? "prompt" : "prompts"}</small></h2>{prompts.map((prompt) => {
    const production = prompt.versions.find((version) => version.id === prompt.productionVersionId);
    return <div className={`die-selectable-row ${selectedIds.has(prompt.id) ? "selected" : ""}`} key={prompt.id}><label className="die-row-check"><input type="checkbox" checked={selectedIds.has(prompt.id)} onChange={() => setSelectedIds((current) => { const next = new Set(current); if (next.has(prompt.id)) next.delete(prompt.id); else next.add(prompt.id); return next; })} aria-label={`Select ${prompt.name}`} /></label><button className="die-row-open" onClick={() => setSelectedId(prompt.id)}><span><b>{prompt.name}</b><small>{prompt.task}</small></span><Badge tone="progress">v{production?.version ?? "—"}</Badge></button></div>;
  })}</section>)}</section>{visiblePrompts.length === 0 && <p className="die-filter-empty">No prompts match these filters.</p>}</>;
  return <div className="die-record-page">
      <header className="die-record-page-nav"><button type="button" onClick={() => setSelectedId("")}>← All prompts</button><span>Prompt detail</span></header>
      <Panel className="die-editor die-editor-page">
        <div className="die-panel-head"><div><p className="die-eyebrow">{selected.task}</p><h2>{selected.name}</h2><p>{selected.description}</p></div><Status value={currentVersion?.status ?? "draft"} /></div>
        <label className="die-field"><span>Prompt content</span><textarea rows={18} value={content} onChange={(event) => setContent(event.target.value)} /></label>
        <label className="die-field"><span>Change note</span><input value={changeNote} onChange={(event) => setChangeNote(event.target.value)} placeholder="What changed and why?" /></label>
        <div className="die-actions"><Button onClick={() => window.location.assign("/playground")}>Test in Playground</Button><Button disabled={!!busy} onClick={() => action({ action: "save-prompt-draft", promptId: selected.id, versionId: currentVersion?.id, content, changeNote }, "save")}>{busy === "save" ? "Saving…" : "Save draft"}</Button><Button disabled={!!busy} onClick={() => action({ action: "new-prompt-version", promptId: selected.id, content, changeNote }, "new")}>{busy === "new" ? "Creating…" : "Create new version"}</Button>{currentVersion && <Button variant="primary" disabled={!!busy || currentVersion.id === selected.productionVersionId} onClick={() => action({ action: "publish-prompt", promptId: selected.id, versionId: currentVersion.id }, "publish")}>{busy === "publish" ? "Publishing…" : "Publish"}</Button>}</div>
        <div className="die-version-history"><h3>Version history</h3>{selected.versions.map((version) => <article key={version.id}><div><b>Version {version.version}</b><Status value={version.id === selected.productionVersionId ? "production" : version.status} /></div><p>{version.changeNote}</p><small>{version.createdBy} · {formatDate(version.createdAt)}</small><details><summary>View version content</summary><pre>{version.content}</pre></details>{version.status === "published" && version.id !== selected.productionVersionId && <button onClick={() => action({ action: "rollback-prompt", promptId: selected.id, versionId: version.id }, "rollback")}>Rollback production to this version</button>}</article>)}</div>
      </Panel>
  </div>;
}

function ConfigurationCard({ configuration, act, onEdit, selected, onSelect }: { configuration: Configuration; act: (body: unknown) => Promise<unknown>; onEdit: (mode: "edit" | "rotate") => void; selected: boolean; onSelect: () => void }) {
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  async function run(kind: string, body: unknown) {
    setBusy(kind); setMessage("");
    try { await act(body); if (kind === "test") setMessage("Connection successful"); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Action failed"); }
    finally { setBusy(""); }
  }
  return <Panel className={`die-configuration-card ${configuration.enabled ? "" : "disabled"} ${selected ? "selected" : ""}`}>
    <div className="die-configuration-content">
      <div className="die-configuration-summary">
        <div className="die-configuration-top"><div><label className="die-card-select"><input type="checkbox" checked={selected} onChange={onSelect} aria-label={`Select ${configuration.name}`} /></label><div className="die-provider-symbol">{providerLabels[configuration.provider as DieProvider].slice(0, 2)}</div><div><h2>{configuration.name}</h2><p>{providerLabels[configuration.provider as DieProvider]}</p></div></div><Status value={configuration.enabled ? "enabled" : "disabled"} /></div>
        <dl className="die-configuration-details"><div><dt>Model</dt><dd>{configuration.model?.displayName ?? "No model selected"}</dd></div><div><dt>API key</dt><dd>••••••••{configuration.keyLastFour}</dd></div></dl>
      </div>
      <div className="die-assigned-tasks"><span>Used for</span>{configuration.tasks.length > 0 ? <ul>{configuration.tasks.map((task) => <li key={task}>{taskLabel(task)}</li>)}</ul> : <p>No DIE tasks assigned</p>}</div>
      {message && <p className={message === "Connection successful" ? "die-inline-success" : "die-inline-error"}>{message}</p>}
      <footer className="die-card-actions">
        <div className="die-card-utility-actions"><Button className="die-card-test-action" disabled={!!busy || !configuration.enabled} onClick={() => run("test", { action: "test-ai-configuration", configurationId: configuration.id })}>{busy === "test" ? "Testing…" : "Test"}</Button><Button onClick={() => onEdit("edit")}>Edit</Button><Button onClick={() => onEdit("rotate")}>Rotate key</Button></div>
        <Button className={configuration.enabled ? "die-card-disable-action" : "die-card-enable-action"} disabled={!!busy} onClick={() => run("toggle", { action: "set-ai-configuration-enabled", configurationId: configuration.id, enabled: !configuration.enabled })}>{configuration.enabled ? "Disable" : "Enable"}</Button>
      </footer>
    </div>
  </Panel>;
}

function ConfigurationForm({ configuration, mode, data, act, onClose }: { configuration?: Configuration; mode: "new" | "edit" | "rotate"; data: Snapshot; act: (body: unknown) => Promise<unknown>; onClose: () => void }) {
  const [provider, setProvider] = useState<DieProvider>((configuration?.provider as DieProvider) ?? "openai");
  const [name, setName] = useState(configuration?.name ?? "");
  const [apiKey, setApiKey] = useState("");
  const [models, setModels] = useState<CapabilityModel[]>(configuration?.model ? [{ id: configuration.model.modelId, label: configuration.model.displayName, capabilities: configuration.model.capabilities }] : []);
  const [declaredCapability, setDeclaredCapability] = useState<ModelCapability | "">("");
  const [modelId, setModelId] = useState(configuration?.model?.modelId ?? "");
  const [modelSearch, setModelSearch] = useState("");
  const [tasks, setTasks] = useState<DieTask[]>(configuration?.tasks ?? []);
  const [busy, setBusy] = useState<"discover" | "save" | "">("");
  const [error, setError] = useState("");
  const needsKey = mode === "new" || mode === "rotate" || provider !== configuration?.provider;
  const discoveredCapabilities = models.find((model) => model.id === modelId)?.capabilities ?? [];
  const capabilities = discoveredCapabilities.length ? discoveredCapabilities : declaredCapability ? [declaredCapability] : [];
  const capabilityKey = capabilities.join(",");
  const normalizedModelSearch = modelSearch.trim().toLowerCase();
  const filteredModels = useMemo(() => models.filter((model) => !normalizedModelSearch || `${model.label} ${model.id}`.toLowerCase().includes(normalizedModelSearch)), [models, normalizedModelSearch]);
  const selectedModel = models.find((model) => model.id === modelId);
  const selectedModelIsFilteredOut = Boolean(selectedModel && !filteredModels.some((model) => model.id === selectedModel.id));
  useEffect(() => { setTasks((current) => current.filter((task) => capabilities.includes(taskCapability(task)))); }, [capabilityKey]);
  useEffect(() => { setDeclaredCapability(""); }, [modelId, provider]);
  async function discover() {
    setBusy("discover"); setError("");
    try {
      const result = await act({ action: "discover-configuration-models", configurationId: configuration?.id, provider, apiKey: apiKey || undefined }) as { models: CapabilityModel[] };
      setModels(result.models); setModelSearch(""); setModelId((current) => result.models.some((item) => item.id === current) ? current : "");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not fetch models"); }
    finally { setBusy(""); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("save"); setError("");
    try {
      await act({ action: "save-ai-configuration", id: configuration?.id, provider, name, apiKey: apiKey || undefined, modelId, tasks: tasks.filter((task) => capabilities.includes(taskCapability(task))), capabilities });
      onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save configuration"); }
    finally { setBusy(""); }
  }
  return <Panel className="die-configuration-form"><div className="die-panel-head"><div><p className="die-eyebrow">{mode === "new" ? "New AI configuration" : mode === "rotate" ? "Rotate credential" : "Edit AI configuration"}</p><h2>{mode === "new" ? "Connect a provider" : configuration?.name}</h2><p>Validate a provider key, select an available model, then assign its DIE tasks.</p></div><button className="die-form-close" type="button" onClick={onClose} aria-label="Close">×</button></div><form onSubmit={save}>
    <div className="die-config-fields"><label><span>Provider</span><select value={provider} onChange={(event) => { setProvider(event.target.value as DieProvider); setModels([]); setModelId(""); setModelSearch(""); setApiKey(""); }}>{dieProviders.map((item) => <option key={item} value={item}>{providerLabels[item]}</option>)}</select></label><label><span>Name</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Main OpenAI" required /></label></div>
    <div className="die-key-discovery"><label><span>API key</span><input value={apiKey} onChange={(event) => setApiKey(event.target.value)} type="password" autoComplete="off" required={needsKey} placeholder={needsKey ? "Enter provider API key" : `Saved key ending in ${configuration?.keyLastFour}`} /><small>{needsKey ? "The key is validated before it is encrypted and saved." : "Leave blank to keep the saved encrypted key."}</small></label><Button type="button" disabled={busy !== "" || (needsKey && !apiKey)} onClick={discover}>{busy === "discover" ? "Fetching models…" : "Validate key & fetch models"}</Button></div>
    <div className="die-config-model"><label htmlFor="die-model-search">Model</label><div className="die-model-picker"><input id="die-model-search" type="search" value={modelSearch} onChange={(event) => setModelSearch(event.target.value)} disabled={models.length === 0} placeholder={models.length ? "Search available models by name or ID" : "Fetch models from the provider first"} /><select value={modelId} onChange={(event) => setModelId(event.target.value)} disabled={models.length === 0} required aria-label="Available model"><option value="">{models.length === 0 ? "Fetch models from the provider first" : filteredModels.length ? `Select from ${filteredModels.length} matching ${filteredModels.length === 1 ? "model" : "models"}` : "No models match this search"}</option>{selectedModelIsFilteredOut && selectedModel && <option value={selectedModel.id}>{selectedModel.label} · {selectedModel.id} (selected)</option>}{filteredModels.map((model) => <option key={model.id} value={model.id}>{model.label} · {model.id}</option>)}</select></div><small>{models.length ? `Showing ${filteredModels.length} of ${models.length} available models.` : "Models are loaded live for this provider and API key."}</small></div>
    {modelId && (discoveredCapabilities.length ? <p>Model capabilities: {discoveredCapabilities.join(", ")}</p> : <label className="die-config-model"><span>Confirm model capability</span><select value={declaredCapability} onChange={(event) => setDeclaredCapability(event.target.value as ModelCapability | "")} required><option value="">Unknown — select after checking the provider documentation</option><option value="language">Language</option>{["openai", "google", "mistral", "cohere"].includes(provider) && <option value="embedding">Embedding</option>}</select><small>The provider did not supply enough capability information. This declaration is saved with the model.</small></label>)}
    <fieldset className="die-task-picker"><legend>DIE tasks using this configuration</legend><p>Only compatible tasks can be assigned. Remove a task from its current configuration before reassigning it.</p><div>{dieTasks.map((task) => { const owner = data.configurations.find((item) => item.enabled && item.id !== configuration?.id && item.tasks.includes(task)); const compatible = capabilities.includes(taskCapability(task)); const checked = compatible && tasks.includes(task); return <label className={owner || !compatible ? "unavailable" : ""} key={task}><input type="checkbox" checked={checked} disabled={!!owner || !compatible} onChange={() => setTasks((current) => checked ? current.filter((item) => item !== task) : [...current, task])} /><span><b>{taskLabel(task)}</b><small>{!compatible ? `Requires ${taskCapability(task)} capability` : owner ? `Assigned to ${owner.name}` : task}</small></span></label>; })}</div></fieldset>
    {error && <p className="die-form-error" role="alert">{error}</p>}
    <div className="die-config-save"><Button type="button" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" disabled={busy !== "" || !modelId || !name.trim()}>{busy === "save" ? "Saving…" : "Save configuration"}</Button></div>
  </form></Panel>;
}

function Models({ data, act }: { data: Snapshot; act: (body: unknown) => Promise<unknown> }) {
  const [editor, setEditor] = useState<{ configuration?: Configuration; mode: "new" | "edit" | "rotate" } | null>(data.configurations.length === 0 ? { mode: "new" } : null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const normalizedSearch = search.trim().toLowerCase();
  const configurations = data.configurations.filter((configuration) => {
    const matchesStatus = statusFilter === "all" || (statusFilter === "enabled" ? configuration.enabled : !configuration.enabled);
    const matchesSearch = !normalizedSearch || `${configuration.name} ${configuration.provider} ${configuration.model?.displayName ?? ""} ${configuration.tasks.map(taskLabel).join(" ")}`.toLowerCase().includes(normalizedSearch);
    return matchesStatus && matchesSearch;
  });
  return <><PageHeader title="AI configurations" description="Connect a provider, choose an available model, and assign the DIE tasks it should run."><Button variant="primary" onClick={() => setEditor({ mode: "new" })}>Add configuration</Button></PageHeader>{editor && <ConfigurationForm key={`${editor.configuration?.id ?? "new"}-${editor.mode}`} configuration={editor.configuration} mode={editor.mode} data={data} act={act} onClose={() => setEditor(null)} />}{data.configurations.length > 0 && <CollectionToolbar search={search} onSearch={setSearch} placeholder="Configuration, provider, model, or task" filterLabel="Status" filter={statusFilter} onFilter={setStatusFilter} options={[{ value: "all", label: "All statuses" }, { value: "enabled", label: "Enabled" }, { value: "disabled", label: "Disabled" }]} visible={configurations.length} total={data.configurations.length} selected={selectedIds.size} onSelectAll={() => setSelectedIds(new Set(configurations.map((configuration) => configuration.id)))} onClear={() => setSelectedIds(new Set())} />}<div className="die-configurations-head"><div><h2>Saved configurations</h2><p>Changes apply to future DIE executions immediately.</p></div><span>{data.configurations.filter((item) => item.enabled).length} active</span></div>{configurations.length ? <div className="die-configuration-grid" role="region" aria-label="AI configurations">{configurations.map((configuration) => <ConfigurationCard key={configuration.id} configuration={configuration} act={act} onEdit={(mode) => setEditor({ configuration, mode })} selected={selectedIds.has(configuration.id)} onSelect={() => setSelectedIds((current) => { const next = new Set(current); if (next.has(configuration.id)) next.delete(configuration.id); else next.add(configuration.id); return next; })} />)}</div> : data.configurations.length > 0 ? <p className="die-filter-empty">No configurations match these filters.</p> : !editor && <Panel className="die-config-empty"><b>No AI configurations yet</b><p>Add a provider to begin assigning DIE tasks.</p><Button variant="primary" onClick={() => setEditor({ mode: "new" })}>Add configuration</Button></Panel>}</>;
}

function Playground({ data, act }: { data: Snapshot; act: (body: unknown) => Promise<unknown> }) {
  const [task, setTask] = useState<DieTask>("feedback.analysis");
  const prompt = data.prompts.find((item) => item.task === task);
  const [versionId, setVersionId] = useState("");
  const [configurationId, setConfigurationId] = useState("");
  const [input, setInput] = useState("{\n  \"sample\": \"Enter structured task input here\"\n}");
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return <><PageHeader title="Playground" description="Execute the real DIE runtime with a task, prompt version, AI configuration, and structured input." /><div className="die-playground"><Panel className="die-playground-input"><label className="die-field"><span>DIE task</span><select value={task} onChange={(event) => { setTask(event.target.value as DieTask); setVersionId(""); setConfigurationId(""); }}>{dieTasks.map((item) => <option key={item} value={item}>{taskLabel(item)}</option>)}</select></label><label className="die-field"><span>Prompt version</span><select value={versionId} onChange={(event) => setVersionId(event.target.value)}><option value="">Production</option>{prompt?.versions.map((version) => <option key={version.id} value={version.id}>v{version.version} · {version.status}</option>)}</select></label><label className="die-field"><span>AI configuration</span><select value={configurationId} onChange={(event) => setConfigurationId(event.target.value)}><option value="">Configuration assigned to this task</option>{data.configurations.filter((configuration) => configuration.enabled && configuration.model).map((configuration) => <option key={configuration.id} value={configuration.id}>{configuration.name} · {configuration.model?.displayName}</option>)}</select></label><label className="die-field"><span>Structured input</span><textarea rows={18} value={input} onChange={(event) => setInput(event.target.value)} spellCheck={false} /></label>{error && <p className="die-form-error" role="alert">{error}</p>}<Button variant="primary" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { const structuredInput = JSON.parse(input); const response = await act({ action: "playground", task, structuredInput, promptVersionId: versionId || undefined, configurationId: configurationId || undefined }); setResult(response as Record<string, unknown>); } catch (reason) { setError(reason instanceof Error ? reason.message : "Playground execution failed"); } finally { setBusy(false); } }}>{busy ? "Executing…" : "Execute DIE"}</Button></Panel><Panel className="die-playground-output"><div className="die-panel-head"><div><h2>Execution result</h2><p>Real output and captured telemetry</p></div>{result && <Status value="succeeded" />}</div>{result ? <><div className="die-telemetry"><span>Model<b>{String(result.model)}</b></span><span>Prompt<b>v{String(result.promptVersion)}</b></span><span>Confidence<b>{result.confidence === null ? "—" : `${Math.round(Number(result.confidence) * 100)}%`}</b></span><span>Latency<b>{String(result.latencyMs)} ms</b></span><span>Tokens<b>{String(result.totalTokens ?? "—")}</b></span><span>Est. cost<b>{result.estimatedCost === null ? "—" : `$${Number(result.estimatedCost).toFixed(6)}`}</b></span></div><pre>{json(result.output)}</pre></> : <p className="die-empty">Choose the runtime inputs and execute to inspect a real result.</p>}</Panel></div></>;
}

function Runs({ data }: { data: Snapshot }) {
  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const selected = data.runs.find((run) => run.id === selectedId);
  const workflow = selected?.workflowId ? data.workflows.find((item) => item.id === selected.workflowId) : undefined;
  const workflowRuns = selected?.workflowId ? data.runs.filter((run) => run.workflowId === selected.workflowId).sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) : [];
  const workflowTokens = workflowRuns.reduce((sum, run) => sum + (run.totalTokens ?? 0), 0);
  const pricedWorkflowRuns = workflowRuns.filter((run) => run.estimatedCost !== null);
  const workflowCost = pricedWorkflowRuns.length > 0 ? pricedWorkflowRuns.reduce((sum, run) => sum + (run.estimatedCost ?? 0), 0) : null;
  const workflowTasks = new Set(workflowRuns.map((run) => run.task)).size;
  const normalizedSearch = search.trim().toLowerCase();
  const statuses = [...new Set(data.runs.map((run) => run.status))].sort();
  const runs = data.runs.filter((run) => {
    const entity = run.stage || (run.entityType ? `${run.entityType} ${run.entityId ?? ""}` : "");
    const matchesStatus = statusFilter === "all" || run.status === statusFilter;
    const matchesSearch = !normalizedSearch || `${taskLabel(run.task)} ${run.task} ${run.modelName} ${run.providerName} ${entity}`.toLowerCase().includes(normalizedSearch);
    return matchesStatus && matchesSearch;
  });
  if (!selected) return <><PageHeader title="DIE Runs" description="Auditable execution history with cost grouped by feedback pipeline." /><CollectionToolbar search={search} onSearch={setSearch} placeholder="Task, model, provider, or entity" filterLabel="Status" filter={statusFilter} onFilter={setStatusFilter} options={[{ value: "all", label: "All statuses" }, ...statuses.map((status) => ({ value: status, label: taskLabel(status) }))]} visible={runs.length} total={data.runs.length} selected={selectedIds.size} onSelectAll={() => setSelectedIds(new Set(runs.map((run) => run.id)))} onClear={() => setSelectedIds(new Set())} /><section className="die-runs-table die-record-index die-scroll-region" aria-label="DIE runs"><div className="die-table-head"><span aria-hidden="true" /><span>Task</span><span>Status</span><span>Model</span><span>Entity</span><span>Date</span></div>{runs.map((run) => <div className={`die-selectable-row ${selectedIds.has(run.id) ? "selected" : ""}`} key={run.id}><label className="die-row-check"><input type="checkbox" checked={selectedIds.has(run.id)} onChange={() => setSelectedIds((current) => { const next = new Set(current); if (next.has(run.id)) next.delete(run.id); else next.add(run.id); return next; })} aria-label={`Select ${taskLabel(run.task)} run`} /></label><button className="die-row-open" onClick={() => setSelectedId(run.id)}><b>{taskLabel(run.task)}</b><Status value={run.status} /><span>{run.modelName}</span><span>{run.stage || (run.entityType ? `${run.entityType}${run.entityId ? ` · ${run.entityId.slice(0, 8)}` : ""}` : "—")}</span><time>{formatDate(run.createdAt)}</time></button></div>)}{data.runs.length === 0 && <p className="die-empty">No DIE runs recorded yet.</p>}{data.runs.length > 0 && runs.length === 0 && <p className="die-filter-empty">No runs match these filters.</p>}</section></>;
  return <div className="die-record-page">
    <header className="die-record-page-nav"><button type="button" onClick={() => setSelectedId("")}>← All runs</button><span>Execution detail</span></header>
    <Panel className="die-run-detail die-run-detail-page">
      <div className="die-panel-head"><div><p className="die-eyebrow">Run {selected.id}</p><h2>{taskLabel(selected.task)}</h2><p>{selected.providerName} · {selected.modelName} · prompt v{selected.promptVersion ?? "—"}</p></div><Status value={selected.status} /></div>
      {workflow && <section className="die-workflow-sequence"><div><span>Feedback pipeline</span><b>{workflow.id}</b><Status value={workflow.status} /></div><p>Current stage: {workflow.currentStage} · attempt {workflow.attempt}</p><div className="die-workflow-cost" aria-label="Feedback pipeline AI usage"><span>Model calls<b>{workflowRuns.length}</b></span><span>Tasks<b>{workflowTasks}</b></span><span>Tokens<b>{workflowTokens.toLocaleString()}</b></span><span>Estimated cost<b>{workflowCost === null ? "Unavailable" : `$${workflowCost.toFixed(6)}`}</b></span></div><ol>{workflowRuns.map((run) => <li key={run.id} className={run.id === selected.id ? "active" : ""}><button onClick={() => setSelectedId(run.id)}><Status value={run.status} /><span>{run.stage || taskLabel(run.task)}</span><small>{run.totalTokens ?? 0} tokens · {run.estimatedCost === null ? "cost unavailable" : `$${run.estimatedCost.toFixed(6)}`}</small></button></li>)}</ol><details><summary>Retrieval and guard decisions</summary><pre>{json({ retrieval: workflow.context.retrieval, matching: workflow.context.matching_metadata, verification: workflow.context.match_verification, synthesis: workflow.context.opportunity_synthesis_metadata, policy: workflow.context.policy_evaluation })}</pre></details>{workflow.error && <p className="die-form-error" role="alert">{workflow.error}</p>}</section>}
      <div className="die-telemetry"><span>Entity<b>{selected.entityType ? `${selected.entityType}${selected.entityId ? ` · ${selected.entityId}` : ""}` : "—"}</b></span><span>Stage<b>{selected.stage ?? "—"}</b></span><span>Confidence<b>{selected.confidence === null ? "—" : `${Math.round(selected.confidence * 100)}%`}</b></span><span>Latency<b>{selected.latencyMs} ms</b></span><span>Input tokens<b>{selected.inputTokens ?? "—"}</b></span><span>Output tokens<b>{selected.outputTokens ?? "—"}</b></span><span>Total tokens<b>{selected.totalTokens ?? "—"}</b></span><span>Est. cost<b>{selected.estimatedCost === null ? "—" : `$${selected.estimatedCost.toFixed(6)}`}</b></span></div>
      {selected.error && <p className="die-form-error" role="alert">{selected.error}</p>}<h3>Structured input</h3><pre>{json(selected.structuredInput)}</pre><h3>Structured output</h3><pre>{json(selected.structuredOutput)}</pre>
    </Panel>
  </div>;
}

function Policies({ data, act }: { data: Snapshot; act: (body: unknown) => Promise<unknown> }) {
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const normalizedSearch = search.trim().toLowerCase();
  const policies = data.policies.filter((policy) => {
    const type = typeof policy.value;
    const matchesType = typeFilter === "all" || type === typeFilter;
    const matchesSearch = !normalizedSearch || `${policy.name} ${policy.description} ${policy.key}`.toLowerCase().includes(normalizedSearch);
    return matchesType && matchesSearch;
  });
  return <><PageHeader title="Policies" description="Prompts define meaning. Policies define what Happy Morse is allowed to do." /><CollectionToolbar search={search} onSearch={setSearch} placeholder="Policy name, key, or description" filterLabel="Value type" filter={typeFilter} onFilter={setTypeFilter} options={[{ value: "all", label: "All value types" }, { value: "boolean", label: "Toggle" }, { value: "number", label: "Number" }, { value: "string", label: "Text" }]} visible={policies.length} total={data.policies.length} selected={selectedIds.size} onSelectAll={() => setSelectedIds(new Set(policies.map((policy) => policy.id)))} onClear={() => setSelectedIds(new Set())} /><div className="die-policy-list die-scroll-region" role="region" aria-label="Policies">{policies.map((policy) => <PolicyRow key={policy.id} policy={policy} act={act} selected={selectedIds.has(policy.id)} onSelect={() => setSelectedIds((current) => { const next = new Set(current); if (next.has(policy.id)) next.delete(policy.id); else next.add(policy.id); return next; })} />)}{data.policies.length > 0 && policies.length === 0 && <p className="die-filter-empty">No policies match these filters.</p>}</div></>;
}

function PolicyRow({ policy, act, selected, onSelect }: { policy: Policy; act: (body: unknown) => Promise<unknown>; selected: boolean; onSelect: () => void }) {
  const enforced = ["external_actions.require_human_approval", "matching.verifier_required"].includes(policy.key);
  const [value, setValue] = useState(enforced ? true : policy.value);
  return <Panel className={`die-policy-row ${selected ? "selected" : ""}`}><label className="die-row-check"><input type="checkbox" checked={selected} onChange={onSelect} aria-label={`Select ${policy.name}`} /></label><div><b>{policy.name}</b><p>{policy.description}</p><small>{policy.key}</small></div><div>{typeof value === "boolean" ? <button className={`die-switch ${value ? "on" : ""}`} role="switch" aria-checked={value} aria-label={enforced ? `${policy.name} is enforced` : policy.name} disabled={enforced} onClick={() => setValue(!value)}><span /></button> : <input type={typeof value === "number" ? "number" : "text"} step="0.01" value={String(value)} onChange={(event) => setValue(typeof value === "number" ? Number(event.target.value) : event.target.value)} />}<Button disabled={enforced} onClick={() => act({ action: "save-policy", key: policy.key, value })}>{enforced ? "Enforced" : "Save"}</Button></div></Panel>;
}

export default function ConsoleScreen({ section }: { section: Section }) {
  const [data, setData] = useState<Snapshot>(emptySnapshot);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  async function readApiResponse(response: Response, fallback: string) {
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error || fallback);
      return payload;
    }

    const body = await response.text();
    const title = body.match(/<title>(.*?)<\/title>/i)?.[1]?.replace(/&[^;]+;/g, " ").trim();
    throw new Error(title || `${fallback} (server returned ${response.status || "an invalid response"})`);
  }
  async function load() { const response = await fetch("/api/die", { cache: "no-store", headers: { accept: "application/json" } }); const payload = await readApiResponse(response, "Could not load DIE Console"); setData(payload as Snapshot); setLoading(false); }
  async function act(body: unknown) { setError(""); const response = await fetch("/api/die", { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify(body) }); const payload = await readApiResponse(response, "DIE Console action failed"); const action = (body as { action?: string }).action; if (action !== "playground" && action !== "discover-configuration-models" && action !== "test-ai-configuration") await load(); return payload; }
  useEffect(() => { load().catch((reason) => { setError(reason instanceof Error ? reason.message : "Could not load DIE Console"); setLoading(false); }); }, []);
  const content = useMemo(() => {
    if (section === "Overview") return <Overview data={data} />;
    if (section === "Prompts") return <Prompts data={data} act={act} />;
    if (section === "Models") return <Models data={data} act={act} />;
    if (section === "Playground") return <Playground data={data} act={act} />;
    if (section === "Runs") return <Runs data={data} />;
    return <Policies data={data} act={act} />;
  }, [section, data]);
  if (loading) return <div className="die-loading"><MorseLoader label="Loading DIE control plane…" /></div>;
  if (error) return <div className="die-page-error" role="alert"><b>DIE Console needs attention</b><p>{error}</p><Button onClick={() => { setLoading(true); load().catch((reason) => { setError(reason.message); setLoading(false); }); }}>Try again</Button></div>;
  return content;
}
