import { Database } from "bun:sqlite";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod/v4";
import { KnowledgeStorage } from "./storage";
import { createRoutes } from "./routes";
import { getEmbedding, initApiKeysTable, validateApiKeyFromDb, getOrCreateHmacSecret } from "@jade-memory/shared";
import type { KnowledgeType } from "@jade-memory/shared";

const VALID_TYPES = ["fact", "preference", "decision", "procedure", "troubleshooting", "general"] as const;

export function createMcpServer(storage: KnowledgeStorage): McpServer {
  const mcp = new McpServer({ name: "jade-knowledge", version: "0.1.0" });

  mcp.registerTool("recall", {
    description: "Search knowledge base",
    inputSchema: {
      query: z.string().describe("Search query"),
      type: z.enum(VALID_TYPES).optional().describe("Filter by type"),
      limit: z.number().int().min(1).max(50).default(10).describe("Max results"),
    },
  }, async (args) => {
    const embedding = await getEmbedding(args.query);
    const results = storage.recall(embedding, args.limit, args.type as KnowledgeType | undefined, args.query);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(results, null, 2),
      }],
    };
  });

  mcp.registerTool("store", {
    description: "Add knowledge with auto-embedding",
    inputSchema: {
      content: z.string().describe("Knowledge content"),
      type: z.enum(VALID_TYPES).default("general").describe("Knowledge type"),
      tags: z.array(z.string()).default([]).describe("Tags"),
    },
  }, async (args) => {
    const embedding = await getEmbedding(args.content);
    const id = storage.store(args.content, args.type as KnowledgeType, args.tags, embedding);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ id, stored: true }),
      }],
    };
  });

  mcp.registerTool("forget", {
    description: "Delete knowledge entry",
    inputSchema: {
      id: z.number().int().describe("Entry ID to delete"),
    },
  }, async (args) => {
    const deleted = storage.forget(args.id);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ id: args.id, deleted }),
      }],
    };
  });

  return mcp;
}

export function startServer(storage: KnowledgeStorage, port: number): ReturnType<typeof Bun.serve> {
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
        return Response.json({ status: "ok", service: "jade-knowledge" });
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
