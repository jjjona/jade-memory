import { Database } from "bun:sqlite";
import * as sqliteVec from "sqlite-vec";

export const EMBEDDING_DIMS = 768;

export function createDatabase(path: string): Database {
  const db = new Database(path);
  db.run("PRAGMA journal_mode=WAL");
  db.run("PRAGMA foreign_keys=ON");
  sqliteVec.load(db);
  return db;
}
