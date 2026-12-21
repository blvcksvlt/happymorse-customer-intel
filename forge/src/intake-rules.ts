import type { JiraFeedbackItem } from "./backend";

// Which Jira issues are customer feedback rather than work. Pure, so it is easy to test.

export const feedbackIssueType = "customer feedback";
export const feedbackLabel = "customer-feedback";

/** Service desk projects, and projects where every issue is feedback (for example one fed by a Jira form). */
export type IntakeSettings = { serviceProjects: string[]; feedbackProjects?: string[] };

const projectKey = /^[A-Z][A-Z0-9_]{0,49}$/;

/** Keeps well-formed, unique project keys, at most 20 of each. */
export function cleanIntakeSettings(settings: Partial<IntakeSettings>): Required<IntakeSettings> {
  const keys = (list: unknown) => [...new Set((Array.isArray(list) ? list : []).map((key) => String(key).trim().toUpperCase()).filter((key) => projectKey.test(key)))].slice(0, 20);
  return { serviceProjects: keys(settings.serviceProjects), feedbackProjects: keys(settings.feedbackProjects) };
}

/** Which feedback channel an issue belongs to, or null when it is ordinary work. */
export function feedbackChannel(issue: { projectKey: string; issueType: string; labels: string[] }, settings: IntakeSettings): JiraFeedbackItem["channel"] | null {
  const key = issue.projectKey.toUpperCase();
  if (settings.serviceProjects.includes(key)) return "service_management";
  if (settings.feedbackProjects?.includes(key)) return "feedback_issue";
  if (issue.issueType.trim().toLowerCase() === feedbackIssueType) return "feedback_issue";
  if (issue.labels.some((label) => label.toLowerCase() === feedbackLabel)) return "feedback_issue";
  return null;
}

