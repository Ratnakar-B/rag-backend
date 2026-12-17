import { MongoClient, type Db } from "mongodb";
import { config } from "./config.js";

const client = new MongoClient(config.MONGODB_URI);
let database: Db | undefined;

export async function connectToDatabase(): Promise<Db> {
  await client.connect();
  database = client.db(config.MONGODB_DB_NAME);
  await database.command({ ping: 1 });
  await database.collection("users").createIndex({ email: 1 }, { unique: true });
  await database.collection("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("sessions").createIndex({ userId: 1 });
  await database.collection("documents").createIndex({ ownerId: 1, createdAt: -1 });
  await database.collection("chunks").createIndex({ ownerId: 1, documentId: 1, chunkIndex: 1 });
  return database;
}

export function getDatabase(): Db {
  if (!database) {
    throw new Error("MongoDB has not been connected");
  }
  return database;
}

export async function closeDatabase(): Promise<void> {
  await client.close();
  database = undefined;
}
