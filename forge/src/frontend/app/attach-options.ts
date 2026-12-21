import { deliveryDocuments, type ArtifactView } from "../../shared/contracts";

// Which document, and which version of it, Create Jira work plans from and adds to the top issue’s description.

export const noDocument = "none";
export const documentValue = (id: string, version: number) => `${id}:${version}`;
export function parseDocumentValue(value: string) {
  const [id, version] = value.split(":");
  return id && Number(version) > 0 ? { id, version: Number(version) } : null;
}

/** The problem's product documents, every version newest first, starting on the one the PM came from. */
export function documentChoices(artifacts: ArtifactView[], entityType: "opportunity" | "artifact", entityId: string) {
  const source = entityType === "artifact" ? artifacts.find((item) => item.id === entityId) : undefined;
  const opportunityId = source?.opportunityId ?? entityId;
  const documents = artifacts
    .filter((item) => item.opportunityId === opportunityId && (item.id === source?.id || deliveryDocuments.includes(item.type)))
    .sort((left, right) => (left.id === source?.id ? -1 : right.id === source?.id ? 1 : 0)
      || (left.type === "PRD" ? -1 : right.type === "PRD" ? 1 : 0)
      || right.updatedAt.localeCompare(left.updatedAt));
  const repeated = (type: string) => documents.filter((item) => item.type === type).length > 1;
  const options = documents.flatMap((item) => {
    const versions = [...new Set([item.currentVersion, ...(item.versions ?? []).map((version) => version.version)])].sort((left, right) => right - left);
    const name = repeated(item.type) ? `${item.type} (${item.title})` : item.type;
    return versions.map((version) => ({ label: `${name} · Version ${version}${version === item.currentVersion ? " (latest)" : ""}`, value: documentValue(item.id, version) }));
  });
  const first = documents[0];
  return {
    options: [...options, { label: "Don’t add a document", value: noDocument }],
    initial: first ? documentValue(first.id, first.currentVersion) : noDocument,
  };
}
