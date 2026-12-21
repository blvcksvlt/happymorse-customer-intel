// "Ask Happy Morse to change it" is for changes to a document's content. Requests to do something with
// the document (send it to Jira, download it) are actions, not edits, and a model answer that talks
// about itself instead of returning the document is not a new version.

const actionVerb = /\b(add|send|push|put|attach|post|move|sync|upload|create|file|share|update|export|download|save)\b/i;
const destination = /\b(jira|[A-Z][A-Z0-9_]+-\d+|ticket|issue|board|backlog|pdf|word|docx|file)\b/i;
const contentWords = /\b(section|table|paragraph|sentence|bullet|heading|metric|requirement|goal|risk|question|wording|tone|summary|shorter|longer)\b/i;

const fileWord = /\b(pdf|word|docx|file|files|attachment|attachments)\b/i;
const jiraWord = /\b(jira|[A-Z][A-Z0-9_]+-\d+|ticket|issue|epic|story)\b/i;

/** True when a request asks for a PDF, Word or other file on a Jira issue. Happy Morse adds documents to Jira as text instead. */
export function asksForJiraFile(request: string) {
  return fileWord.test(request) && jiraWord.test(request) && /\b(attach|attached|attaching|add|send|upload|put|as)\b/i.test(request);
}

/** What Happy Morse says when asked to put a file on a Jira issue. */
export const jiraFileReply = "Happy Morse doesn’t attach files to Jira. It adds documents to the issue as formatted text, so they can be read and searched right in Jira.";

/** The action a request asks for instead of an edit, or null when it is a content change. */
export function revisionAction(instruction: string): "jira-file" | "jira" | "pdf" | "doc" | null {
  const text = instruction.trim();
  if (!actionVerb.test(text) || !destination.test(text) || contentWords.test(text)) return null;
  if (asksForJiraFile(text)) return "jira-file";
  if (/\bpdf\b/i.test(text)) return "pdf";
  if (/\b(word|docx)\b/i.test(text)) return "doc";
  if (/\b(jira|[A-Z][A-Z0-9_]+-\d+|ticket|issue|board|backlog)\b/i.test(text)) return "jira";
  return null;
}

// Openings that mean the model wrote about itself or the request instead of the document.
const selfTalk = /^(?:>\s*)?(?:\*\*)?(?:i\b|i['’]m\b|i am\b|i can(?:not|['’]t)\b|i don['’]t\b|as an ai\b|sorry\b|unfortunately\b|no (?:jira )?issue was\b|here(?:['’]s| is) the (?:revised|updated)\b|note:)/i;

/** Why a revised document must not be saved, or null when it is a real new version. */
export function revisionProblem(current: string, revised: string): string | null {
  const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
  if (normalize(current) === normalize(revised)) return "That request doesn’t change the document, so no new version was saved.";
  const firstText = revised.split("\n").map((line) => line.trim()).find((line) => line && !line.startsWith("#") && !/^[-*_]{3,}$/.test(line));
  if (firstText && selfTalk.test(firstText)) return "Happy Morse couldn’t apply that as a change to the document, so no new version was saved. Ask for a change to the text, such as a new section or different wording.";
  return null;
}
