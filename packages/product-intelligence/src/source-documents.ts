import { getDatabase, schema } from "@happymorse/database";
import { executeDieTask, feedbackExtractionSchema } from "@happymorse/die";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { ingestFeedback, type ProductActor } from "./mutations";
import { semanticContentHash } from "./semantic-index";

// Long input (support conversations, call transcripts, pasted notes) is stored once as a source document
// and split into individual pieces of feedback, each traceable back to the conversation it came from.

export type SourceDocumentInput = {
  organizationId: string;
  provider: string;
  externalId: string;
  title: string;
  url?: string | null;
  transcript: string;
  customerName: string;
  company: string;
  occurredAt: string;
  arr?: string | null;
  segment?: string | null;
  plan?: string | null;
  actor: { userId: string; name: string };
};

export async function upsertSourceDocument(input: SourceDocumentInput) {
  const db = getDatabase();
  const contentHash = semanticContentHash(input.transcript);
  const [existing] = await db.select().from(schema.sourceDocuments).where(and(
    eq(schema.sourceDocuments.organizationId, input.organizationId),
    eq(schema.sourceDocuments.provider, input.provider),
    eq(schema.sourceDocuments.externalId, input.externalId),
  )).limit(1);
  if (existing && existing.contentHash === contentHash && ["processed", "processing"].includes(existing.status)) {
    return { documentId: existing.id, changed: false as const };
  }
  const metadata = {
    transcript: input.transcript, customerName: input.customerName, company: input.company, occurredAt: input.occurredAt,
    arr: input.arr ?? null, segment: input.segment ?? null, plan: input.plan ?? null, actor: input.actor,
    previousFeedbackIds: existing?.feedbackIds ?? [],
  };
  const [document] = await db.insert(schema.sourceDocuments).values({
    organizationId: input.organizationId, provider: input.provider, externalId: input.externalId, title: input.title,
    url: input.url ?? null, contentHash, status: "pending", metadata,
  }).onConflictDoUpdate({
    target: [schema.sourceDocuments.organizationId, schema.sourceDocuments.provider, schema.sourceDocuments.externalId],
    set: { title: input.title, url: input.url ?? null, contentHash, status: "pending", error: null, metadata, updatedAt: new Date() },
  }).returning({ id: schema.sourceDocuments.id });
  return { documentId: document!.id, changed: true as const };
}

export async function processSourceDocument(documentId: string) {
  const db = getDatabase();
  const [document] = await db.select().from(schema.sourceDocuments).where(eq(schema.sourceDocuments.id, documentId)).limit(1);
  if (!document) throw new Error("Source document was not found");
  if (document.status === "processed") return { documentId, feedback: [] };
  const metadata = document.metadata as {
    transcript: string; customerName: string; company: string; occurredAt: string; arr: string | null; segment: string | null; plan: string | null;
    actor: { userId: string; name: string }; previousFeedbackIds?: string[];
  };
  await db.update(schema.sourceDocuments).set({ status: "processing", updatedAt: new Date() }).where(eq(schema.sourceDocuments.id, documentId));
  try {
    const extraction = await executeDieTask({
      task: "feedback.extraction",
      structuredInput: { title: document.title, customer: { name: metadata.customerName, company: metadata.company }, conversation: metadata.transcript.slice(0, 60_000) },
      outputSchema: feedbackExtractionSchema,
      context: { organizationId: document.organizationId, entityType: "source_document", entityId: document.id, stage: "feedback.extraction" },
    });
    const items = extraction.output.items.filter((item) => item.isProductFeedback && item.quote.trim().length >= 3);
    const actor: ProductActor = { organizationId: document.organizationId, userId: metadata.actor.userId, name: metadata.actor.name };
    const results = [];
    for (const [index, item] of items.entries()) {
      const result = await ingestFeedback({
        feedbackText: item.quote.trim(),
        // Relayed feedback (Slack, notes) often names the actual customer; prefer it over the document default.
        customerName: item.customerName?.trim() || metadata.customerName,
        company: item.company?.trim() || metadata.company,
        source: ({ intercom: "Intercom", slack: "Slack", notion: "Notion" } as Record<string, string>)[document.provider] ?? "Conversation",
        date: metadata.occurredAt,
        customerValue: "",
        notes: [`From "${document.title ?? "conversation"}": ${item.summary}`, document.url].filter(Boolean).join("\n"),
        externalSourceId: `${document.provider}:${document.externalId}:${index + 1}`,
        arr: metadata.arr ?? "",
        segment: metadata.segment ?? "",
        plan: metadata.plan ?? "",
      }, actor, document.provider === "manual" ? "conversation" : document.provider);
      await db.update(schema.feedback).set({ sourceDocumentId: document.id }).where(eq(schema.feedback.id, result.feedbackId));
      results.push(result);
    }
    const feedbackIds = results.map((result) => result.feedbackId);
    // Items the conversation no longer contains (after an edit) are retired, not left as stale duplicates.
    const retired = (metadata.previousFeedbackIds ?? []).filter((id) => !feedbackIds.includes(id));
    if (retired.length) {
      await db.update(schema.feedback).set({ deletedAt: new Date(), updatedAt: new Date() }).where(and(
        eq(schema.feedback.organizationId, document.organizationId), inArray(schema.feedback.id, retired), isNull(schema.feedback.deletedAt),
      ));
    }
    await db.update(schema.sourceDocuments).set({ status: "processed", feedbackIds, processedAt: new Date(), error: null, updatedAt: new Date() })
      .where(eq(schema.sourceDocuments.id, documentId));
    return { documentId, feedback: results.map((result) => ({ ...result, organizationId: document.organizationId })) };
  } catch (error) {
    await db.update(schema.sourceDocuments).set({ status: "failed", error: error instanceof Error ? error.message.slice(0, 2_000) : "Extraction failed", updatedAt: new Date() })
      .where(eq(schema.sourceDocuments.id, documentId));
    throw error;
  }
}

// Manual entry of a long conversation or transcript: stored as a source document and split.
export async function createConversationFeedback(input: { title: string; transcript: string; customerName: string; company: string; date: string; arr?: string; segment?: string; plan?: string }, actor: ProductActor) {
  return upsertSourceDocument({
    organizationId: actor.organizationId, provider: "manual", externalId: semanticContentHash(`${input.company}|${input.date}|${input.transcript}`).slice(0, 32),
    title: input.title || `Conversation with ${input.company}`, transcript: input.transcript, customerName: input.customerName, company: input.company,
    occurredAt: input.date, arr: input.arr ?? null, segment: input.segment ?? null, plan: input.plan ?? null, actor: { userId: actor.userId, name: actor.name },
  });
}
