const conversationalMessages = new Set([
  "hi",
  "hello",
  "hey",
  "hey there",
  "hi there",
  "hello there",
  "good morning",
  "good afternoon",
  "good evening",
  "how are you",
  "thanks",
  "thank you",
  "bye",
  "goodbye",
]);

const documentWalkthroughPattern =
  /\b(walk\s+(?:me\s+)?through|take\s+(?:me\s+)?through|guide\s+me\s+through|explain\s+(?:the\s+)?(?:whole\s+)?document|document\s+overview)\b/i;
const sourceRequestPattern = /\b(sources?|citations?|references?)\b/i;

export function isConversationalMessage(message: string): boolean {
  const normalized = message
    .toLowerCase()
    .trim()
    .replace(/[.!?,;:]+$/g, "")
    .replace(/\s+/g, " ");
  return conversationalMessages.has(normalized);
}

export function isDocumentWalkthroughRequest(message: string): boolean {
  return documentWalkthroughPattern.test(message);
}

export function requestsSources(message: string): boolean {
  return sourceRequestPattern.test(message);
}
