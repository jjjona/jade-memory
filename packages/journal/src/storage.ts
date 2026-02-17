import { Database } from "bun:sqlite";
import { createDatabase, EMBEDDING_DIMS } from "@jade-memory/shared";

export interface JournalEntry {
  id: number;
  content: string;
  created: string;
}

export interface SearchResult extends JournalEntry {
  distance: number;
}

export class JournalStorage {
  private db: Database;

  constructor(dbPath: string) {
    this.db = createDatabase(dbPath);
    this.init();
  }

  private init(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content TEXT NOT NULL,
        created TEXT NOT NULL
      )
    `);
    this.db.run(`
      CREATE VIRTUAL TABLE IF NOT EXISTS entry_vecs USING vec0(
        embedding float[${EMBEDDING_DIMS}]
      )
    `);
  }

  write(content: string, embedding: Float32Array): number {
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      const result = this.db.run(
        "INSERT INTO entries (content, created) VALUES (?, ?)",
        [content, now]
      );
      const id = Number(result.lastInsertRowid);
      this.db.run(
        "INSERT INTO entry_vecs (rowid, embedding) VALUES (?, ?)",
        [id, Buffer.from(embedding.buffer)]
      );
      return id;
    });
    return tx();
  }

  search(embedding: Float32Array, limit: number = 10): SearchResult[] {
    const vecBuf = Buffer.from(embedding.buffer);

    const vecRows = this.db.query(`
      SELECT rowid, distance
      FROM entry_vecs
      WHERE embedding MATCH ?
      AND k = ?
      ORDER BY distance
    `).all(vecBuf, limit) as Array<{ rowid: number; distance: number }>;

    if (vecRows.length === 0) return [];

    const ids = vecRows.map((r) => r.rowid);
    const distMap = new Map(vecRows.map((r) => [r.rowid, r.distance]));

    const placeholders = ids.map(() => "?").join(",");
    const rows = this.db.query(
      `SELECT id, content, created FROM entries WHERE id IN (${placeholders})`
    ).all(...ids) as any[];

    return rows
      .map((r: any) => ({
        id: r.id as number,
        content: r.content as string,
        created: r.created as string,
        distance: distMap.get(r.id)!,
      }))
      .sort((a, b) => a.distance - b.distance);
  }

  recent(limit: number = 10, offset: number = 0): JournalEntry[] {
    return this.db.query(
      "SELECT id, content, created FROM entries ORDER BY id DESC LIMIT ? OFFSET ?"
    ).all(limit, offset) as JournalEntry[];
  }

  count(): number {
    return (this.db.query("SELECT COUNT(*) as count FROM entries").get() as any).count;
  }

  get(id: number): JournalEntry | null {
    return this.db.query(
      "SELECT id, content, created FROM entries WHERE id = ?"
    ).get(id) as JournalEntry | null;
  }

  getDb(): Database {
    return this.db;
  }

  close(): void {
    this.db.close();
  }
}
