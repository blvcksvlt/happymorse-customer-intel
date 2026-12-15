"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { WorkspaceSnapshot } from "@happymorse/product-intelligence/contracts";

// Network failures and expired sessions get a message that says what to do next.
async function readResponse(response: Response, fallback: string) {
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) throw new Error("Your session has expired. Refresh the page to sign in again.");
  if (!response.ok) throw new Error(payload.error || fallback);
  return payload;
}

export async function send(url: string, init?: RequestInit, fallback = "That didn’t work. Try again.") {
  let response: Response;
  try { response = await fetch(url, { cache: "no-store", ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } }); }
  catch { throw new Error("You appear to be offline. Check your connection and try again."); }
  return readResponse(response, fallback);
}

async function productRequest(body: unknown) {
  return send("/api/product", { method: "POST", body: JSON.stringify(body) }, "The action could not be completed. Try again.");
}

// The landing page's product tour renders the real workspace screens from a made-up workspace.
// Inside this provider the screens read that workspace and never call the API.
export const DemoWorkspaceContext = createContext<WorkspaceSnapshot | null>(null);
// The tour's own stand-in for the API: actions taken on screen change the made-up workspace.
export const DemoRequestContext = createContext<((body: unknown) => Promise<unknown>) | null>(null);
const demoRequest = async () => ({});

// Loads the workspace and keeps it fresh while Happy Morse is still organizing new feedback.
export function useWorkspaceSnapshot() {
  const demo = useContext(DemoWorkspaceContext);
  const demoAction = useContext(DemoRequestContext);
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>();
  const [error, setError] = useState("");
  const version = useRef(0);
  const load = useCallback(async () => {
    if (demo) return;
    const current = ++version.current;
    const body = await send("/api/product", undefined, "Could not load your workspace. Try again.");
    if (current === version.current) { setSnapshot(body); setError(""); }
  }, [demo]);
  useEffect(() => { load().catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load your workspace")); }, [load]);
  const busy = !demo && Boolean(snapshot?.organizing.active || snapshot?.feedback.some((item) => ["pending", "processing"].includes(item.analysisStatus)));
  useEffect(() => {
    if (!busy) return;
    const interval = window.setInterval(() => { load().catch(() => undefined); }, 8_000);
    return () => window.clearInterval(interval);
  }, [busy, load]);
  if (demo) return { snapshot: demo, error: "", load, request: demoAction ?? demoRequest };
  return { snapshot, error, load, request: productRequest };
}
