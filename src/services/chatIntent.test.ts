import assert from "node:assert/strict";
import test from "node:test";
import {
  isConversationalMessage,
  isDocumentWalkthroughRequest,
  requestsSources,
} from "./chatIntent.js";

test("recognizes standalone greetings and pleasantries", () => {
  for (const message of ["Hi", "Hello!", "  hey there  ", "Good morning.", "Thank you!"]) {
    assert.equal(isConversationalMessage(message), true, message);
  }
});

test("does not mistake document questions for greetings", () => {
  for (const message of ["Hi, what does the report say?", "Hello, summarize my file", "How are you calculating revenue?"]) {
    assert.equal(isConversationalMessage(message), false, message);
  }
});

test("recognizes document walkthrough requests", () => {
  for (const message of [
    "Could you please take me through the document",
    "Walk me through this report",
    "Please explain the whole document",
  ]) {
    assert.equal(isDocumentWalkthroughRequest(message), true, message);
  }
  assert.equal(isDocumentWalkthroughRequest("What are the key findings?"), false);
});

test("includes sources only when explicitly requested", () => {
  assert.equal(requestsSources("Could you take me through the document?"), false);
  assert.equal(requestsSources("Please show the sources."), true);
});
