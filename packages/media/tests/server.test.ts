import { describe, test, expect, beforeAll, afterAll, mock } from "bun:test";
import { MediaStorage } from "../src/storage";
import { EMBEDDING_DIMS } from "@jade-memory/shared";
import { createApiKey, getOrCreateHmacSecret } from "@jade-memory/shared";

const TEST_PORT = 19203;

function randomEmbedding(): Float32Array {
  const arr = new Float32Array(EMBEDDING_DIMS);
  for (let i = 0; i < EMBEDDING_DIMS; i++) arr[i] = Math.random() - 0.5;
  return arr;
}

function similarEmbedding(base: Float32Array, noise: number = 0.01): Float32Array {
  const arr = new Float32Array(EMBEDDING_DIMS);
  for (let i = 0; i < EMBEDDING_DIMS; i++) arr[i] = base[i] + (Math.random() - 0.5) * noise;
  return arr;
}

const mockEmbedding = randomEmbedding();
const originalFetch = globalThis.fetch;

describe("Media Server", () => {
  let server: ReturnType<typeof Bun.serve>;
  let storage: MediaStorage;

  beforeAll(async () => {
    globalThis.fetch = mock((input: any, init?: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/embed")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ embeddings: [Array.from(mockEmbedding)] }),
            { headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return originalFetch(input, init);
    }) as any;

    storage = new MediaStorage(":memory:");
    const { startServer } = await import("../src/server");
    server = startServer(storage, TEST_PORT);

    // Seed data
    const emb = randomEmbedding();
    storage.ingest(
      { title: "Test Book", type: "book", author: "Author One" },
      [
        { chunk: { content: "Chapter one text", section: "Chapter 1", position: 0 }, embedding: similarEmbedding(emb) },
        { chunk: { content: "Chapter two text", section: "Chapter 2", position: 1 }, embedding: similarEmbedding(emb) },
        { chunk: { content: "Chapter three text", section: "Chapter 3", position: 2 }, embedding: similarEmbedding(emb) },
      ]
    );
    storage.ingest(
      { title: "Test Transcript", type: "transcript", author: "Speaker" },
      [
        { chunk: { content: "Transcript segment one", section: "00:00 - 01:00", position: 0 }, embedding: randomEmbedding() },
      ]
    );
  });

  afterAll(() => {
    server.stop(true);
    storage.close();
    globalThis.fetch = originalFetch;
  });

  test("GET /health returns ok", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/health`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("ok");
    expect(data.service).toBe("jade-media");
  });

  test("/mcp rejects without auth", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1, params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1.0" } } }),
    });
    expect(res.status).toBe(401);
  });

  test("/mcp accepts valid API key", async () => {
    const db = storage.getDb();
    const { key } = createApiKey(db, "mcp-test");
    const res = await originalFetch(`http://localhost:${TEST_PORT}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${key}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1, params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1.0" } } }),
    });
    expect(res.status).not.toBe(401);
  });

  test("/mcp rejects invalid API key", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer sk-invalidkey123",
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1 }),
    });
    expect(res.status).toBe(401);
  });

  test("unknown route returns 404", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/nonexistent`);
    expect(res.status).toBe(404);
  });
});
