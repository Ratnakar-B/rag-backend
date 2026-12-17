# RAG Pipeline API (Backend)

## What this project does

The backend is a TypeScript and Express API for RAG Pipeline, a document-grounded Q&A app. It manages user accounts and sessions, document uploads, text extraction, chat, and communication with MongoDB Atlas and the Gemini API. User-owned documents and search results are kept scoped to the signed-in user.

## How it works

1. A signed-in user uploads a PDF, DOCX, or UTF-8 TXT file.
2. The API extracts its text, splits it into overlapping chunks, requests Gemini embeddings, and stores the document, chunks, and vectors in MongoDB.
3. When the user asks a question, the API embeds the question and searches the Atlas Vector Search index for relevant chunks belonging to that user.
4. Gemini generates a response using the retrieved excerpts when available. The API returns the answer and source information to the frontend.

Image-only/scanned PDFs are not OCR processed.

## Requirements

- Node.js 20 or newer
- MongoDB Atlas, with a database user that can read/write the database and inspect Search indexes
- A Gemini API key
- An Atlas Vector Search index configured as described below

## Configure and run

From a terminal in this `server` directory:

```powershell
npm install
Copy-Item .env.example .env
```

Edit `.env` and set at least `MONGODB_URI`, `GEMINI_API_KEY`, and `AUTH_JWT_SECRET`. The JWT secret must be a private random value of at least 32 characters. For local HTTP development, use `AUTH_COOKIE_SECURE=false`; set it to `true` when the API is served over HTTPS.

Start the API:

```powershell
npm run dev
```

The API listens at `http://localhost:4000` by default. The frontend is a separate app; follow [`client/README.md`](../client/README.md) to start it.

## Environment variables

Copy [`server/.env.example`](.env.example) to `server/.env`. The backend loads that file when it starts.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `MONGODB_URI` | Yes | — | MongoDB Atlas connection string. |
| `GEMINI_API_KEY` | Yes | — | Google Gemini API key. Keep it in the backend only. |
| `AUTH_JWT_SECRET` | Yes | — | Private signing secret, at least 32 characters. |
| `PORT` | No | `4000` | Port for the API server. |
| `MONGODB_DB_NAME` | No | `rag_pipeline` | MongoDB database name. |
| `AUTH_COOKIE_SECURE` | No | `false` locally; `true` in production | Whether session cookies require HTTPS. Secure cookies use `SameSite=None` for cross-origin production deployments; local HTTP cookies use `SameSite=Lax`. |
| `GEMINI_MODEL` | No | `gemini-3.6-flash` | Gemini text-generation model. |
| `GEMINI_EMBEDDING_MODEL` | No | `gemini-embedding-2` | Gemini embedding model. |
| `EMBEDDING_DIMENSIONS` | No | `768` | Embedding size; must match the Atlas index. |
| `CHUNK_SIZE` | No | `1000` | Text chunk size in characters. |
| `CHUNK_OVERLAP` | No | `150` | Overlap between chunks in characters; must be smaller than `CHUNK_SIZE`. |
| `MAX_UPLOAD_MB` | No | `10` | Maximum upload size in megabytes. |
| `VECTOR_INDEX_NAME` | No | `vector_index` | Name of the Atlas Vector Search index. |
| `CLIENT_ORIGIN` | No | `http://localhost:5173` | Frontend origin allowed to make credentialed API requests. |

Never commit `.env` or expose backend secrets in frontend variables.

## Atlas Vector Search setup

1. In Atlas, select the database named by `MONGODB_DB_NAME` (default: `rag_pipeline`) and create a `chunks` collection if it does not exist.
2. Create a Vector Search index on that collection named by `VECTOR_INDEX_NAME` (default: `vector_index`).
3. Use [`vector-index.json`](vector-index.json) as the index definition. It indexes `embedding` with 768 dimensions and cosine similarity, and `ownerId` as a filter field.
4. Wait for the index to become queryable. Check `http://localhost:4000/api/health`; vector search is ready only when the index definition and probe query pass.

If you change `EMBEDDING_DIMENSIONS`, update the index definition and re-embed stored documents.

## Checks

Run these commands from the `server` directory:

```powershell
npm run typecheck
npm test
npm run build
```
