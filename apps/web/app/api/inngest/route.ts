import { inngest, workflowFunctions } from "@happymorse/workflows";
import { getInngestEnv } from "@happymorse/config";
import { serve } from "inngest/next";
import { NextRequest, NextResponse } from "next/server";

// Clustering and matching steps can run several verifier calls in one step.
export const maxDuration = 300;

// Once the Rust worker runs the background jobs (HAPPYMORSE_API_URL is set), this endpoint offers
// Inngest no functions, so the next sync (every deploy) removes them and nothing runs twice.
const handlers = serve({ client: inngest, functions: process.env.HAPPYMORSE_API_URL?.trim() ? [] : [...workflowFunctions] });

function requestHost(request: Request) {
  return new URL(request.url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

function isLoopback(host: string | undefined) {
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function inngestGuard(request: Request) {
  const env = getInngestEnv();
  if (process.env.NODE_ENV === "production" && (env.INNGEST_DEV !== "0" || !env.INNGEST_EVENT_KEY || !env.INNGEST_SIGNING_KEY)) {
    return NextResponse.json({ error: "Workflow endpoint is not securely configured" }, { status: 503 });
  }
  if (env.INNGEST_DEV === "1" && !isLoopback(requestHost(request))) {
    return NextResponse.json({ error: "Development workflow execution is restricted to localhost" }, { status: 403 });
  }
  return null;
}

export async function GET(request: NextRequest, context: Parameters<typeof handlers.GET>[1]) {
  return inngestGuard(request) ?? handlers.GET(request, context);
}

export async function POST(request: NextRequest, context: Parameters<typeof handlers.POST>[1]) {
  return inngestGuard(request) ?? handlers.POST(request, context);
}

export async function PUT(request: NextRequest, context: Parameters<typeof handlers.PUT>[1]) {
  return inngestGuard(request) ?? handlers.PUT(request, context);
}
