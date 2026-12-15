// Runs the evidence-health checks on a feedback CSV with no database, sign-in, or API key:
//   bun run --cwd packages/challenge demo <feedback.csv> [--match "gate code"] [--today 2026-12-15]
// Columns used: company, date, arr, segment, source (as in the demo-data CSVs).
import { readFileSync } from "node:fs";
import { checkEvidenceHealth, type HealthEvidence } from "../src/evidence-health";

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field); field = "";
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
    } else field += char;
  }
  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith("--") && args[args.indexOf(arg) - 1] !== "--match" && args[args.indexOf(arg) - 1] !== "--today");
if (!file) {
  console.error("Usage: bun scripts/demo.ts <feedback.csv> [--match <words>] [--today YYYY-MM-DD]");
  process.exit(1);
}
const match = args.includes("--match") ? args[args.indexOf("--match") + 1]?.toLowerCase() : undefined;
const today = args.includes("--today") ? new Date(args[args.indexOf("--today") + 1]!) : new Date();

const [header, ...rows] = parseCsv(readFileSync(file, "utf8"));
const column = (name: string) => header!.indexOf(name);
const evidence: HealthEvidence[] = rows
  .filter((row) => !match || (row[column("feedbackText")] ?? "").toLowerCase().includes(match))
  .map((row, index) => ({
    id: row[column("externalSourceId")] || String(index + 1),
    company: row[column("company")] ?? "",
    occurredAt: row[column("date")] ?? "",
    arr: row[column("arr")] ? Number(row[column("arr")]) : null,
    segment: row[column("segment")] || null,
    source: row[column("source")] || null,
  }));

const health = checkEvidenceHealth(evidence, today);
console.log(`\nEvidence strength: ${health.strength.toUpperCase()}  (${health.summary})\n`);
if (health.findings.length === 0) console.log("  No warning signs found.\n");
for (const finding of health.findings) {
  console.log(`  ${finding.level === "caution" ? "!" : "·"} ${finding.title}`);
  console.log(`    ${finding.detail}\n`);
}
console.log("These checks use no AI model and cost nothing to run.");
