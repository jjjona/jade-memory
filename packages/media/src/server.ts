import { Database } from "bun:sqlite";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod/v4";
import { MediaStorage } from "./storage";
import type { SourceType } from "./storage";
import { createRoutes } from "./routes";
import { getEmbedding, initApiKeysTable, validateApiKeyFromDb, getOrCreateHmacSecret } from "@jade-memory/shared";

const SOURCE_TYPES = ["book", "transcript", "article"] as const;

export function createMcpServer(storage: MediaStorage): McpServer {
  const mcp = new McpServer({ name: "jade-media", version: "0.1.0" });

  mcp.registerTool("search", {
    description: "Search media knowledge base",
    inputSchema: {
      query: z.string().describe("Search query"),
      limit: z.number().int().min(1).max(50).default(10).describe("Max results"),
      source_type: z.enum(SOURCE_TYPES).optional().describe("Filter by source type"),
    },
  }, async (args) => {
    const embedding = await getEmbedding(args.query);
    const results = storage.search(embedding, args.limit, args.source_type as SourceType | undefined, args.query);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(results, null, 2),
      }],
    };
  });

  mcp.registerTool("sources", {
    description: "List indexed sources",
    inputSchema: {
      type: z.enum(SOURCE_TYPES).optional().describe("Filter by type"),
      limit: z.number().int().min(1).max(100).default(20).describe("Max results"),
    },
  }, async (args) => {
    const results = storage.sources(args.type as SourceType | undefined, args.limit);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(results, null, 2),
      }],
    };
  });

  mcp.registerTool("context", {
    description: "Return surrounding chunks by position",
    inputSchema: {
      chunk_id: z.number().int().describe("Chunk ID to get context for"),
      window: z.number().int().min(1).max(10).default(2).describe("Number of chunks before and after"),
    },
  }, async (args) => {
    const results = storage.context(args.chunk_id, args.window);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(results, null, 2),
      }],
    };
  });

  return mcp;
}

export function startServer(storage: MediaStorage, port: number): ReturnType<typeof Bun.serve> {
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
        return Response.json({ status: "ok", service: "jade-media" });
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
