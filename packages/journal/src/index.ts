import { JournalStorage } from "./storage";
import { startServer } from "./server";

const port = Number(process.env.JOURNAL_PORT || 3101);
const dbPath = process.env.JOURNAL_DB_PATH || "./journal.db";

const storage = new JournalStorage(dbPath);
const server = startServer(storage, port);
console.log(`jade-journal listening on port ${server.port}`);
