import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { ObjectId } from "mongodb";
import type { Request } from "express";
import { config } from "./config.js";
import { getDatabase } from "./db.js";
import type { SessionRecord, UserRecord } from "./documents.js";

const scrypt = promisify(scryptCallback);
const jwtKey = new TextEncoder().encode(config.AUTH_JWT_SECRET);
const loadJose = new Function("return import('jose')") as () => Promise<typeof import("jose")>;
export const ACCESS_TOKEN_SECONDS = 15 * 60;
const REFRESH_TOKEN_DAYS = 7;

export const ACCESS_COOKIE = "rag_access";
export const REFRESH_COOKIE = "rag_refresh";

export interface PublicUser {
  id: string;
  name: string;
  email: string;
}

export interface AuthTokens {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: { user: PublicUser; userId: ObjectId };
    }
  }
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

function toPublicUser(user: UserRecord): PublicUser {
  return { id: user._id.toHexString(), name: user.name, email: user.email };
}

function digestToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function tokenMatches(candidate: string, storedHash: string): boolean {
  const candidateHash = Buffer.from(digestToken(candidate), "hex");
  const expectedHash = Buffer.from(storedHash, "hex");
  return candidateHash.length === expectedHash.length && timingSafeEqual(candidateHash, expectedHash);
}

async function hashPassword(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(
      password,
      salt,
      64,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, derivedKey) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

export async function createPasswordCredentials(
  password: string,
): Promise<{ passwordHash: string; passwordSalt: string }> {
  const salt = randomBytes(16);
  const hash = await hashPassword(password, salt);
  return {
    passwordHash: hash.toString("hex"),
    passwordSalt: salt.toString("hex"),
  };
}

export async function verifyPassword(user: UserRecord, password: string): Promise<boolean> {
  const salt = Buffer.from(user.passwordSalt, "hex");
  const expected = Buffer.from(user.passwordHash, "hex");
  const actual = await hashPassword(password, salt);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

async function createAccessToken(userId: ObjectId, sessionId: ObjectId): Promise<string> {
  const { SignJWT } = await loadJose();
  return new SignJWT({ sid: sessionId.toHexString() })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(userId.toHexString())
    .setIssuer("rag-pipeline")
    .setAudience("rag-pipeline-client")
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_SECONDS}s`)
    .sign(jwtKey);
}

async function createSession(user: UserRecord): Promise<AuthTokens> {
  const now = new Date();
  const sessionId = new ObjectId();
  const refreshToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000);
  const session: SessionRecord = {
    _id: sessionId,
    userId: user._id,
    refreshTokenHash: digestToken(refreshToken),
    expiresAt,
    createdAt: now,
    updatedAt: now,
  };
  await getDatabase().collection<SessionRecord>("sessions").insertOne(session);

  return {
    user: toPublicUser(user),
    accessToken: await createAccessToken(user._id, sessionId),
    refreshToken,
  };
}

export async function registerUser(
  name: string,
  email: string,
  password: string,
): Promise<AuthTokens> {
  const users = getDatabase().collection<UserRecord>("users");
  const normalizedEmail = email.trim().toLowerCase();
  if (await users.findOne({ email: normalizedEmail }, { projection: { _id: 1 } })) {
    throw new AuthError("An account with this email already exists.", 409);
  }

  const now = new Date();
  const credentials = await createPasswordCredentials(password);
  const user: UserRecord = {
    _id: new ObjectId(),
    name: name.trim(),
    email: normalizedEmail,
    ...credentials,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await users.insertOne(user);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    ) {
      throw new AuthError("An account with this email already exists.", 409);
    }
    throw error;
  }

  try {
    return await createSession(user);
  } catch (error) {
    await users.deleteOne({ _id: user._id });
    throw error;
  }
}

export async function loginUser(email: string, password: string): Promise<AuthTokens> {
  const user = await getDatabase()
    .collection<UserRecord>("users")
    .findOne({ email: email.trim().toLowerCase() });

  const passwordMatches = user
    ? await verifyPassword(user, password)
    : await hashPassword(password, Buffer.alloc(16, 0)).then(() => false);
  if (!user || !passwordMatches) {
    throw new AuthError("Invalid email or password.", 401);
  }

  return createSession(user);
}

export async function rotateRefreshToken(token: string): Promise<AuthTokens> {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
    throw new AuthError("Your session has expired. Please sign in again.", 401);
  }

  const sessions = getDatabase().collection<SessionRecord>("sessions");
  const storedHash = digestToken(token);
  const session = await sessions.findOne({
    refreshTokenHash: storedHash,
    expiresAt: { $gt: new Date() },
  });
  if (!session || !tokenMatches(token, session.refreshTokenHash)) {
    throw new AuthError("Your session has expired. Please sign in again.", 401);
  }

  const user = await getDatabase()
    .collection<UserRecord>("users")
    .findOne({ _id: session.userId });
  if (!user) {
    await sessions.deleteOne({ _id: session._id });
    throw new AuthError("Your session is no longer valid. Please sign in again.", 401);
  }

  const nextRefreshToken = randomBytes(32).toString("base64url");
  const now = new Date();
  const nextExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000);
  const rotation = await sessions.updateOne(
    { _id: session._id, refreshTokenHash: storedHash, expiresAt: { $gt: now } },
    {
      $set: {
        refreshTokenHash: digestToken(nextRefreshToken),
        expiresAt: nextExpiresAt,
        updatedAt: now,
      },
    },
  );
  if (rotation.modifiedCount !== 1) {
    throw new AuthError("This session was already refreshed. Please sign in again.", 401);
  }

  return {
    user: toPublicUser(user),
    accessToken: await createAccessToken(user._id, session._id),
    refreshToken: nextRefreshToken,
  };
}

export async function authenticateRequest(
  request: Request,
): Promise<{ user: PublicUser; userId: ObjectId }> {
  const token: unknown = request.cookies?.[ACCESS_COOKIE];
  if (typeof token !== "string" || token.length > 4096) {
    throw new AuthError("Please sign in to continue.", 401);
  }

  try {
    const { jwtVerify } = await loadJose();
    const { payload } = await jwtVerify(token, jwtKey, {
      algorithms: ["HS256"],
      issuer: "rag-pipeline",
      audience: "rag-pipeline-client",
    });
    if (
      typeof payload.sub !== "string" ||
      !ObjectId.isValid(payload.sub) ||
      typeof payload.sid !== "string" ||
      !ObjectId.isValid(payload.sid)
    ) {
      throw new AuthError("Your session is invalid. Please sign in again.", 401);
    }

    const sessionId = new ObjectId(payload.sid);
    const userId = new ObjectId(payload.sub);
    const session = await getDatabase().collection<SessionRecord>("sessions").findOne({
      _id: sessionId,
      userId,
      expiresAt: { $gt: new Date() },
    });
    if (!session) {
      throw new AuthError("Your session has expired. Please sign in again.", 401);
    }
    const user = await getDatabase()
      .collection<UserRecord>("users")
      .findOne({ _id: userId }, { projection: { name: 1, email: 1 } });
    if (!user) {
      throw new AuthError("Your account is no longer available.", 401);
    }

    return {
      user: { id: user._id.toHexString(), name: user.name, email: user.email },
      userId,
    };
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new AuthError("Your session has expired. Please sign in again.", 401);
  }
}

export async function revokeRefreshToken(token: string | undefined): Promise<void> {
  if (!token || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return;
  await getDatabase()
    .collection<SessionRecord>("sessions")
    .deleteOne({ refreshTokenHash: digestToken(token) });
}

export async function revokeCurrentSession(request: Request): Promise<void> {
  const token: unknown = request.cookies?.[ACCESS_COOKIE];
  if (typeof token !== "string") return;
  let sessionId: ObjectId;
  try {
    const { jwtVerify } = await loadJose();
    const { payload } = await jwtVerify(token, jwtKey, {
      algorithms: ["HS256"],
      issuer: "rag-pipeline",
      audience: "rag-pipeline-client",
    });
    if (typeof payload.sid !== "string" || !ObjectId.isValid(payload.sid)) {
      return;
    }
    sessionId = new ObjectId(payload.sid);
  } catch {
    return;
  }
  await getDatabase().collection<SessionRecord>("sessions").deleteOne({ _id: sessionId });
}

export function accessTokenMaxAge(): number {
  return ACCESS_TOKEN_SECONDS * 1000;
}

export function refreshTokenMaxAge(): number {
  return REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000;
}
