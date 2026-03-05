import { Database } from "bun:sqlite";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod/v4";
import { JournalStorage } from "./storage";
import { createRoutes } from "./routes";
import { getEmbedding, initApiKeysTable, validateApiKeyFromDb, getOrCreateHmacSecret } from "@jade-memory/shared";

export function createMcpServer(storage: JournalStorage): McpServer {
  const mcp = new McpServer({ name: "jade-journal", version: "0.1.0" });

  mcp.registerTool("write", {
    description: "Record journal entry",
    inputSchema: {
      content: z.string().describe("Journal entry content"),
    },
  }, async (args) => {
    const embedding = await getEmbedding(args.content);
    const id = storage.write(args.content, embedding);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ id, written: true }),
      }],
    };
  });

  mcp.registerTool("search", {
    description: "Semantic search journal",
    inputSchema: {
      query: z.string().describe("Search query"),
      limit: z.number().int().min(1).max(50).default(10).describe("Max results"),
    },
  }, async (args) => {
    const embedding = await getEmbedding(args.query);
    const results = storage.search(embedding, args.limit);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(results, null, 2),
      }],
    };
  });

  mcp.registerTool("recent", {
    description: "List recent entries",
    inputSchema: {
      limit: z.number().int().min(1).max(50).default(10).describe("Max entries"),
    },
  }, async (args) => {
    const entries = storage.recent(args.limit);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(entries, null, 2),
      }],
    };
  });

  return mcp;
}

export function startServer(storage: JournalStorage, port: number): ReturnType<typeof Bun.serve> {
  const db = storage.getDb();
  initApiKeysTable(db);
  const hmacSecret = getOrCreateHmacSecret(db);
  const handleRoute = createRoutes(storage, db, hmacSecret);

  return Bun.serve({
    port,
    idleTimeout: 255,
    async fetch(req: Request): Promise<Response> {
      const url = new URL(req.url);

      if (url.pathname === "/health") {
        return Response.json({ status: "ok", service: "jade-journal" });
      }

      if (url.pathname === "/mcp") {
        if (!validateMcpAuth(req, db)) {
          return new Response("Unauthorized", { status: 401 });
        }

        const mcp = createMcpServer(storage);
        const transport = new WebStandardStreamableHTTPServerTransport();
        await mcp.connect(transport);
        return transport.handleRequest(req);
      }

      // Web UI routes
      const routeResponse = await handleRoute(req);
      if (routeResponse) return routeResponse;

      return new Response("Not Found", { status: 404 });
    },
  });
}

function validateMcpAuth(req: Request, db: Database): boolean {
  const header = req.headers.get("Authorization");
  if (!header) return false;
  const token = header.replace(/^Bearer\s+/i, "");
  return validateApiKeyFromDb(db, token);
}
