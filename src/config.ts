import { config as loadDotEnv } from "dotenv";
import { fileURLToPath } from "node:url";
import { z } from "zod";

loadDotEnv({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const environmentSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  MONGODB_DB_NAME: z.string().default("rag_pipeline"),
  GEMINI_API_KEY: z.string().min(1, "GEMINI_API_KEY is required"),
  AUTH_JWT_SECRET: z.string().min(32, "AUTH_JWT_SECRET must contain at least 32 characters"),
  AUTH_COOKIE_SECURE: z.enum(["true", "false"]).default(process.env.NODE_ENV === "production" ? "true" : "false"),
  GEMINI_MODEL: z.string().default("gemini-3.6-flash"),
  GEMINI_EMBEDDING_MODEL: z.string().default("gemini-embedding-2"),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(768),
  CHUNK_SIZE: z.coerce.number().int().min(100).default(1000),
  CHUNK_OVERLAP: z.coerce.number().int().min(0).default(150),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(10),
  VECTOR_INDEX_NAME: z.string().default("vector_index"),
  CLIENT_ORIGIN: z.string().url().default("http://localhost:5173"),
});

const result = environmentSchema.safeParse(process.env);

if (!result.success) {
  const details = result.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("; ");
  throw new Error(
    `Invalid environment configuration: ${details}. ` +
      "Create server\\.env from server\\.env.example and set the required credentials.",
  );
}

if (result.data.CHUNK_OVERLAP >= result.data.CHUNK_SIZE) {
  throw new Error("CHUNK_OVERLAP must be smaller than CHUNK_SIZE");
}

export const config = result.data;
