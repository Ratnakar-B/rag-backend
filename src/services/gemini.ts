import { GoogleGenAI } from "@google/genai";
import { config } from "../config.js";

const gemini = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });
const EMBEDDING_BATCH_SIZE = 50;

export async function embedDocuments(
  chunks: string[],
  documentName: string,
): Promise<number[][]> {
  const vectors: number[][] = [];

  for (let offset = 0; offset < chunks.length; offset += EMBEDDING_BATCH_SIZE) {
    const batch = chunks.slice(offset, offset + EMBEDDING_BATCH_SIZE);
    const contents = batch.map((text) => ({
      role: "user",
      parts: [{ text: `title: ${documentName} | text: ${text}` }],
    }));
    const response = await gemini.models.embedContent({
      model: config.GEMINI_EMBEDDING_MODEL,
      contents,
      config: { outputDimensionality: config.EMBEDDING_DIMENSIONS },
    });

    const embeddings = response.embeddings;
    if (!embeddings || embeddings.length !== batch.length) {
      throw new Error("Gemini returned an incomplete set of document embeddings.");
    }

    for (const embedding of embeddings) {
      const values = embedding.values;
      if (!values || values.length !== config.EMBEDDING_DIMENSIONS) {
        throw new Error(
          `Gemini returned an embedding with an unexpected dimension; expected ${config.EMBEDDING_DIMENSIONS}.`,
        );
      }
      vectors.push(values);
    }
  }

  return vectors;
}

export async function embedQuestion(question: string): Promise<number[]> {
  const response = await gemini.models.embedContent({
    model: config.GEMINI_EMBEDDING_MODEL,
    contents: `task: question answering | query: ${question}`,
    config: { outputDimensionality: config.EMBEDDING_DIMENSIONS },
  });
  const values = response.embeddings?.[0]?.values;

  if (!values || values.length !== config.EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Gemini returned an embedding with an unexpected dimension; expected ${config.EMBEDDING_DIMENSIONS}.`,
    );
  }

  return values;
}

export async function generateAnswer(
  question: string,
  context: Array<{ source: string; chunkIndex: number; text: string }>,
  walkthrough = false,
  contextTruncated = false,
  documentContextUnavailable = false,
): Promise<string> {
  const sourceText = context
    .map(
      (item, index) =>
        `[${index + 1}] ${item.source}, chunk ${item.chunkIndex + 1}\n${item.text}`,
    )
    .join("\n\n");
  const response = await gemini.models.generateContent({
    model: config.GEMINI_MODEL,
    contents: [
      "You are a helpful AI assistant. Answer the user's question whether it is about the supplied documents or another topic. " +
        "When document excerpts are relevant, prioritize them and do not invent facts about the documents. " +
        "If the excerpts do not contain enough information, say so briefly, then answer from general knowledge when possible and clearly label that part as general information. " +
        "If the question is unrelated to the excerpts, answer it directly using general knowledge. " +
        (documentContextUnavailable
          ? "Document search is currently unavailable, so do not imply you reviewed the user's files; answer from general knowledge and mention this limitation only if it matters to the question.\n\n"
          : "") +
        "Do not add citations, source labels, or filenames unless the user explicitly asks for sources. " +
        (walkthrough && context.length > 0
          ? "The user wants a guided walkthrough. Start with the document's purpose, then explain its main ideas in document order using clear, numbered sections, and finish with key takeaways. Do not invent section titles or claim the excerpts are complete if they are truncated. " +
            (contextTruncated
              ? "Only the first part of the document is available, so clearly tell the user this walkthrough covers only the beginning.\n\n"
              : "\n\n")
          : walkthrough
            ? "The user wants a document walkthrough, but no document excerpts are available. Do not pretend to have read a document. Briefly explain that you need an uploaded document or a successful document search to provide its walkthrough.\n\n"
          : "\n\n") +
        `Document excerpts:\n${sourceText || "(No relevant document excerpts were found.)"}\n\nQuestion: ${question}`,
    ],
  });
  const answer = response.text?.trim();

  if (!answer) {
    throw new Error("Gemini returned an empty answer.");
  }

  return answer;
}
