import assert from "node:assert/strict";
import test from "node:test";
import { createPasswordCredentials, verifyPassword } from "./auth.js";
import type { UserRecord } from "./documents.js";
import { ObjectId } from "mongodb";

test("password credentials use a salted hash and verify the original password", async () => {
  const password = "correct horse battery staple";
  const credentials = await createPasswordCredentials(password);
  const user: UserRecord = {
    _id: new ObjectId(),
    name: "Example User",
    email: "example@example.test",
    ...credentials,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  assert.notEqual(credentials.passwordHash, password);
  assert.notEqual(credentials.passwordSalt, "");
  assert.equal(await verifyPassword(user, password), true);
  assert.equal(await verifyPassword(user, "incorrect password"), false);
});

test("password credentials use a unique salt for each account", async () => {
  const first = await createPasswordCredentials("same password for two accounts");
  const second = await createPasswordCredentials("same password for two accounts");

  assert.notEqual(first.passwordSalt, second.passwordSalt);
  assert.notEqual(first.passwordHash, second.passwordHash);
});
