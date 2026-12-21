import { getDatabase, schema } from "@happymorse/database";
import { deliveryTicketPlanSchema, executeDieTask } from "@happymorse/die";
import { and, desc, eq } from "drizzle-orm";
import { artifactContentToMarkdown, parseMarkdown, type MarkdownInline } from "./artifact-format";
import { deliveryDocuments, type ArtifactType, type DeliveryPlan, type DeliveryPriority, type DeliveryTicket } from "./contracts";
import { formatArr } from "./customer-accounts";
import { getOpportunityEvidence } from "./mutations";

// Turns approved work into Jira work: a parent issue with focused child issues. Nothing is sent from
// here: the PM reviews the plan in Jira first.

const generalSections = /^(context|background|problem|goals?|non-?goals?|users?|personas?|success (measures|metrics)|risks?|open questions|evidence|customer evidence|summary|overview|dependencies|out of scope|assumptions)$/i;

function inlineText(parts: MarkdownInline[]) {
  return parts.map((part) => part.type === "citation" ? `[${part.text}]` : part.text).join("");
}

export async function assertDeliveryApproved(organizationId: string, entityType: "opportunity" | "artifact", entityId: string) {
  const db = getDatabase();
  if (entityType === "artifact") {
    const [artifact] = await db.select().from(schema.artifacts).where(and(eq(schema.artifacts.organizationId, organizationId), eq(schema.artifacts.id, entityId))).limit(1);
    if (!artifact) throw new Error("Document not found");
    if (!deliveryDocuments.includes(artifact.type as ArtifactType)) throw new Error("Only product documents (PRD, brief, user stories, acceptance criteria, bug report) become Jira work. Download this one as PDF or Word instead.");
    if (artifact.status !== "approved") throw new Error("Approve this document before sending it to your team's tools.");
    return { opportunityId: artifact.opportunityId };
  }
  const [decision] = await db.select().from(schema.productDecisions).where(and(eq(schema.productDecisions.organizationId, organizationId), eq(schema.productDecisions.opportunityId, entityId)))
    .orderBy(desc(schema.productDecisions.createdAt)).limit(1);
  if (decision?.decision !== "accepted") throw new Error("Commit to this problem before sending it to your team's tools.");
  return { opportunityId: entityId };
}

function priorityFor(impactScore: number, severities: string[], artifactType?: string): { priority: DeliveryPriority; reason: string } {
  if (severities.includes("critical") && (artifactType === "Bug Report" || impactScore >= 50)) return { priority: "urgent", reason: "Customers reported it as critical." };
  if (impactScore >= 80) return { priority: "urgent", reason: `Impact score ${Math.round(impactScore)} of 100.` };
  if (impactScore >= 60) return { priority: "high", reason: `Impact score ${Math.round(impactScore)} of 100.` };
  if (impactScore >= 35) return { priority: "medium", reason: `Impact score ${Math.round(impactScore)} of 100.` };
  return { priority: "low", reason: `Impact score ${Math.round(impactScore)} of 100.` };
}

// Without an AI plan, a document's own structure still yields sensible tickets: one per requirement section.
function ticketsFromDocument(markdown: string): DeliveryTicket[] {
  const blocks = parseMarkdown(markdown);
  const tickets: DeliveryTicket[] = [];
  let current: DeliveryTicket | null = null;
  for (const block of blocks) {
    if (block.type === "heading" && block.level >= 2) {
      const title = inlineText(block.inline).trim();
      current = generalSections.test(title) ? null : { key: String(tickets.length + 1), title, description: "", acceptanceCriteria: [], kind: /bug|defect/i.test(title) ? "bug" : "story" };
      if (current) tickets.push(current);
      continue;
    }
    if (!current) continue;
    if (block.type === "list") current.acceptanceCriteria.push(...block.items.map((item) => inlineText(item.inline).trim()).filter(Boolean));
    else if (block.type === "paragraph") current.description = [current.description, inlineText(block.inline)].filter(Boolean).join("\n\n");
  }
  return tickets.slice(0, 15);
}

function ticketDescription(ticket: DeliveryTicket, parentTitle: string) {
  return [
    ticket.description.trim(),
    ticket.acceptanceCriteria.length ? `## Acceptance criteria\n\n${ticket.acceptanceCriteria.map((item) => `- [ ] ${item.replace(/^\[[ x]\]\s*/i, "")}`).join("\n")}` : "",
    `_Part of: ${parentTitle}_`,
  ].filter(Boolean).join("\n\n");
}

export async function buildDeliveryPlan(input: { organizationId: string; entityType: "opportunity" | "artifact"; entityId: string; document?: { id: string; version: number } }): Promise<DeliveryPlan> {
  const { opportunityId } = await assertDeliveryApproved(input.organizationId, input.entityType, input.entityId);
  const db = getDatabase();
  const [opportunity] = await db.select().from(schema.opportunities).where(and(eq(schema.opportunities.organizationId, input.organizationId), eq(schema.opportunities.id, opportunityId))).limit(1);
  if (!opportunity) throw new Error("Problem not found");
  const evidence = await getOpportunityEvidence(input.organizationId, opportunityId);
  const artifactRows = await db.select({ artifact: schema.artifacts, version: schema.artifactVersions }).from(schema.artifacts)
    .innerJoin(schema.artifactVersions, and(eq(schema.artifactVersions.artifactId, schema.artifacts.id), eq(schema.artifactVersions.version, schema.artifacts.currentVersion)))
    .where(and(eq(schema.artifacts.organizationId, input.organizationId), eq(schema.artifacts.opportunityId, opportunityId)))
    .orderBy(desc(schema.artifacts.updatedAt));
  // A chosen version of one of the problem's documents: the plan comes from it alone, so the tickets match the file attached in Jira.
  const chosen = input.document
    ? (await db.select({ artifact: schema.artifacts, version: schema.artifactVersions }).from(schema.artifacts)
      .innerJoin(schema.artifactVersions, and(eq(schema.artifactVersions.artifactId, schema.artifacts.id), eq(schema.artifactVersions.version, input.document.version)))
      .where(and(eq(schema.artifacts.organizationId, input.organizationId), eq(schema.artifacts.opportunityId, opportunityId), eq(schema.artifacts.id, input.document.id))).limit(1))[0]
    : undefined;
  if (input.document && !chosen) throw new Error("That document version no longer exists.");
  // Only product documents become tickets; a customer email or sales talk track never does.
  const documents = (chosen ? [chosen] : input.entityType === "artifact" ? artifactRows.filter((row) => row.artifact.id === input.entityId) : artifactRows.filter((row) => deliveryDocuments.includes(row.artifact.type as ArtifactType)))
    .map((row) => ({ id: row.artifact.id, type: row.artifact.type, title: row.artifact.title, status: row.artifact.status, markdown: artifactContentToMarkdown(row.version.content, row.artifact.title) }));
  const primaryDocument = input.entityType === "artifact" || chosen
    ? documents[0]
    : documents.find((document) => document.type === "PRD" && document.status === "approved") ?? documents.find((document) => document.type === "Opportunity Brief") ?? documents[0];

  const accounts = new Map<string, { arr: number | null; currency: string | null }>();
  for (const item of evidence) accounts.set(item.accountId ?? item.company.toLowerCase(), { arr: item.arr, currency: item.currency });
  const totalArr = [...accounts.values()].reduce((sum, account) => sum + (account.arr ?? 0), 0);
  const currency = [...accounts.values()].find((account) => account.currency)?.currency ?? null;
  const topEvidence = [...evidence].sort((left, right) => (right.arr ?? 0) - (left.arr ?? 0)).slice(0, 5);
  const { priority, reason } = priorityFor(opportunity.impactScore, evidence.map((item) => item.severity ?? ""), primaryDocument?.type);

  let planner: DeliveryPlan["planner"] = "ai";
  let planned: { parentTitle: string; parentDescription: string; children: DeliveryTicket[]; openQuestions: string[] };
  try {
    const execution = await executeDieTask({
      task: "delivery.ticket_plan",
      structuredInput: {
        problem: { title: opportunity.title, statement: opportunity.problemStatement, summary: opportunity.summary },
        customerEvidence: topEvidence.map((item) => ({ company: item.company, segment: item.segment, feedback: item.feedbackText, severity: item.severity })),
        documents: documents.slice(0, 4).map((document) => ({ type: document.type, title: document.title, content: document.markdown.slice(0, 24_000) })),
      },
      outputSchema: deliveryTicketPlanSchema,
      context: { organizationId: input.organizationId, entityType: input.entityType, entityId: input.entityId, stage: "delivery.ticket_plan" },
    });
    planned = {
      parentTitle: execution.output.parent.title,
      parentDescription: execution.output.parent.description,
      children: execution.output.children.map((child, index) => ({ key: String(index + 1), ...child })),
      openQuestions: execution.output.openQuestions,
    };
  } catch {
    // No model configured or the provider is down: fall back to the document's own structure.
    planner = "document_structure";
    planned = {
      parentTitle: input.entityType === "artifact" && primaryDocument ? primaryDocument.title : opportunity.title,
      parentDescription: `## Problem\n\n${opportunity.problemStatement}\n\n${opportunity.summary}`,
      children: primaryDocument ? ticketsFromDocument(primaryDocument.markdown) : [],
      openQuestions: [],
    };
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  const evidenceSection = [
    "## Customer evidence",
    `**${accounts.size} ${accounts.size === 1 ? "company" : "companies"}${totalArr ? ` · ${formatArr(totalArr, currency)} ARR` : ""} · ${evidence.length} ${evidence.length === 1 ? "report" : "reports"}**`,
    ...topEvidence.map((item) => `> ${item.feedbackText.replace(/\s+/g, " ").slice(0, 300)}\n> — ${item.customerName}, ${item.company}${item.arr ? ` (${formatArr(item.arr, item.currency)} ARR)` : ""}`),
  ].join("\n\n");
  const parentDescription = [
    planned.parentDescription.trim(),
    evidenceSection,
    planned.openQuestions.length ? `## Open questions\n\n${planned.openQuestions.map((question) => `- ${question}`).join("\n")}` : "",
    appUrl ? `View the problem and all customer evidence in Happy Morse: ${appUrl}/home?section=Customer%20Problems&id=${opportunityId}` : "",
  ].filter(Boolean).join("\n\n");

  return {
    entityType: input.entityType,
    entityId: input.entityId,
    opportunityId,
    priority,
    priorityReason: reason,
    parent: { title: planned.parentTitle, description: parentDescription },
    children: planned.children.map((child) => ({ ...child, description: ticketDescription(child, planned.parentTitle) })),
    openQuestions: planned.openQuestions,
    document: primaryDocument
      ? { title: primaryDocument.title, markdown: `${primaryDocument.markdown}\n\n${evidenceSection}` }
      : { title: opportunity.title, markdown: `# ${opportunity.title}\n\n## Problem\n\n${opportunity.problemStatement}\n\n${opportunity.summary}\n\n${evidenceSection}` },
    planner,
  };
}
