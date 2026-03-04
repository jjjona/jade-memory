import { Database } from "bun:sqlite";
import { KnowledgeStorage } from "./storage";
import { getEmbedding } from "@jade-memory/shared";
import type { KnowledgeType } from "@jade-memory/shared";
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
  adminPage,
} from "@jade-memory/shared";

const VALID_TYPES = ["fact", "preference", "decision", "procedure", "troubleshooting", "general"];

export function createRoutes(storage: KnowledgeStorage, db: Database, hmacSecret: string) {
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

    // Admin page (session-protected)
    if (path === "/admin" && method === "GET") {
      const user = await checkSession(req, hmacSecret);
      if (!user) return Response.redirect("/login", 302);
      return adminPage("jade-knowledge");
    }

    // Login page — show setup if no users, login otherwise
    if (path === "/login" && method === "GET") {
      if (userCount(db) === 0) return setupPage("jade-knowledge");
      return loginPage("jade-knowledge");
    }

    // API: setup (create first user)
    if (path === "/api/setup" && method === "POST") {
      if (userCount(db) > 0) {
        return Response.json({ error: "Setup already complete" }, { status: 403 });
      }
      const { username, password } = await parseFormOrJson(req);
      if (!username || !password) {
        return setupPage("jade-knowledge", "Username and password required");
      }
      if (password.length < 8) {
        return setupPage("jade-knowledge", "Password must be at least 8 characters");
      }
      await createUser(db, username, password);
      // Auto-login after setup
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
        return loginPage("jade-knowledge", "Username and password required");
      }
      const valid = await verifyUser(db, username, password);
      if (!valid) {
        return loginPage("jade-knowledge", "Invalid username or password");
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

    // All remaining /api routes require auth
    if (path.startsWith("/api/")) {
      const user = await checkSession(req, hmacSecret);
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

      // GET /api/entries
      if (path === "/api/entries" && method === "GET") {
        const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "20"), 1), 100);
        const offset = Math.max(parseInt(url.searchParams.get("offset") || "0"), 0);
        const typeParam = url.searchParams.get("type");
        const type = typeParam && VALID_TYPES.includes(typeParam) ? typeParam as KnowledgeType : undefined;
        const entries = storage.list(limit, offset, type);
        const total = storage.count(type);
        return Response.json({ entries, total, limit, offset });
      }

      // GET /api/entries/:id
      const entryMatch = path.match(/^\/api\/entries\/(\d+)$/);
      if (entryMatch && method === "GET") {
        const id = parseInt(entryMatch[1]);
        const entry = storage.get(id);
        if (!entry) return Response.json({ error: "Not found" }, { status: 404 });
        return Response.json(entry);
      }

      // DELETE /api/entries/:id
      if (entryMatch && method === "DELETE") {
        const id = parseInt(entryMatch[1]);
        const deleted = storage.forget(id);
        return Response.json({ id, deleted });
      }

      // GET /api/search
      if (path === "/api/search" && method === "GET") {
        const q = url.searchParams.get("q");
        if (!q) return Response.json({ error: "Missing q parameter" }, { status: 400 });
        const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "20"), 1), 50);
        const typeParam = url.searchParams.get("type");
        const type = typeParam && VALID_TYPES.includes(typeParam) ? typeParam as KnowledgeType : undefined;
        const embedding = await getEmbedding(q);
        const entries = storage.recall(embedding, limit, type, q);
        return Response.json({ entries, total: entries.length, limit, offset: 0 });
      }

      // GET /api/stats
      if (path === "/api/stats" && method === "GET") {
        const stats: Record<string, number> = {};
        for (const t of VALID_TYPES) {
          stats[t] = storage.count(t as KnowledgeType);
        }
        stats.total = storage.count();
        return Response.json(stats);
      }

      // GET /api/keys — list API keys
      if (path === "/api/keys" && method === "GET") {
        return Response.json(listApiKeys(db));
      }

      // POST /api/keys — create API key
      if (path === "/api/keys" && method === "POST") {
        const body = await req.json();
        const name = (body.name || "").trim();
        if (!name) return Response.json({ error: "Name is required" }, { status: 400 });
        const result = createApiKey(db, name);
        return Response.json(result, { status: 201 });
      }

      // DELETE /api/keys/:id — revoke API key
      const keyMatch = path.match(/^\/api\/keys\/(\d+)$/);
      if (keyMatch && method === "DELETE") {
        const id = parseInt(keyMatch[1]);
        const deleted = deleteApiKey(db, id);
        return Response.json({ id, deleted });
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    }

    // Not handled by routes
    return null;
  };
}

async function parseFormOrJson(req: Request): Promise<{ username: string; password: string }> {
  const ct = req.headers.get("Content-Type") || "";
  if (ct.includes("application/json")) {
    const body = await req.json();
    return { username: body.username || "", password: body.password || "" };
  }
  // Form data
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
