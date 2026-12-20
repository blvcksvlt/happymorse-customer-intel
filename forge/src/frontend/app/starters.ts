// What a problem's chat says and suggests, by where the problem stands. Pure, so it can be tested.

/** Suggestions for a problem, by where it stands: the next steps people take most, as one-click commands. */
export function problemStarters(status: string): string[] {
  if (status === "accepted") return ["Write a PRD", "Create the Jira work", "Email the customers", "What can you do here?"];
  if (status === "deferred" || status === "rejected") return ["Commit instead", "Email the customers", "Who is asking, and how much revenue?", "What can you do here?"];
  return ["Commit this", "Not now", "Write a business case", "Who is asking, and how much revenue?", "What can you do here?"];
}

/** The chat's title says what the page needs from you. */
export function problemChatTitle(status: string) {
  if (status === "accepted") return "Committed. What’s next?";
  if (status === "deferred") return "Not now. Change your mind or tell customers?";
  if (status === "rejected") return "Declined. Change your mind or tell customers?";
  return "Needs your decision: work on this?";
}
