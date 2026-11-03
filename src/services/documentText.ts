import mammoth from "mammoth";
import pdf from "pdf-parse";

export async function extractDocumentText(
  fileName: string,
  buffer: Buffer,
): Promise<string> {
  const extension = fileName.toLowerCase().split(".").pop();
  let text: string;

  if (extension === "pdf") {
    const parsed = await pdf(buffer);
    text = parsed.text;
  } else if (extension === "docx") {
    const parsed = await mammoth.extractRawText({ buffer });
    text = parsed.value;
  } else if (extension === "txt") {
    text = buffer.toString("utf8");
  } else {
    throw new Error("Unsupported document type. Upload a PDF, DOCX, or TXT file.");
  }

  const normalized = text.replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) {
    throw new Error("This document contains no readable text.");
  }

  return normalized;
}
