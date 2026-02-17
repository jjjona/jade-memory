import { JournalStorage } from "./storage";
import { startServer } from "./server";

const port = Number(process.env.JOURNAL_PORT || 3101);
const apiKey = process.env.JOURNAL_API_KEY;
const dbPath = process.env.JOURNAL_DB_PATH || "./journal.db";

if (!apiKey) {
  console.error("JOURNAL_API_KEY is required");
  process.exit(1);
}

const storage = new JournalStorage(dbPath);
const server = startServer(storage, port, apiKey);
console.log(`jade-journal listening on port ${server.port}`);
