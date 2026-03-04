import { describe, test, expect, beforeAll, afterAll, mock } from "bun:test";
import { KnowledgeStorage } from "../src/storage";
import { EMBEDDING_DIMS } from "@jade-memory/shared";
import { signCookie, makeSessionPayload, createApiKey, getOrCreateHmacSecret } from "@jade-memory/shared";

const TEST_PORT = 19200;

function randomEmbedding(): Float32Array {
  const arr = new Float32Array(EMBEDDING_DIMS);
  for (let i = 0; i < EMBEDDING_DIMS; i++) arr[i] = Math.random() - 0.5;
  return arr;
}

const mockEmbedding = randomEmbedding();
const originalFetch = globalThis.fetch;

describe("Knowledge Routes", () => {
  let server: ReturnType<typeof Bun.serve>;
  let storage: KnowledgeStorage;
  let hmacSecret: string;

  async function sessionCookie(): Promise<string> {
    const payload = makeSessionPayload("admin", 7);
    return signCookie(payload, hmacSecret);
  }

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

    storage = new KnowledgeStorage(":memory:");
    const { startServer } = await import("../src/server");
    server = startServer(storage, TEST_PORT);

    // Read the HMAC secret the server generated
    hmacSecret = getOrCreateHmacSecret(storage.getDb());

    // Seed some data
    storage.store("test fact one", "fact", ["tag1"], randomEmbedding());
    storage.store("test decision", "decision", ["tag2"], randomEmbedding());
    storage.store("test fact two", "fact", [], randomEmbedding());
  });

  afterAll(() => {
    server.stop(true);
    storage.close();
    globalThis.fetch = originalFetch;
  });

  test("GET / without session redirects to /login", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/login");
  });

  test("GET /login shows setup page when no users", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/login`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("/api/setup");
  });

  test("POST /api/setup creates user and sets cookie", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "testpassword123" }),
      redirect: "manual",
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("Set-Cookie")).toContain("session=");
  });

  test("POST /api/setup fails when user already exists", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin2", password: "testpassword123" }),
    });
    expect(res.status).toBe(403);
  });

  test("GET /login shows login page when users exist", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/login`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("/api/login");
  });

  test("POST /api/login with valid creds sets cookie", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "testpassword123" }),
      redirect: "manual",
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("Set-Cookie")).toContain("session=");
  });

  test("POST /api/login with invalid creds shows error", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "wrongpass" }),
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Invalid");
  });

  test("GET /api/entries without session returns 401", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/entries`);
    expect(res.status).toBe(401);
  });

  test("GET /api/entries with session returns entries", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/entries`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.entries.length).toBe(3);
    expect(data.total).toBe(3);
  });

  test("GET /api/entries filters by type", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/entries?type=fact`, {
      headers: { Cookie: `session=${cookie}` },
    });
    const data = await res.json();
    expect(data.entries.length).toBe(2);
    expect(data.entries.every((e: any) => e.type === "fact")).toBe(true);
  });

  test("GET /api/entries/:id returns single entry", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/entries/1`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.id).toBe(1);
    expect(data.content).toBe("test fact one");
  });

  test("GET /api/entries/:id returns 404 for missing", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/entries/9999`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(404);
  });

  test("DELETE /api/entries/:id deletes entry", async () => {
    const cookie = await sessionCookie();
    // Store a new entry to delete
    storage.store("to delete", "general", [], randomEmbedding());
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/entries/4`, {
      method: "DELETE",
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.deleted).toBe(true);
  });

  test("GET /api/stats returns counts", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/stats`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.total).toBeGreaterThan(0);
    expect(typeof data.fact).toBe("number");
  });

  test("GET /api/search requires q param", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/search`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(400);
  });

  test("GET /api/search returns results", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/search?q=test`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.entries.length).toBeGreaterThan(0);
  });

  test("POST /api/logout clears cookie", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/logout`, {
      method: "POST",
      redirect: "manual",
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });

  test("GET /admin without session redirects to /login", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/admin`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/login");
  });

  test("GET /admin with session returns admin page", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/admin`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("API Keys");
    expect(html).toContain("/api/keys");
  });

  test("GET /api/keys returns empty list initially", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/keys`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data)).toBe(true);
  });

  test("POST /api/keys creates key and returns it", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/keys`, {
      method: "POST",
      headers: { Cookie: `session=${cookie}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "test-agent" }),
    });
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.key).toMatch(/^sk-/);
    expect(data.name).toBe("test-agent");
    expect(data.id).toBeGreaterThan(0);
  });

  test("POST /api/keys requires name", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/keys`, {
      method: "POST",
      headers: { Cookie: `session=${cookie}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "" }),
    });
    expect(res.status).toBe(400);
  });

  test("DELETE /api/keys/:id revokes key", async () => {
    const cookie = await sessionCookie();
    // Create a key first
    const createRes = await originalFetch(`http://localhost:${TEST_PORT}/api/keys`, {
      method: "POST",
      headers: { Cookie: `session=${cookie}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "to-revoke" }),
    });
    const { id } = await createRes.json();
    // Delete it
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/keys/${id}`, {
      method: "DELETE",
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.deleted).toBe(true);
  });

  test("GET /api/keys without session returns 401", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/keys`);
    expect(res.status).toBe(401);
  });

  test("/mcp accepts DB-created API key", async () => {
    const db = storage.getDb();
    const { key } = createApiKey(db, "mcp-test-key");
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

  test("/mcp rejects invalid DB key", async () => {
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

  test("GET /favicon.svg serves SVG icon", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/favicon.svg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("image/svg+xml");
    const body = await res.text();
    expect(body).toContain("<svg");
  });
});
