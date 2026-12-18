import { z } from "zod";

// A customer report that arrived in Jira: a Jira Service Management request, or an issue of the
// "Customer feedback" type. The Jira issue ID keeps it to one feedback record however often it changes.
export const jiraFeedbackSchema = z.object({
  issueId: z.string().trim().min(1).max(100),
  key: z.string().trim().min(1).max(100),
  channel: z.enum(["service_management", "feedback_issue"]),
  summary: z.string().trim().max(300).optional().default(""),
  description: z.string().max(19_000).optional().default(""),
  reporterName: z.string().trim().max(200).optional().default(""),
  reporterEmail: z.string().trim().max(320).optional().default(""),
  company: z.string().trim().max(200).optional().default(""),
  created: z.string().trim().max(60).optional().default(""),
  url: z.string().trim().max(500).optional().default(""),
});
export type JiraFeedback = z.infer<typeof jiraFeedbackSchema>;

const freeMailDomains = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "aol.com", "gmx.com"]);

/** The company a reporter belongs to: the Service Management organization, else their email domain. */
export function jiraFeedbackCompany(item: Pick<JiraFeedback, "company" | "reporterEmail" | "reporterName">) {
  if (item.company.trim()) return item.company.trim();
  const domain = item.reporterEmail.split("@")[1]?.toLowerCase().trim();
  if (domain && !freeMailDomains.has(domain)) {
    const labels = domain.replace(/^www\./, "").split(".").slice(0, -1);
    if (labels.length > 1 && ["co", "com", "org", "net", "ac", "gov", "edu"].includes(labels.at(-1)!)) labels.pop();
    const name = labels.join(".") || domain;
    return name.split(/[-.]/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
  }
  return item.reporterName.trim() || "Unknown company";
}

/**
 * "Company: Acme", "Customer: Ana Ruiz", "ARR: 48000" or "Segment: Enterprise" lines in a report. Support
 * and sales staff filing feedback for a customer (or a Jira form with those fields) name them this way.
 */
export function jiraFeedbackDetails(description: string) {
  const read = (...labels: string[]) => {
    for (const label of labels) {
      const match = new RegExp(`^\\s*\\**${label}\\**\\s*[:：]\\s*(.+)$`, "im").exec(description);
      if (match?.[1]?.trim()) return match[1].trim().slice(0, 200);
    }
    return "";
  };
  return { company: read("Company", "Account", "Organization", "Organisation"), customer: read("Customer", "Customer name", "Contact"), arr: read("ARR", "Annual recurring revenue"), segment: read("Segment", "Tier") };
}

/** Turns Jira customer reports into Happy Morse feedback rows (the same shape as a CSV import). */
export function jiraFeedbackRows(items: JiraFeedback[]) {
  return items.flatMap((item) => {
    const text = [item.summary.trim(), item.description.trim()].filter(Boolean).join("\n\n").slice(0, 20_000);
    if (text.length < 3) return [];
    const details = jiraFeedbackDetails(item.description);
    const arr = details.arr.replace(/[^0-9.kKmM]/g, "");
    return [{
      feedbackText: text,
      customerName: details.customer || item.reporterName.trim() || item.reporterEmail.trim() || "Jira customer",
      company: details.company || jiraFeedbackCompany(item),
      ...(arr ? { arr } : {}),
      ...(details.segment ? { segment: details.segment } : {}),
      source: item.channel === "service_management" ? "Jira Service Management" : "Jira",
      date: item.created || new Date().toISOString(),
      externalSourceId: `jira:${item.issueId}`,
      notes: item.url ? `${item.key}: ${item.url}` : item.key,
    }];
  });
}
