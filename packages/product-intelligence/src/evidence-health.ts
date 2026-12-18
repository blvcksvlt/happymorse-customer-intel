// Evidence health: plain rules that look for the ways a customer problem can look bigger or more
// certain than it is. No model is involved, so these checks are free, instant, repeatable, and work
// offline. They never recommend a decision; they only point at what the PM should weigh.

export type HealthEvidence = {
  id: string;
  company: string;
  occurredAt: string | Date;
  arr?: number | null;
  segment?: string | null;
  source?: string | null;
  severity?: string | null;
  /** The analysis model's confidence (0–1) that it understood this report, when known. */
  confidence?: number | null;
};

export type HealthFindingId =
  | "thin_evidence"
  | "single_account"
  | "few_accounts"
  | "arr_concentration"
  | "segment_concentration"
  | "stale"
  | "burst"
  | "single_channel"
  | "low_confidence"
  | "missing_arr"
  | "lone_critical";

export type HealthFinding = {
  id: HealthFindingId;
  level: "caution" | "note";
  title: string;
  detail: string;
};

export type EvidenceHealth = {
  strength: "solid" | "mixed" | "thin";
  summary: string;
  stats: {
    reports: number;
    accounts: number;
    segments: string[];
    sources: string[];
    totalArr: number;
    newestAt: string | null;
    oldestAt: string | null;
  };
  findings: HealthFinding[];
};

export const healthThresholds = {
  minReports: 3,
  minAccounts: 3,
  arrShare: 0.6,
  segmentShare: 0.8,
  staleDays: 60,
  burstDays: 3,
  lowConfidence: 0.6,
  missingArrShare: 0.5,
} as const;

const DAY = 24 * 60 * 60 * 1000;

function time(value: string | Date) {
  const parsed = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function percent(value: number) {
  return `${Math.round(value * 100)}%`;
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function accountKey(item: HealthEvidence) {
  return item.company.trim().toLowerCase();
}

export function checkEvidenceHealth(evidence: HealthEvidence[], now: Date = new Date()): EvidenceHealth {
  const findings: HealthFinding[] = [];
  const accounts = new Map<string, { name: string; arr: number | null; segment: string | null }>();
  for (const item of evidence) {
    const key = accountKey(item);
    if (!key) continue;
    const existing = accounts.get(key);
    // An account's ARR is the largest figure reported for it, never the sum of its reports.
    const arr = item.arr ?? null;
    accounts.set(key, {
      name: existing?.name ?? item.company.trim(),
      arr: existing?.arr == null ? arr : arr == null ? existing.arr : Math.max(existing.arr, arr),
      segment: existing?.segment ?? item.segment ?? null,
    });
  }
  const accountList = [...accounts.values()];
  const totalArr = accountList.reduce((sum, account) => sum + (account.arr ?? 0), 0);
  const segments = [...new Set(accountList.map((account) => account.segment).filter((value): value is string => Boolean(value)))];
  const sources = [...new Set(evidence.map((item) => item.source?.trim()).filter((value): value is string => Boolean(value)))];
  const times = evidence.map((item) => time(item.occurredAt)).filter((value): value is number => value !== null).sort((a, b) => a - b);
  const oldest = times[0] ?? null;
  const newest = times.at(-1) ?? null;

  if (evidence.length < healthThresholds.minReports) {
    findings.push({
      id: "thin_evidence", level: "caution",
      title: `Only ${plural(evidence.length, "report")}`,
      detail: "There is very little evidence yet. A few more reports would show whether this is a pattern or a one-off.",
    });
  }

  if (accountList.length === 1) {
    findings.push({
      id: "single_account", level: "caution",
      title: "Every report comes from one customer",
      detail: `All of the evidence is from ${accountList[0]!.name}. Check whether other customers have the same problem before building for one account.`,
    });
  } else if (accountList.length > 1 && accountList.length < healthThresholds.minAccounts) {
    findings.push({
      id: "few_accounts", level: "caution",
      title: `Only ${accountList.length} customers affected`,
      detail: `The evidence comes from ${accountList.map((account) => account.name).join(" and ")}. That may not be representative of your customer base.`,
    });
  }

  if (accountList.length > 1 && totalArr > 0) {
    const top = accountList.reduce((best, account) => (account.arr ?? 0) > (best.arr ?? 0) ? account : best);
    const share = (top.arr ?? 0) / totalArr;
    if (share >= healthThresholds.arrShare) {
      findings.push({
        id: "arr_concentration", level: "caution",
        title: `${top.name} is ${percent(share)} of the revenue at stake`,
        detail: "The business case rests mostly on one account. Ask whether you would still build this if that customer left or changed its mind.",
      });
    }
  }

  const withSegment = accountList.filter((account) => account.segment);
  if (withSegment.length >= healthThresholds.minAccounts) {
    const counts = new Map<string, number>();
    for (const account of withSegment) counts.set(account.segment!, (counts.get(account.segment!) ?? 0) + 1);
    const [segment, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!;
    if (count / withSegment.length >= healthThresholds.segmentShare) {
      findings.push({
        id: "segment_concentration", level: "note",
        title: count === withSegment.length ? `Only ${segment} customers raised this` : `${percent(count / withSegment.length)} of the customers are ${segment}`,
        detail: "The solution may fit this segment and not others. Check whether that's the segment you want to serve.",
      });
    }
  }

  if (newest !== null && (now.getTime() - newest) / DAY > healthThresholds.staleDays) {
    findings.push({
      id: "stale", level: "caution",
      title: `No new reports for ${Math.floor((now.getTime() - newest) / DAY)} days`,
      detail: "The problem may already be solved, worked around, or no longer important. Confirm it still hurts before committing.",
    });
  }

  if (times.length >= healthThresholds.minReports && oldest !== null && newest !== null && (newest - oldest) / DAY <= healthThresholds.burstDays) {
    findings.push({
      id: "burst", level: "note",
      title: `All reports arrived within ${healthThresholds.burstDays} days`,
      detail: "A sudden burst can be a single incident or outage rather than a lasting need. Check whether reports continue.",
    });
  }

  if (evidence.length >= healthThresholds.minReports && sources.length === 1) {
    findings.push({
      id: "single_channel", level: "note",
      title: `Everything came through ${sources[0]}`,
      detail: "One channel can over-represent one kind of customer. Look for the same problem in other channels.",
    });
  }

  const confidences = evidence.map((item) => item.confidence).filter((value): value is number => typeof value === "number");
  if (confidences.length > 0) {
    const average = confidences.reduce((sum, value) => sum + value, 0) / confidences.length;
    if (average < healthThresholds.lowConfidence) {
      findings.push({
        id: "low_confidence", level: "caution",
        title: "The AI was unsure how to read these reports",
        detail: `Average analysis confidence is ${percent(average)}. Read the original customer words before relying on the summary.`,
      });
    }
  }

  if (accountList.length > 0) {
    const missing = accountList.filter((account) => account.arr == null).length;
    if (missing / accountList.length > healthThresholds.missingArrShare) {
      findings.push({
        id: "missing_arr", level: "note",
        title: `Revenue is unknown for ${missing} of ${plural(accountList.length, "customer")}`,
        detail: "The impact score can't weigh revenue for these accounts, so it may be too high or too low.",
      });
    }
  }

  const critical = evidence.filter((item) => item.severity === "critical");
  if (critical.length === 1 && evidence.length >= 2) {
    findings.push({
      id: "lone_critical", level: "note",
      title: "Only one report calls this critical",
      detail: `The urgency comes from ${critical[0]!.company}. The other reports describe it as less severe.`,
    });
  }

  const cautions = findings.filter((finding) => finding.level === "caution").length;
  const strength = cautions >= 2 ? "thin" : cautions === 1 || findings.length >= 3 ? "mixed" : "solid";
  const summaryParts = [
    plural(evidence.length, "report"),
    `from ${plural(accountList.length, "customer")}`,
    segments.length > 0 ? `in ${plural(segments.length, "segment")}` : null,
  ].filter(Boolean);

  return {
    strength,
    summary: summaryParts.join(" "),
    stats: {
      reports: evidence.length,
      accounts: accountList.length,
      segments,
      sources,
      totalArr,
      newestAt: newest === null ? null : new Date(newest).toISOString(),
      oldestAt: oldest === null ? null : new Date(oldest).toISOString(),
    },
    findings,
  };
}

/** A stable key for the evidence a challenge looked at, so an unchanged problem is never re-challenged. */
export function evidenceFingerprint(evidence: Pick<HealthEvidence, "id" | "occurredAt">[]) {
  const text = evidence.map((item) => `${item.id}@${time(item.occurredAt) ?? ""}`).sort().join("|");
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${evidence.length}:${hash.toString(16)}`;
}
