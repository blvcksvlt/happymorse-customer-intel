import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { view } from "@forge/bridge";
import { call } from "../call";
import type { WorkflowAction, WorkspaceSnapshot } from "../../shared/contracts";

// The Jira app's view of a Happy Morse workspace: the same snapshot the web app renders, the same
// actions, and navigation between the sidebar sections.

export const sections = [
  { route: "home", label: "Home" },
  { route: "inbox", label: "Decision Inbox" },
  { route: "feedback", label: "Customer Feedback" },
  { route: "problems", label: "Customer Problems" },
  { route: "backlog", label: "Product Backlog" },
  { route: "artifacts", label: "Artifacts" },
  { route: "history", label: "Decision History" },
  { route: "settings", label: "Settings" },
] as const;

export type Route = (typeof sections)[number]["route"];
export type Navigate = (route: Route, id?: string) => void;
export type ActingUser = { name: string; admin: boolean };
export type Request = (body: WorkflowAction, extra?: Record<string, unknown>) => Promise<Record<string, unknown>>;

type JobState = { state: "running" | "done" | "failed"; result: unknown; error: string | null };

export type Workspace = {
  snapshot: WorkspaceSnapshot;
  user: ActingUser;
  siteUrl: string;
  refresh: () => Promise<void>;
  request: Request;
  navigate: Navigate;
};

export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("The workspace is not loaded.");
  return value;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for a queued job (AI documents, plans) and returns its result. */
export async function waitForJob<T>(jobId: string, timeoutMs = 6 * 60_000): Promise<T> {
  const started = Date.now();
  let delay = 1_500;
  while (Date.now() - started < timeoutMs) {
    await wait(delay);
    delay = Math.min(delay + 500, 4_000);
    const response = await call<{ job?: JobState; error?: string }>("getJob", { jobId });
    if (response.error) throw new Error(response.error);
    if (response.job?.state === "done") return response.job.result as T;
    if (response.job?.state === "failed") throw new Error(response.job.error ?? "That didn’t work. Try again.");
  }
  throw new Error("This is taking longer than expected. Refresh in a minute to see the result.");
}

/** Runs a resolver that may answer at once ({ result }) or with a job to wait for ({ jobId }). */
export async function callMaybeJob<T>(name: string, payload: Record<string, unknown>): Promise<T> {
  const response = await call<{ result?: T; jobId?: string; error?: string } & Record<string, unknown>>(name, payload);
  if (response.error) throw new Error(response.error);
  if (response.jobId) return waitForJob<T>(response.jobId);
  return (response.result ?? response) as T;
}

function routeFrom(pathname: string): Route {
  const parts = pathname.split("/").filter(Boolean).reverse();
  for (const part of parts) {
    const match = sections.find((section) => section.route === part);
    if (match) return match.route;
  }
  return "home";
}

type HistoryLike = {
  location: { pathname: string; search?: string };
  push: (path: string) => void;
  listen: (listener: (location: { pathname: string; search?: string }) => void) => () => void;
};

/** The section and record shown, kept in the page URL so Back works and links can be shared. */
export function useRoute() {
  const history = useRef<HistoryLike | null>(null);
  const [route, setRoute] = useState<{ route: Route; id?: string }>({ route: "home" });

  useEffect(() => {
    let stop: (() => void) | undefined;
    view.createHistory().then((created) => {
      const value = created as unknown as HistoryLike;
      history.current = value;
      const read = (location: { pathname: string; search?: string }) => {
        const id = new URLSearchParams(location.search ?? "").get("id") ?? undefined;
        setRoute({ route: routeFrom(location.pathname), id });
      };
      read(value.location);
      stop = value.listen(read);
    }).catch(() => undefined);
    return () => stop?.();
  }, []);

  const navigate = useCallback<Navigate>((next, id) => {
    const path = `/${next}${id ? `?id=${encodeURIComponent(id)}` : ""}`;
    if (history.current) history.current.push(path);
    else setRoute({ route: next, id });
  }, []);

  return { ...route, navigate };
}
