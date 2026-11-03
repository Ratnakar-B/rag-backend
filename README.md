# Ragwise

A small document-grounded Q&A workspace. The React client talks to a TypeScript/Express API that extracts and chunks documents, creates Gemini embeddings, stores them in MongoDB, retrieves passages with Atlas Vector Search, and asks Gemini to answer with inline source references.

## Requirements

- Node.js 20 or newer
- A MongoDB Atlas cluster with Atlas Vector Search enabled
- A Gemini API key

## Local setup

1. Install dependencies from the project root:

   ```powershell
   npm install
   ```

2. Create the backend environment file:

   ```powershell
   Copy-Item server\.env.example server\.env
   ```

   Set `MONGODB_URI` and `GEMINI_API_KEY` in `server\.env`, and set `AUTH_JWT_SECRET` to a private random value of at least 32 characters. For example, generate one without displaying it with:

   ```powershell
   node -e "require('node:fs').appendFileSync('server/.env', '\nAUTH_JWT_SECRET=' + require('node:crypto').randomBytes(48).toString('base64url') + '\n')"
   ```

   Set `AUTH_COOKIE_SECURE=true` when serving the API over HTTPS; leave it `false` for local HTTP development. The Gemini key and JWT secret are read only by the backend. The default generation model is `gemini-3.6-flash`; embeddings use `gemini-embedding-2` with 768 dimensions.

3. Start the API and frontend:

   ```powershell
   npm run dev
   ```

   The API is at `http://localhost:4000`; Vite serves the public landing page at `http://localhost:5173` (or the next available port). Login is at `/login`, account creation at `/signup`, and the protected document workspace at `/workspace`. Local development allows Vite's loopback ports 5173–5199 for API requests.

4. Configure Atlas Vector Search before asking questions:

   - In Atlas, open the `rag_pipeline` database and `chunks` collection. The backend creates the collection on startup.
   - Create a Vector Search index named `vector_index`.
   - Import the definition from [`server/vector-index.json`](./server/vector-index.json). It indexes `embedding` with 768 dimensions and cosine similarity, plus `ownerId` as a filter field. If changing an existing index, update/rebuild it with this definition. If you change `EMBEDDING_DIMENSIONS`, update the vector definition and re-embed documents.
   - Wait for the index to become queryable. Check `http://localhost:4000/api/health`; vector search reports `ready` only after the configured index passes a probe query.

5. Upload a PDF, DOCX, or TXT file in the app. A document becomes ready after extraction, chunking, and embedding finish. Chat is enabled only when at least one document is ready and vector search is verified.

## Configuration

See [`server/.env.example`](./server/.env.example). Chunk size and overlap are measured in characters. The overlap must be smaller than the chunk size. Uploads are limited to 10 MB by default. You can optionally copy [`client/.env.example`](./client/.env.example) to `client/.env` to override the API URL.

MongoDB Atlas must allow the backend's network address and the configured database user must be able to read and write collections and inspect Search indexes. Keep `.env` files private; they are ignored by Git.

## Verification

```powershell
npm run typecheck
npm test
npm run build
```

The health endpoint checks that the Atlas Vector Search index exists, matches the configured vector dimensions, is queryable, and can execute a probe query. Actual document retrieval and Gemini answers require valid Atlas and Gemini credentials; upload and chat errors are returned to the UI rather than replaced with fallback answers.

## Supported documents and limitations

- PDF, DOCX, and UTF-8 TXT; image-only/scanned PDFs are not OCR processed.
- Accounts use scrypt-hashed passwords and short-lived JWT access tokens in HttpOnly cookies. Refresh tokens are rotated, stored only as hashes in MongoDB, and revoked on logout. The workspace and document/chat APIs require a valid session; all documents and vector retrieval are scoped to their owner. Password reset and email verification are not implemented.
- Documents uploaded before account ownership was added do not belong to a user account; upload them again after signing in to make them available in your private workspace.
- Uploaded file contents are processed in memory and stored as text passages and embeddings in MongoDB.
- Chat answers are constrained to retrieved passages and include citations; verify important claims against the source excerpts.
