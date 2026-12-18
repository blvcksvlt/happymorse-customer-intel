import { getDatabase, schema } from "@happymorse/database";
import { and, eq, sql } from "drizzle-orm";

// Bookkeeping for Jira work Happy Morse knows about: work created from a problem is linked to it, and
// the delivery status of tracked tickets follows Jira.

// Work created from a problem becomes existing work linked to that problem, so future customer reports
// about it are filed there instead of creating a duplicate problem.
export async function linkWorkToOpportunity(input: { organizationId: string; opportunityId: string; contextItemId: string }) {
  await getDatabase().insert(schema.opportunityProductContext).values({
    organizationId: input.organizationId, opportunityId: input.opportunityId, contextItemId: input.contextItemId, relationship: "delivers",
  }).onConflictDoNothing();
}

export type ExternalStateType = "unstarted" | "started" | "completed" | "canceled" | "deleted";

// Keeps the delivery status of tickets Happy Morse created in step with the tool, so a problem shows
// whether its work is in progress, done, or was cancelled. Called for every issue a sync or webhook sees.
export async function recordExternalIssueState(input: { organizationId: string; provider: "jira"; externalId: string; name: string; type: ExternalStateType }) {
  await getDatabase().update(schema.externalPublications).set({
    metadata: sql`${schema.externalPublications.metadata} || ${JSON.stringify({ state: { name: input.name, type: input.type }, stateUpdatedAt: new Date().toISOString() })}::jsonb`,
    updatedAt: new Date(),
  }).where(and(
    eq(schema.externalPublications.organizationId, input.organizationId),
    eq(schema.externalPublications.provider, input.provider),
    eq(schema.externalPublications.externalId, input.externalId),
    // Only rows whose state actually changed are rewritten.
    sql`(${schema.externalPublications.metadata}->'state'->>'type') IS DISTINCT FROM ${input.type} OR (${schema.externalPublications.metadata}->'state'->>'name') IS DISTINCT FROM ${input.name}`,
  ));
}
