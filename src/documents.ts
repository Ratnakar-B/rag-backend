import { ObjectId } from "mongodb";

export type DocumentStatus = "processing" | "ready" | "error";

export interface DocumentRecord {
  _id: ObjectId;
  ownerId: ObjectId;
  name: string;
  mimeType: string;
  size: number;
  status: DocumentStatus;
  chunkCount: number;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChunkRecord {
  ownerId: ObjectId;
  documentId: ObjectId;
  documentName: string;
  chunkIndex: number;
  text: string;
  embedding: number[];
  createdAt: Date;
}

export interface UserRecord {
  _id: ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  passwordSalt: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionRecord {
  _id: ObjectId;
  userId: ObjectId;
  refreshTokenHash: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}
