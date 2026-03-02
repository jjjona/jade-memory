import { MediaStorage } from "./storage";
import { startServer } from "./server";

const port = Number(process.env.MEDIA_PORT || 3103);
const dbPath = process.env.MEDIA_DB_PATH || "./media.db";

const storage = new MediaStorage(dbPath);
const server = startServer(storage, port);
console.log(`jade-media listening on port ${server.port}`);
