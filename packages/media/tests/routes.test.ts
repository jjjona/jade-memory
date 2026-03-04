import { describe, test, expect, beforeAll, afterAll, mock } from "bun:test";
import { MediaStorage } from "../src/storage";
import { EMBEDDING_DIMS } from "@jade-memory/shared";
import { signCookie, makeSessionPayload, createApiKey, getOrCreateHmacSecret } from "@jade-memory/shared";

const TEST_PORT = 19204;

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

describe("Media Routes", () => {
  let server: ReturnType<typeof Bun.serve>;
  let storage: MediaStorage;
  let hmacSecret: string;
  let apiKey: string;

  async function sessionCookie(): Promise<string> {
    const payload = makeSessionPayload("admin", 7);
    return signCookie(payload, hmacSecret);
  }

  beforeAll(async () => {
    globalThis.fetch = mock((input: any, init?: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/embed")) {
        // Support batch embeddings
        const body = init?.body ? JSON.parse(init.body) : {};
        const texts = Array.isArray(body.text) ? body.text : [body.text || ""];
        const embeddings = texts.map(() => Array.from(randomEmbedding()));
        return Promise.resolve(
          new Response(
            JSON.stringify({ embeddings }),
            { headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return originalFetch(input, init);
    }) as any;

    storage = new MediaStorage(":memory:");
    const { startServer } = await import("../src/server");
    server = startServer(storage, TEST_PORT);

    hmacSecret = getOrCreateHmacSecret(storage.getDb());
    apiKey = createApiKey(storage.getDb(), "test-ingest").key;

    // Seed data
    const emb = randomEmbedding();
    storage.ingest(
      { title: "Seeded Book", type: "book", author: "Author" },
      [
        { chunk: { content: "Chapter one text", section: "Chapter 1", position: 0 }, embedding: similarEmbedding(emb) },
        { chunk: { content: "Chapter two text", section: "Chapter 2", position: 1 }, embedding: similarEmbedding(emb) },
      ]
    );
  });

  afterAll(() => {
    server.stop(true);
    storage.close();
    globalThis.fetch = originalFetch;
  });

  // --- Auth flow ---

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

  test("GET /api/sources without session returns 401", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/sources`);
    expect(res.status).toBe(401);
  });

  // --- Sources ---

  test("GET /api/sources returns source list", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/sources`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.sources.length).toBeGreaterThan(0);
    expect(data.sources[0].title).toBe("Seeded Book");
  });

  test("GET /api/sources filters by type", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/sources?type=transcript`, {
      headers: { Cookie: `session=${cookie}` },
    });
    const data = await res.json();
    expect(data.sources.length).toBe(0);
  });

  // --- Search ---

  test("GET /api/search requires q param", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/search`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(400);
  });

  test("GET /api/search returns results", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/search?q=chapter`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.results.length).toBeGreaterThan(0);
    expect(data.results[0]).toHaveProperty("source_title");
  });

  // --- Delete source ---

  test("DELETE /api/sources/:id deletes source", async () => {
    const cookie = await sessionCookie();
    // First create a source to delete
    storage.ingest(
      { title: "To Delete", type: "article" },
      [{ chunk: { content: "deleteme", section: "", position: 0 }, embedding: randomEmbedding() }]
    );
    const srcList = storage.sources("article");
    const id = srcList[0].id;

    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/sources/${id}`, {
      method: "DELETE",
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.deleted).toBe(true);
  });

  test("DELETE /api/sources/:id returns 404 for nonexistent", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/sources/99999`, {
      method: "DELETE",
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.deleted).toBe(false);
  });

  // --- Ingest API (API key auth) ---

  test("POST /api/ingest requires API key", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: { title: "No Auth Book", type: "book" },
        chunks: [{ content: "test", position: 0 }],
      }),
    });
    expect(res.status).toBe(401);
  });

  test("POST /api/ingest creates source and chunks", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/ingest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        source: { title: "Ingested Book", type: "book", author: "Ingest Author" },
        chunks: [
          { content: "First chunk content", section: "Ch 1", position: 0 },
          { content: "Second chunk content", section: "Ch 1", position: 1 },
          { content: "Third chunk content", section: "Ch 2", position: 2 },
        ],
      }),
    });
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.source_id).toBeGreaterThan(0);
    expect(data.chunks_count).toBe(3);
  });

  test("POST /api/ingest rejects more than 500 chunks", async () => {
    const chunks = Array.from({ length: 501 }, (_, i) => ({
      content: `Chunk ${i}`,
      position: i,
    }));

    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/ingest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        source: { title: "Too Many", type: "book" },
        chunks,
      }),
    });
    expect(res.status).toBe(400);
  });

  test("POST /api/ingest validates source fields", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/ingest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        source: { title: "" },
        chunks: [],
      }),
    });
    expect(res.status).toBe(400);
  });

  // --- API keys ---

  test("GET /api/keys returns list", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/keys`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data)).toBe(true);
  });

  test("POST /api/keys creates key", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/keys`, {
      method: "POST",
      headers: { Cookie: `session=${cookie}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "new-agent" }),
    });
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.key).toMatch(/^sk-/);
  });

  // --- Admin ---

  test("GET /admin with session returns admin page", async () => {
    const cookie = await sessionCookie();
    const res = await originalFetch(`http://localhost:${TEST_PORT}/admin`, {
      headers: { Cookie: `session=${cookie}` },
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("API Keys");
  });

  // --- Logout ---

  test("POST /api/logout clears cookie", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/api/logout`, {
      method: "POST",
      redirect: "manual",
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });

  test("GET /favicon.svg serves SVG icon", async () => {
    const res = await originalFetch(`http://localhost:${TEST_PORT}/favicon.svg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("image/svg+xml");
    const body = await res.text();
    expect(body).toContain("<svg");
  });
});
