import { withAdminDatabase, withTenantDatabase } from "@happymorse/database";

type StepRunner = { run: (id: string, fn: () => unknown) => unknown };

// Inngest stops a run at the first step it has not executed yet and leaves that step's promise pending
// for ever. A database transaction opened around the whole function body therefore never commits, keeps
// its pooled connection "idle in transaction", and a few such runs starve every request of a connection.
// The security context is applied inside each step instead, so every transaction finishes in the call
// that opened it.
function scopedSteps<S extends StepRunner>(step: S, scope: <T>(operation: () => Promise<T>) => Promise<T>): S {
  const run = (id: string, fn: () => unknown) => step.run(id, () => scope(async () => fn()));
  return { ...step, run } as S;
}

export function tenantSteps<S extends StepRunner>(step: S, organizationId: string): S {
  return scopedSteps(step, (operation) => withTenantDatabase(organizationId, operation));
}

export function adminSteps<S extends StepRunner>(step: S): S {
  return scopedSteps(step, withAdminDatabase);
}
