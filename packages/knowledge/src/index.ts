import { KnowledgeStorage } from "./storage";
import { startServer } from "./server";

const port = Number(process.env.KNOWLEDGE_PORT || 3100);
const dbPath = process.env.KNOWLEDGE_DB_PATH || "./knowledge.db";

const storage = new KnowledgeStorage(dbPath);
const server = startServer(storage, port);
console.log(`jade-knowledge listening on port ${server.port}`);
