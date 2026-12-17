import { createApp } from "./app.js";
import { config } from "./config.js";
import { closeDatabase, connectToDatabase } from "./db.js";

async function start(): Promise<void> {
  await connectToDatabase();
  console.log(`MongoDB connected to database "${config.MONGODB_DB_NAME}"`);
  const app = createApp();
  const server = app.listen(config.PORT, () => {
    console.log(`RAG API listening on http://localhost:${config.PORT}`);
  });

  const shutdown = (): void => {
    server.close(() => {
      void closeDatabase().then(() => process.exit(0));
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

start().catch((error: unknown) => {
  console.error("Failed to start the RAG API:", error);
  process.exitCode = 1;
});
