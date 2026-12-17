import assert from "node:assert/strict";
import test from "node:test";
import { extractDocumentText } from "./documentText.js";

test("extracts and normalizes UTF-8 text files", async () => {
  const result = await extractDocumentText(
    "notes.txt",
    Buffer.from("First line\r\nSecond line\u0000", "utf8"),
  );

  assert.equal(result, "First line\nSecond line");
});

test("rejects empty documents", async () => {
  await assert.rejects(
    extractDocumentText("empty.txt", Buffer.from(" \n\t", "utf8")),
    /contains no readable text/,
  );
});

test("rejects unsupported extensions", async () => {
  await assert.rejects(
    extractDocumentText("notes.rtf", Buffer.from("content", "utf8")),
    /Unsupported document type/,
  );
});
