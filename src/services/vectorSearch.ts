import type { Document } from "mongodb";
import { ObjectId } from "mongodb";
import { config } from "../config.js";
import type { ChunkRecord } from "../documents.js";
import { getDatabase } from "../db.js";

interface SearchIndexField {
  type?: string;
  path?: string;
  numDimensions?: number;
  similarity?: string;
}

interface SearchIndexInfo {
  name?: string;
  status?: string;
  queryable?: boolean;
  latestDefinition?: { fields?: SearchIndexField[] };
  definition?: { fields?: SearchIndexField[] };
}

export interface VectorIndexStatus {
  status: "ready" | "missing" | "building" | "invalid" | "unavailable";
  message: string;
}

export interface SearchResult extends ChunkRecord {
  score: number;
}

export async function checkVectorIndex(): Promise<VectorIndexStatus> {
  try {
    const collection = getDatabase().collection("chunks");
    const indexes = (await collection
      .listSearchIndexes(config.VECTOR_INDEX_NAME)
      .toArray()) as SearchIndexInfo[];
    const index = indexes.find((item) => item.name === config.VECTOR_INDEX_NAME);

    if (!index) {
      return {
        status: "missing",
        message: `Atlas Vector Search index "${config.VECTOR_INDEX_NAME}" is not configured.`,
      };
    }

    const definition = index.latestDefinition ?? index.definition;
    const vectorField = definition?.fields?.find(
      (field) => field.type === "vector" && field.path === "embedding",
    );
    const ownerFilter = definition?.fields?.find(
      (field) => field.type === "filter" && field.path === "ownerId",
    );
    if (
      vectorField?.numDimensions !== config.EMBEDDING_DIMENSIONS ||
      vectorField.similarity !== "cosine" ||
      !ownerFilter
    ) {
      return {
        status: "invalid",
        message: `Update "${config.VECTOR_INDEX_NAME}" with the vector-index.json definition: embedding (${config.EMBEDDING_DIMENSIONS} dimensions, cosine) and an ownerId filter field.`,
      };
    }

    if (index.status !== "READY" || index.queryable !== true) {
      return {
        status: "building",
        message: `Atlas Vector Search index "${config.VECTOR_INDEX_NAME}" is not queryable yet (status: ${index.status ?? "unknown"}).`,
      };
    }

    const probeVector = Array.from(
      { length: config.EMBEDDING_DIMENSIONS },
      (_, position) => (position === 0 ? 1 : 0),
    );
    await collection
      .aggregate([
        {
          $vectorSearch: {
            index: config.VECTOR_INDEX_NAME,
            path: "embedding",
            queryVector: probeVector,
            filter: { ownerId: new ObjectId() },
            numCandidates: 1,
            limit: 1,
          },
        },
        { $project: { _id: 1 } },
      ] as Document[])
      .limit(1)
      .toArray();

    return {
      status: "ready",
      message: `Atlas Vector Search index "${config.VECTOR_INDEX_NAME}" is queryable and passed a probe search.`,
    };
  } catch (error) {
    return {
      status: "unavailable",
      message:
        error instanceof Error
          ? `Unable to verify Atlas Vector Search: ${error.message}`
          : "Unable to verify Atlas Vector Search because of an unknown error.",
    };
  }
}

export async function searchSimilarChunks(
  queryVector: number[],
  ownerId: ObjectId,
  limit: number,
): Promise<SearchResult[]> {
  return getDatabase()
    .collection("chunks")
    .aggregate<SearchResult>([
      {
        $vectorSearch: {
          index: config.VECTOR_INDEX_NAME,
          path: "embedding",
          queryVector,
          filter: { ownerId },
          numCandidates: Math.max(limit * 20, 100),
          limit,
        },
      },
      {
        $project: {
          _id: 0,
          documentId: 1,
          ownerId: 1,
          documentName: 1,
          chunkIndex: 1,
          text: 1,
          embedding: 1,
          createdAt: 1,
          score: { $meta: "vectorSearchScore" },
        },
      },
    ])
    .toArray();
}
