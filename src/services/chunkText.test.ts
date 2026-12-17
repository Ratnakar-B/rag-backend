import assert from "node:assert/strict";
import test from "node:test";
import { chunkText } from "./chunkText.js";

test("splits long text into chunks with the configured overlap", () => {
  const chunks = chunkText("abcdefghijklmnopqrstuvwxyz", 10, 2);

  assert.deepEqual(chunks.map((chunk) => chunk.length), [10, 10, 10]);
  assert.equal(chunks[0].slice(-2), chunks[1].slice(0, 2));
  assert.equal(chunks[1].slice(-2), chunks[2].slice(0, 2));
});

test("prefers whitespace boundaries without exceeding the chunk size", () => {
  const text = "A paragraph with useful words that should remain readable across chunk boundaries.";
  const chunks = chunkText(text, 24, 5);

  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 24));
  assert.ok(chunks.every((chunk) => chunk.length > 0));
});

test("returns no chunks for empty input", () => {
  assert.deepEqual(chunkText("", 100, 10), []);
});

test("rejects invalid chunk settings", () => {
  assert.throws(() => chunkText("text", 10, 10), /overlap must be smaller/);
});
