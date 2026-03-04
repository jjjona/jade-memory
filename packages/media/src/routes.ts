import { Database } from "bun:sqlite";
import { MediaStorage } from "./storage";
import type { SourceType, IngestSource, IngestChunk } from "./storage";
import { getEmbedding, getEmbeddings } from "@jade-memory/shared";
import {
  initUsersTable,
  userCount,
  createUser,
  verifyUser,
  signCookie,
  makeSessionPayload,
  sessionCookieHeader,
  clearCookieHeader,
  checkSession,
  loginPage,
  setupPage,
  initApiKeysTable,
  createApiKey,
  listApiKeys,
  deleteApiKey,
  validateApiKeyFromDb,
  adminPage,
} from "@jade-memory/shared";

const VALID_TYPES = ["book", "transcript", "article"];
const MAX_CHUNKS = 500;

export function createRoutes(storage: MediaStorage, db: Database, hmacSecret: string) {
  initUsersTable(db);
  initApiKeysTable(db);

  return async function handleRoute(req: Request): Promise<Response | null> {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    // Favicon
    if (path === "/favicon.svg" && method === "GET") {
      const file = Bun.file(new URL("./public/favicon.svg", import.meta.url).pathname);
      return new Response(file, { headers: { "Content-Type": "image/svg+xml" } });
    }

    // Static UI
    if (path === "/" && method === "GET") {
      const user = await checkSession(req, hmacSecret);
      if (!user) return Response.redirect("/login", 302);
      return serveIndexHtml();
    }

    // Admin page
    if (path === "/admin" && method === "GET") {
      const user = await checkSession(req, hmacSecret);
      if (!user) return Response.redirect("/login", 302);
      return adminPage("jade-media");
    }

    // Login page
    if (path === "/login" && method === "GET") {
      if (userCount(db) === 0) return setupPage("jade-media");
      return loginPage("jade-media");
    }

    // API: setup
    if (path === "/api/setup" && method === "POST") {
      if (userCount(db) > 0) {
        return Response.json({ error: "Setup already complete" }, { status: 403 });
      }
      const { username, password } = await parseFormOrJson(req);
      if (!username || !password) {
        return setupPage("jade-media", "Username and password required");
      }
      if (password.length < 8) {
        return setupPage("jade-media", "Password must be at least 8 characters");
      }
      await createUser(db, username, password);
      const payload = makeSessionPayload(username);
      const cookie = await signCookie(payload, hmacSecret);
      return new Response(null, {
        status: 302,
        headers: {
          Location: "/",
          "Set-Cookie": sessionCookieHeader(cookie),
        },
      });
    }

    // API: login
    if (path === "/api/login" && method === "POST") {
      const { username, password } = await parseFormOrJson(req);
      if (!username || !password) {
        return loginPage("jade-media", "Username and password required");
      }
      const valid = await verifyUser(db, username, password);
      if (!valid) {
        return loginPage("jade-media", "Invalid username or password");
      }
      const payload = makeSessionPayload(username);
      const cookie = await signCookie(payload, hmacSecret);
      return new Response(null, {
        status: 302,
        headers: {
          Location: "/",
          "Set-Cookie": sessionCookieHeader(cookie),
        },
      });
    }

    // API: logout
    if (path === "/api/logout" && method === "POST") {
      return new Response(null, {
        status: 302,
        headers: {
          Location: "/login",
          "Set-Cookie": clearCookieHeader(),
        },
      });
    }

    // POST /api/ingest — API key auth (not session)
    if (path === "/api/ingest" && method === "POST") {
      const authHeader = req.headers.get("Authorization");
      if (!authHeader) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const token = authHeader.replace(/^Bearer\s+/i, "");
      if (!validateApiKeyFromDb(db, token)) {
        return Response.json({ error: "Invalid API key" }, { status: 401 });
      }

      const body = await req.json();
      const { source, chunks } = body;

      // Validate source
      if (!source || !source.title || !source.type || !VALID_TYPES.includes(source.type)) {
        return Response.json({ error: "Invalid source: title and type (book|transcript|article) required" }, { status: 400 });
      }

      // Validate chunks
      if (!Array.isArray(chunks)) {
        return Response.json({ error: "chunks must be an array" }, { status: 400 });
      }
      if (chunks.length > MAX_CHUNKS) {
        return Response.json({ error: `Max ${MAX_CHUNKS} chunks per request` }, { status: 400 });
      }

      // Embed chunks in batches of 50
      const texts = chunks.map((c: any) => c.content || "");
      let embeddings: Float32Array[] = [];
      const BATCH_SIZE = 50;
      for (let i = 0; i < texts.length; i += BATCH_SIZE) {
        const batch = texts.slice(i, i + BATCH_SIZE);
        const batchEmbeddings = await getEmbeddings(batch);
        embeddings.push(...batchEmbeddings);
      }

      const ingestChunks = chunks.map((c: any, i: number) => ({
        chunk: {
          content: c.content || "",
          section: c.section || "",
          position: typeof c.position === "number" ? c.position : i,
          metadata: c.metadata || {},
        } as IngestChunk,
        embedding: embeddings[i],
      }));

      const sourceId = storage.ingest(
        {
          title: source.title,
          type: source.type as SourceType,
          author: source.author || "",
          metadata: source.metadata || {},
        },
        ingestChunks
      );

      return Response.json({ source_id: sourceId, chunks_count: chunks.length }, { status: 201 });
    }

    // All remaining /api routes require session
    if (path.startsWith("/api/")) {
      const user = await checkSession(req, hmacSecret);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

      // GET /api/sources
      if (path === "/api/sources" && method === "GET") {
        const typeParam = url.searchParams.get("type");
        const type = typeParam && VALID_TYPES.includes(typeParam) ? typeParam as SourceType : undefined;
        const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "20"), 1), 100);
        const sources = storage.sources(type, limit);
        return Response.json({ sources });
      }

      // GET /api/search
      if (path === "/api/search" && method === "GET") {
        const q = url.searchParams.get("q");
        if (!q) return Response.json({ error: "Missing q parameter" }, { status: 400 });
        const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "20"), 1), 50);
        const typeParam = url.searchParams.get("type");
        const type = typeParam && VALID_TYPES.includes(typeParam) ? typeParam as SourceType : undefined;
        const embedding = await getEmbedding(q);
        const results = storage.search(embedding, limit, type, q);
        return Response.json({ results, total: results.length });
      }

      // DELETE /api/sources/:id
      const sourceMatch = path.match(/^\/api\/sources\/(\d+)$/);
      if (sourceMatch && method === "DELETE") {
        const id = parseInt(sourceMatch[1]);
        const deleted = storage.deleteSource(id);
        return Response.json({ id, deleted });
      }

      // GET /api/context/:id
      const contextMatch = path.match(/^\/api\/context\/(\d+)$/);
      if (contextMatch && method === "GET") {
        const chunkId = parseInt(contextMatch[1]);
        const windowParam = parseInt(url.searchParams.get("window") || "2");
        const window = Math.min(Math.max(windowParam, 1), 10);
        const chunks = storage.context(chunkId, window);
        return Response.json({ chunks, target_id: chunkId });
      }

      // GET /api/keys
      if (path === "/api/keys" && method === "GET") {
        return Response.json(listApiKeys(db));
      }

      // POST /api/keys
      if (path === "/api/keys" && method === "POST") {
        const body = await req.json();
        const name = (body.name || "").trim();
        if (!name) return Response.json({ error: "Name is required" }, { status: 400 });
        const result = createApiKey(db, name);
        return Response.json(result, { status: 201 });
      }

      // DELETE /api/keys/:id
      const keyMatch = path.match(/^\/api\/keys\/(\d+)$/);
      if (keyMatch && method === "DELETE") {
        const id = parseInt(keyMatch[1]);
        const deleted = deleteApiKey(db, id);
        return Response.json({ id, deleted });
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    }

    return null;
  };
}

async function parseFormOrJson(req: Request): Promise<{ username: string; password: string }> {
  const ct = req.headers.get("Content-Type") || "";
  if (ct.includes("application/json")) {
    const body = await req.json();
    return { username: body.username || "", password: body.password || "" };
  }
  const form = await req.formData();
  return {
    username: (form.get("username") as string) || "",
    password: (form.get("password") as string) || "",
  };
}

function serveIndexHtml(): Response {
  const htmlPath = new URL("./public/index.html", import.meta.url).pathname;
  const file = Bun.file(htmlPath);
  return new Response(file, { headers: { "Content-Type": "text/html" } });
}
