import { NextResponse } from "next/server";
import { ZodError } from "zod";

// One place that turns server failures into messages a PM can act on: no validation dumps, no internal
// error names, and a clear path when the session expired or the action needs an admin.
export function apiFailure(error: unknown, fallback = "Something went wrong. Try again.") {
  if (error instanceof ZodError) {
    return NextResponse.json({ error: "Some details are missing or not valid. Check what you entered and try again." }, { status: 400 });
  }
  const message = error instanceof Error ? error.message : "";
  if (message === "Authentication required" || message === "An active organization is required") {
    return NextResponse.json({ error: "Your session has expired. Refresh the page to sign in again.", code: "session_expired" }, { status: 401 });
  }
  if (message === "Organization role required") {
    return NextResponse.json({ error: "Only a workspace admin can do this. Ask an admin in your workspace." }, { status: 403 });
  }
  if (message === "Invite access required") {
    return NextResponse.json({ error: "Happy Morse is invite only. Enter an invite code or request access.", code: "invite_required" }, { status: 403 });
  }
  // Unexpected errors are never returned verbatim: provider responses, SQL details, paths, and
  // configuration names belong in server logs rather than a browser response.
  console.error("API failure:", error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}
