import { randomUUID } from "node:crypto";
import cors from "cors";
import cookieParser from "cookie-parser";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import multer from "multer";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { config } from "./config.js";
import {
  ACCESS_COOKIE,
  ACCESS_TOKEN_SECONDS,
  AuthError,
  authenticateRequest,
  loginUser,
  REFRESH_COOKIE,
  revokeCurrentSession,
  refreshTokenMaxAge,
  registerUser,
  revokeRefreshToken,
  rotateRefreshToken,
} from "./auth.js";
import type { ChunkRecord, DocumentRecord } from "./documents.js";
import { getDatabase } from "./db.js";
import { chunkText } from "./services/chunkText.js";
import {
  isConversationalMessage,
  isDocumentWalkthroughRequest,
  requestsSources,
} from "./services/chatIntent.js";
import { extractDocumentText } from "./services/documentText.js";
import { embedDocuments, embedQuestion, generateAnswer } from "./services/gemini.js";
import { checkVectorIndex, searchSimilarChunks } from "./services/vectorSearch.js";

class HttpError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const allowedTypes: Record<string, string[]> = {
  ".pdf": ["application/pdf", "application/octet-stream"],
  ".docx": [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/octet-stream",
  ],
  ".txt": ["text/plain", "application/octet-stream"],
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
  fileFilter: (_request, file, callback) => {
    const extension = file.originalname.toLowerCase().slice(file.originalname.lastIndexOf("."));
    const acceptedMimes = allowedTypes[extension];
    if (!acceptedMimes || !acceptedMimes.includes(file.mimetype)) {
      callback(new HttpError("Upload a PDF, DOCX, or TXT file.", 400));
      return;
    }
    callback(null, true);
  },
});

const chatSchema = z.object({
  question: z.string().trim().min(1).max(2000),
});

const registerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

const allowedOrigins = new Set([config.CLIENT_ORIGIN]);
const configuredOrigin = new URL(config.CLIENT_ORIGIN);
if (configuredOrigin.hostname === "localhost" || configuredOrigin.hostname === "127.0.0.1") {
  const alternateHost = configuredOrigin.hostname === "localhost" ? "127.0.0.1" : "localhost";
  configuredOrigin.hostname = alternateHost;
  allowedOrigins.add(configuredOrigin.origin);
}

function isAllowedOrigin(origin: string): boolean {
  if (allowedOrigins.has(origin)) return true;
  if (process.env.NODE_ENV === "production") return false;
  try {
    const parsed = new URL(origin);
    const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    const port = Number(parsed.port);
    return parsed.protocol === "http:" && localHost && port >= 4173 && port <= 5199;
  } catch {
    return false;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown processing error.";
}

function authenticatedUserId(request: express.Request): ObjectId {
  if (!request.auth) {
    throw new AuthError("Please sign in to continue.", 401);
  }
  return request.auth.userId;
}

export function createApp(): express.Express {
  const app = express();
  app.use(helmet());
  app.use(
    cors({
      credentials: true,
      origin: (origin, callback) => {
        if (!origin || isAllowedOrigin(origin)) {
          callback(null, true);
          return;
        }
        callback(new HttpError("Origin is not allowed.", 403));
      },
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));

  const authRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: "Too many sign-in attempts. Try again in 15 minutes." },
  });

  const requireTrustedOrigin: express.RequestHandler = (request, _response, next) => {
    const origin = request.get("origin");
    if (!origin || !isAllowedOrigin(origin)) {
      next(new HttpError("Request origin is not allowed.", 403));
      return;
    }
    next();
  };

  const requireAuth: express.RequestHandler = (request, _response, next) => {
    void authenticateRequest(request)
      .then((auth) => {
        request.auth = auth;
        next();
      })
      .catch(next);
  };

  function setAuthCookies(
    response: express.Response,
    tokens: Awaited<ReturnType<typeof registerUser>>,
  ): void {
    const secure = config.AUTH_COOKIE_SECURE === "true";
    const sameSite = secure ? "none" : "lax";
    response.cookie(ACCESS_COOKIE, tokens.accessToken, {
      httpOnly: true,
      secure,
      sameSite,
      path: "/",
      maxAge: ACCESS_TOKEN_SECONDS * 1000,
    });
    response.cookie(REFRESH_COOKIE, tokens.refreshToken, {
      httpOnly: true,
      secure,
      sameSite,
      path: "/api/auth",
      maxAge: refreshTokenMaxAge(),
    });
  }

  app.post("/api/auth/register", authRateLimit, requireTrustedOrigin, async (request, response) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError("Enter your name, a valid email, and a password of at least 12 characters.", 400);
    }
    const tokens = await registerUser(
      parsed.data.name,
      parsed.data.email,
      parsed.data.password,
    );
    setAuthCookies(response, tokens);
    response.status(201).json({ user: tokens.user });
  });

  app.post("/api/auth/login", authRateLimit, requireTrustedOrigin, async (request, response) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError("Enter a valid email and password.", 400);
    }
    const tokens = await loginUser(parsed.data.email, parsed.data.password);
    setAuthCookies(response, tokens);
    response.json({ user: tokens.user });
  });

  app.post("/api/auth/refresh", authRateLimit, requireTrustedOrigin, async (request, response) => {
    const refreshToken: unknown = request.cookies?.[REFRESH_COOKIE];
    if (typeof refreshToken !== "string") {
      throw new AuthError("Your session has expired. Please sign in again.", 401);
    }
    const tokens = await rotateRefreshToken(refreshToken);
    setAuthCookies(response, tokens);
    response.json({ user: tokens.user });
  });

  app.post("/api/auth/logout", requireTrustedOrigin, async (request, response) => {
    await revokeRefreshToken(request.cookies?.[REFRESH_COOKIE]);
    await revokeCurrentSession(request);
    response.clearCookie(ACCESS_COOKIE, {
      httpOnly: true,
      secure: config.AUTH_COOKIE_SECURE === "true",
      sameSite: config.AUTH_COOKIE_SECURE === "true" ? "none" : "lax",
      path: "/",
    });
    response.clearCookie(REFRESH_COOKIE, {
      httpOnly: true,
      secure: config.AUTH_COOKIE_SECURE === "true",
      sameSite: config.AUTH_COOKIE_SECURE === "true" ? "none" : "lax",
      path: "/api/auth",
    });
    response.status(204).end();
  });

  app.get("/api/auth/me", async (request, response) => {
    try {
      const auth = await authenticateRequest(request);
      response.json({ user: auth.user });
    } catch (error) {
      if (!(error instanceof AuthError) || error.statusCode !== 401) throw error;
      const refreshToken: unknown = request.cookies?.[REFRESH_COOKIE];
      if (typeof refreshToken !== "string") {
        response.json({ user: null });
        return;
      }
      try {
        const tokens = await rotateRefreshToken(refreshToken);
        setAuthCookies(response, tokens);
        response.json({ user: tokens.user });
      } catch (refreshError) {
        if (!(refreshError instanceof AuthError) || refreshError.statusCode !== 401) {
          throw refreshError;
        }
        response.json({ user: null });
      }
    }
  });

  app.get("/api/health", async (_request, response) => {
    const vectorSearch = await checkVectorIndex();
    response.json({
      status: "ok",
      database: "connected",
      vectorSearch,
      models: {
        generation: config.GEMINI_MODEL,
        embedding: config.GEMINI_EMBEDDING_MODEL,
        dimensions: config.EMBEDDING_DIMENSIONS,
      },
      maxUploadMb: config.MAX_UPLOAD_MB,
    });
  });

  app.get("/api/documents", requireAuth, async (request, response) => {
    const documents = await getDatabase()
      .collection<DocumentRecord>("documents")
      .find(
        { ownerId: authenticatedUserId(request) },
        { projection: { name: 1, mimeType: 1, size: 1, status: 1, chunkCount: 1, error: 1, createdAt: 1, updatedAt: 1 } },
      )
      .sort({ createdAt: -1 })
      .toArray();
    response.json({ documents });
  });

  app.post("/api/documents", requireTrustedOrigin, requireAuth, upload.single("file"), async (request, response) => {
    if (!request.file) {
      throw new HttpError("Choose a document to upload.", 400);
    }

    const database = getDatabase();
    const now = new Date();
    const record: DocumentRecord = {
      _id: new ObjectId(),
      ownerId: authenticatedUserId(request),
      name: request.file.originalname,
      mimeType: request.file.mimetype,
      size: request.file.size,
      status: "processing",
      chunkCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await database.collection<DocumentRecord>("documents").insertOne(record);

    try {
      const text = await extractDocumentText(record.name, request.file.buffer);
      const chunks = chunkText(text, config.CHUNK_SIZE, config.CHUNK_OVERLAP);
      if (chunks.length === 0) {
        throw new Error("This document contains no readable text.");
      }

      const embeddings = await embedDocuments(chunks, record.name);
      const chunkRecords: ChunkRecord[] = chunks.map((chunk, index) => ({
        ownerId: record.ownerId,
        documentId: record._id,
        documentName: record.name,
        chunkIndex: index,
        text: chunk,
        embedding: embeddings[index],
        createdAt: now,
      }));
      await database.collection<ChunkRecord>("chunks").insertMany(chunkRecords);
      await database.collection<DocumentRecord>("documents").updateOne(
        { _id: record._id },
        { $set: { status: "ready", chunkCount: chunks.length, updatedAt: new Date() } },
      );

      response.status(201).json({
        document: { ...record, status: "ready", chunkCount: chunks.length },
      });
    } catch (error) {
      await database.collection<ChunkRecord>("chunks").deleteMany({ documentId: record._id });
      await database.collection<DocumentRecord>("documents").updateOne(
        { _id: record._id },
        {
          $set: {
            status: "error",
            error: errorMessage(error).slice(0, 500),
            updatedAt: new Date(),
          },
        },
      );
      throw new HttpError(`Document processing failed: ${errorMessage(error)}`, 422);
    }
  });

  app.delete("/api/documents/:id", requireTrustedOrigin, requireAuth, async (request, response) => {
    const id = request.params.id;
    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      throw new HttpError("Invalid document ID.", 400);
    }
    const documentId = new ObjectId(id);
    const documents = getDatabase().collection<DocumentRecord>("documents");
    await getDatabase()
      .collection<ChunkRecord>("chunks")
      .deleteMany({ documentId, ownerId: authenticatedUserId(request) });
    const result = await documents.deleteOne({
      _id: documentId,
      ownerId: authenticatedUserId(request),
    });
    if (!result.deletedCount) {
      throw new HttpError("Document not found.", 404);
    }
    response.status(204).end();
  });

  app.post("/api/chat", requireTrustedOrigin, requireAuth, async (request, response) => {
    const parsed = chatSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError("Enter a question of up to 2,000 characters.", 400);
    }

    if (isConversationalMessage(parsed.data.question)) {
      response.json({
        answer: "Hi! I can help with your documents or general questions. What would you like to know?",
        sources: [],
        requestId: randomUUID(),
      });
      return;
    }

    const readyDocuments = await getDatabase()
      .collection<DocumentRecord>("documents")
      .countDocuments({ ownerId: authenticatedUserId(request), status: "ready" });
    let results: Awaited<ReturnType<typeof searchSimilarChunks>> = [];
    let documentContextUnavailable = false;
    if (readyDocuments > 0) {
      const indexStatus = await checkVectorIndex();
      if (indexStatus.status === "ready") {
        const queryVector = await embedQuestion(parsed.data.question);
        results = await searchSimilarChunks(queryVector, authenticatedUserId(request), 5);
      } else {
        documentContextUnavailable = true;
      }
    }

    const walkthrough = isDocumentWalkthroughRequest(parsed.data.question);
    let answerResults = results;
    let walkthroughTruncated = false;
    if (walkthrough && results.length > 0) {
      const selectedDocumentId = results[0].documentId;
      const documentChunks = await getDatabase()
        .collection<ChunkRecord>("chunks")
        .find({
          ownerId: authenticatedUserId(request),
          documentId: selectedDocumentId,
        })
        .sort({ chunkIndex: 1 })
        .limit(41)
        .toArray();
      if (documentChunks.length > 0) {
        walkthroughTruncated = documentChunks.length > 40;
        answerResults = documentChunks.slice(0, 40).map((chunk) => ({ ...chunk, score: 1 }));
      }
    }

    const groupedResults = new Map<string, typeof answerResults>();
    for (const result of answerResults) {
      const documentId = result.documentId.toHexString();
      const matchingResults = groupedResults.get(documentId);
      if (matchingResults) matchingResults.push(result);
      else groupedResults.set(documentId, [result]);
    }

    const answerContext = [...groupedResults.values()].map((documentResults) => ({
      source: documentResults[0].documentName,
      chunkIndex: documentResults[0].chunkIndex,
      text: documentResults
        .map((result) => result.text)
        .join("\n\n"),
    }));
    const answer = await generateAnswer(
      parsed.data.question,
      answerContext,
      walkthrough,
      walkthroughTruncated,
      documentContextUnavailable,
    );
    const sources = requestsSources(parsed.data.question)
      ? [...groupedResults.values()].map((documentResults, index) => ({
          reference: index + 1,
          documentId: documentResults[0].documentId.toHexString(),
          documentName: documentResults[0].documentName,
          chunkIndex: documentResults[0].chunkIndex,
          score: Math.max(...documentResults.map((result) => result.score)),
          excerpt: documentResults.map((result) => result.text).join("\n\n"),
        }))
      : [];

    response.json({ answer, sources, requestId: randomUUID() });
  });

  app.use((
    error: unknown,
    _request: express.Request,
    response: express.Response,
    _next: express.NextFunction,
  ) => {
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      response.status(413).json({
        error: `File exceeds the ${config.MAX_UPLOAD_MB} MB upload limit.`,
      });
      return;
    }
    if (error instanceof HttpError || error instanceof AuthError) {
      response.status(error.statusCode).json({ error: error.message });
      return;
    }

    console.error("Unhandled API error:", error);
    response.status(500).json({ error: "An unexpected server error occurred." });
  });

  return app;
}
