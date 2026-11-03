export function chunkText(
  text: string,
  chunkSize: number,
  overlap: number,
): string[] {
  if (chunkSize <= 0 || overlap < 0 || overlap >= chunkSize) {
    throw new Error("Chunk size must be positive and overlap must be smaller than chunk size.");
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + chunkSize, text.length);
    if (end < text.length) {
      const preferredBoundary = start + Math.floor(chunkSize * 0.75);
      const boundary = text.lastIndexOf("\n", end);
      const spaceBoundary = text.lastIndexOf(" ", end);
      const bestBoundary = Math.max(boundary, spaceBoundary);
      if (bestBoundary >= preferredBoundary) {
        end = bestBoundary;
      }
    }

    const chunk = text.slice(start, end).trim();
    if (chunk) {
      chunks.push(chunk);
    }
    if (end >= text.length) {
      break;
    }
    start = Math.max(start + 1, end - overlap);
  }

  return chunks;
}
