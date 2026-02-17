import { describe, test, expect, beforeAll, afterAll, mock, beforeEach, afterEach } from "bun:test";
import { JournalStorage } from "../src/storage";
import { EMBEDDING_DIMS, createApiKey } from "@jade-memory/shared";

const TEST_PORT = 19101;

function randomEmbedding(): Float32Array {
  const arr = new Float32Array(EMBEDDING_DIMS);
  for (let i = 0; i < EMBEDDING_DIMS; i++) arr[i] = Math.random() - 0.5;
  return arr;
}

const mockEmbedding = randomEmbedding();
const originalFetch = globalThis.fetch;

describe("Journal Server", () => {
  let server: ReturnType<typeof Bun.serve>;
  let storage: JournalStorage;

  beforeAll(async () => {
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

    storage = new JournalStorage(":memory:");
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
    expect(data.service).toBe("jade-journal");
  });

  test("POST /mcp without auth returns 401", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1 }),
    });
    expect(res.status).toBe(401);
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
    expect(res.status).toBe(200);
  });
});
