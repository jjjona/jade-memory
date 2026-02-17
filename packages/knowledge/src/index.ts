import { KnowledgeStorage } from "./storage";
import { startServer } from "./server";

const port = Number(process.env.KNOWLEDGE_PORT || 3100);
const apiKey = process.env.KNOWLEDGE_API_KEY;
const dbPath = process.env.KNOWLEDGE_DB_PATH || "./knowledge.db";

if (!apiKey) {
  console.error("KNOWLEDGE_API_KEY is required");
  process.exit(1);
}

const storage = new KnowledgeStorage(dbPath);
const server = startServer(storage, port, apiKey);
console.log(`jade-knowledge listening on port ${server.port}`);
