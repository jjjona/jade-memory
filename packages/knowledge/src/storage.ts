import { Database } from "bun:sqlite";
import { createDatabase, EMBEDDING_DIMS } from "@jade-memory/shared";
import type { KnowledgeType } from "@jade-memory/shared";

export interface KnowledgeEntry {
  id: number;
  content: string;
  type: KnowledgeType;
  tags: string[];
  created: string;
}

export interface RecallResult extends KnowledgeEntry {
  distance: number;
}

export class KnowledgeStorage {
  private db: Database;

  constructor(dbPath: string) {
    this.db = createDatabase(dbPath);
    this.init();
  }

  private init(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS knowledge (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'general',
        tags TEXT NOT NULL DEFAULT '[]',
        created TEXT NOT NULL
      )
    `);
    this.db.run(`
      CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_vecs USING vec0(
        embedding float[${EMBEDDING_DIMS}]
      )
    `);
  }

  store(content: string, type: KnowledgeType, tags: string[], embedding: Float32Array): number {
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      const result = this.db.run(
        "INSERT INTO knowledge (content, type, tags, created) VALUES (?, ?, ?, ?)",
        [content, type, JSON.stringify(tags), now]
      );
      const id = Number(result.lastInsertRowid);
      this.db.run(
        "INSERT INTO knowledge_vecs (rowid, embedding) VALUES (?, ?)",
        [id, Buffer.from(embedding.buffer)]
      );
      return id;
    });
    return tx();
  }

  recall(embedding: Float32Array, limit: number = 10, type?: KnowledgeType): RecallResult[] {
    const vecBuf = Buffer.from(embedding.buffer);

    // vec0 KNN: query vec table separately, then fetch metadata
    const fetchK = type ? limit * 3 : limit;
    const vecRows = this.db.query(`
      SELECT rowid, distance
      FROM knowledge_vecs
      WHERE embedding MATCH ?
      AND k = ?
      ORDER BY distance
    `).all(vecBuf, fetchK) as Array<{ rowid: number; distance: number }>;

    if (vecRows.length === 0) return [];

    const ids = vecRows.map((r) => r.rowid);
    const distMap = new Map(vecRows.map((r) => [r.rowid, r.distance]));

    const placeholders = ids.map(() => "?").join(",");
    let query = `SELECT id, content, type, tags, created FROM knowledge WHERE id IN (${placeholders})`;
    const params: any[] = [...ids];
    if (type) {
      query += " AND type = ?";
      params.push(type);
    }

    const rows = this.db.query(query).all(...params) as any[];
    return rows
      .map((r: any) => ({
        id: r.id as number,
        content: r.content as string,
        type: r.type as KnowledgeType,
        tags: JSON.parse(r.tags) as string[],
        created: r.created as string,
        distance: distMap.get(r.id)!,
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, limit);
  }

  list(limit: number = 20, offset: number = 0, type?: KnowledgeType): KnowledgeEntry[] {
    let query = "SELECT id, content, type, tags, created FROM knowledge";
    const params: any[] = [];
    if (type) {
      query += " WHERE type = ?";
      params.push(type);
    }
    query += " ORDER BY id DESC LIMIT ? OFFSET ?";
    params.push(limit, offset);
    const rows = this.db.query(query).all(...params) as any[];
    return rows.map((r: any) => ({
      id: r.id as number,
      content: r.content as string,
      type: r.type as KnowledgeType,
      tags: JSON.parse(r.tags) as string[],
      created: r.created as string,
    }));
  }

  count(type?: KnowledgeType): number {
    if (type) {
      return (this.db.query("SELECT COUNT(*) as count FROM knowledge WHERE type = ?").get(type) as any).count;
    }
    return (this.db.query("SELECT COUNT(*) as count FROM knowledge").get() as any).count;
  }

  get(id: number): KnowledgeEntry | null {
    const row = this.db.query("SELECT id, content, type, tags, created FROM knowledge WHERE id = ?").get(id) as any;
    if (!row) return null;
    return {
      id: row.id as number,
      content: row.content as string,
      type: row.type as KnowledgeType,
      tags: JSON.parse(row.tags) as string[],
      created: row.created as string,
    };
  }

  forget(id: number): boolean {
    const tx = this.db.transaction(() => {
      const result = this.db.run("DELETE FROM knowledge WHERE id = ?", [id]);
      this.db.run("DELETE FROM knowledge_vecs WHERE rowid = ?", [id]);
      return result.changes > 0;
    });
    return tx();
  }

  getDb(): Database {
    return this.db;
  }

  close(): void {
    this.db.close();
  }
}
