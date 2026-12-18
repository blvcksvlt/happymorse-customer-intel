import { parseCsvRows } from "../../csv";

// CSV upload for Add customer feedback: read the file, guess which column is which (the same
// synonyms as the web app), and turn the rows into feedback inputs.

export type FeedbackField = "feedbackText" | "customerName" | "company" | "source" | "date" | "customerValue" | "notes" | "externalSourceId" | "arr" | "segment" | "plan";

export const csvFields: Array<{ key: FeedbackField; label: string; required: boolean }> = [
  { key: "feedbackText", label: "Feedback text", required: true },
  { key: "customerName", label: "Customer name", required: true },
  { key: "company", label: "Company/account", required: true },
  { key: "source", label: "Source", required: false },
  { key: "date", label: "Date", required: false },
  { key: "arr", label: "ARR (number)", required: false },
  { key: "customerValue", label: "ARR/customer value", required: false },
  { key: "segment", label: "Segment", required: false },
  { key: "plan", label: "Plan", required: false },
  { key: "notes", label: "Notes", required: false },
  { key: "externalSourceId", label: "External source ID", required: false },
];

// Exact synonyms, so "source" is never mistaken for "External source ID"; each header is used once.
const synonyms: Record<FeedbackField, string[]> = {
  feedbackText: ["feedbacktext", "feedback", "text", "comment", "comments", "message", "body", "verbatim", "content"],
  customerName: ["customername", "customer", "name", "contact", "contactname", "user", "username", "requester"],
  company: ["company", "companyname", "account", "accountname", "organization", "organisation", "org"],
  source: ["source", "channel", "feedbacksource"],
  date: ["date", "occurredat", "createdat", "created", "timestamp", "submittedat", "feedbackdate"],
  customerValue: ["customervalue", "value", "customertier", "tier"],
  arr: ["arr", "annualrevenue", "revenue", "arrusd", "contractvalue", "acv"],
  segment: ["segment", "customersegment", "accounttype", "size"],
  plan: ["plan", "pricingplan", "subscription", "subscriptionplan"],
  notes: ["notes", "note", "internalnotes", "internalnote"],
  externalSourceId: ["externalsourceid", "externalid", "sourceid", "ticketid", "conversationid", "feedbackid", "recordid", "id"],
};

export type CsvFile = { headers: string[]; rows: string[][] };
export type Mapping = Partial<Record<FeedbackField, string>>;

/** The file picker hands over a data URL (base64) or plain text. */
export function decodeFileData(data: string): string {
  const match = /^data:[^,]*?(;base64)?,/.exec(data);
  if (!match) return data;
  const payload = data.slice(match[0].length);
  if (!match[1]) return decodeURIComponent(payload);
  const binary = atob(payload);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder("utf-8").decode(bytes);
}

export function readCsv(text: string): CsvFile {
  const [header = [], ...rows] = parseCsvRows(text.replace(/^\uFEFF/, ""));
  return { headers: header.map((name) => name.trim()), rows };
}

export function duplicateValues(file: CsvFile, header: string | undefined) {
  const index = header ? file.headers.indexOf(header) : -1;
  if (index < 0) return [];
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of file.rows) {
    const value = String(row[index] ?? "").trim();
    if (!value) continue;
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates];
}

export function guessMapping(file: CsvFile): Mapping {
  const normalized = file.headers.map((header) => ({ header, key: header.toLowerCase().replace(/[^a-z0-9]/g, "") }));
  const used = new Set<string>();
  const mapping: Mapping = {};
  for (const [field, names] of Object.entries(synonyms) as Array<[FeedbackField, string[]]>) {
    const match = names.map((name) => normalized.find((item) => item.key === name && !used.has(item.header))).find(Boolean);
    if (!match) continue;
    if (field === "externalSourceId" && duplicateValues(file, match.header).length > 0) continue;
    mapping[field] = match.header;
    used.add(match.header);
  }
  return mapping;
}

/** Problems that block the import, in plain words, or null when it can go ahead. */
export function mappingProblem(file: CsvFile, mapping: Mapping): string | null {
  if (file.rows.length === 0) return "The CSV needs a header row and at least one feedback row.";
  const missing = csvFields.filter((field) => field.required && !mapping[field.key]);
  if (missing.length) return `Choose the column for ${missing.map((field) => field.label).join(", ")}.`;
  if (duplicateValues(file, mapping.externalSourceId).length) return `“${mapping.externalSourceId}” repeats values, so it can’t be the External source ID. Choose another column or “Do not import”.`;
  return null;
}

export function feedbackInputs(file: CsvFile, mapping: Mapping, today: string) {
  return file.rows.map((row) => {
    const value = (field: FeedbackField) => {
      const index = mapping[field] ? file.headers.indexOf(mapping[field]!) : -1;
      return index >= 0 ? String(row[index] ?? "").trim() : "";
    };
    return {
      feedbackText: value("feedbackText"),
      customerName: value("customerName"),
      company: value("company"),
      source: value("source") || "CSV import",
      date: value("date") || today,
      customerValue: value("customerValue"),
      notes: value("notes"),
      externalSourceId: value("externalSourceId"),
      arr: value("arr"),
      segment: value("segment"),
      plan: value("plan"),
    };
  });
}
