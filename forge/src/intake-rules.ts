import type { JiraFeedbackItem } from "./backend";

// Which Jira issues are customer feedback rather than work. Pure, so it is easy to test.

export const feedbackIssueType = "customer feedback";
export const feedbackLabel = "customer-feedback";

export type IntakeSettings = { serviceProjects: string[] };

/** Which feedback channel an issue belongs to, or null when it is ordinary work. */
export function feedbackChannel(issue: { projectKey: string; issueType: string; labels: string[] }, settings: IntakeSettings): JiraFeedbackItem["channel"] | null {
  if (settings.serviceProjects.includes(issue.projectKey.toUpperCase())) return "service_management";
  if (issue.issueType.trim().toLowerCase() === feedbackIssueType) return "feedback_issue";
  if (issue.labels.some((label) => label.toLowerCase() === feedbackLabel)) return "feedback_issue";
  return null;
}

