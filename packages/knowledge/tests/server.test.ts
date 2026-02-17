import { describe, test, expect, beforeAll, afterAll, mock, beforeEach, afterEach } from "bun:test";
import { KnowledgeStorage } from "../src/storage";
import { EMBEDDING_DIMS, createApiKey } from "@jade-memory/shared";

const TEST_PORT = 19100;

function randomEmbedding(): Float32Array {
  const arr = new Float32Array(EMBEDDING_DIMS);
  for (let i = 0; i < EMBEDDING_DIMS; i++) arr[i] = Math.random() - 0.5;
  return arr;
}

// Mock getEmbedding before importing server
const mockEmbedding = randomEmbedding();
const originalFetch = globalThis.fetch;

describe("Knowledge Server", () => {
  let server: ReturnType<typeof Bun.serve>;
  let storage: KnowledgeStorage;

  beforeAll(async () => {
    // Mock the embed client's fetch to return a fixed embedding
    globalThis.fetch = mock((input: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/embed")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ embeddings: [Array.from(mockEmbedding)] }),
            { headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return originalFetch(input);
    }) as any;

    storage = new KnowledgeStorage(":memory:");
    const { startServer } = await import("../src/server");
    server = startServer(storage, TEST_PORT);
  });

  afterAll(() => {
    server.stop(true);
    storage.close();
    globalThis.fetch = originalFetch;
  });

  test("GET /health returns 200 without auth", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/health`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("ok");
    expect(data.service).toBe("jade-knowledge");
  });

  test("POST /mcp without auth returns 401", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1 }),
    });
    expect(res.status).toBe(401);
  });

  test("GET /nonexistent returns 404", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/nonexistent`);
    expect(res.status).toBe(404);
  });

  test("POST /mcp with DB key accepts MCP initialize", async () => {
    const db = storage.getDb();
    const { key } = createApiKey(db, "server-test-key");
    const res = await originalFetch(`http://localhost:${TEST_PORT}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "Authorization": `Bearer ${key}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "initialize",
        id: 1,
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "test", version: "0.1.0" },
        },
      }),
    });
    // MCP responds 200 with SSE stream or JSON
    expect([200]).toContain(res.status);
  });
});
