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
    this.db.run(`
      CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(content, tags)
    `);
    this.backfillFts();
  }

  private backfillFts(): void {
    const ftsCount = (this.db.query("SELECT COUNT(*) as c FROM knowledge_fts").get() as any).c;
    const knowledgeCount = (this.db.query("SELECT COUNT(*) as c FROM knowledge").get() as any).c;
    if (ftsCount === 0 && knowledgeCount > 0) {
      this.db.run("INSERT INTO knowledge_fts(rowid, content, tags) SELECT id, content, tags FROM knowledge");
    }
  }

  store(content: string, type: KnowledgeType, tags: string[], embedding: Float32Array): number {
    const now = new Date().toISOString();
    const tagsJson = JSON.stringify(tags);
    const tx = this.db.transaction(() => {
      const result = this.db.run(
        "INSERT INTO knowledge (content, type, tags, created) VALUES (?, ?, ?, ?)",
        [content, type, tagsJson, now]
      );
      const id = Number(result.lastInsertRowid);
      this.db.run(
        "INSERT INTO knowledge_vecs (rowid, embedding) VALUES (?, ?)",
        [id, Buffer.from(embedding.buffer)]
      );
      this.db.run(
        "INSERT INTO knowledge_fts (rowid, content, tags) VALUES (?, ?, ?)",
        [id, content, tagsJson]
      );
      return id;
    });
    return tx();
  }

  private static VALID_TYPES = new Set(["fact", "preference", "decision", "procedure", "troubleshooting", "general"]);
  private static KEYWORD_BOOST = 0.85;

  recall(embedding: Float32Array, limit: number = 10, type?: KnowledgeType, query?: string): RecallResult[] {
    const vecBuf = Buffer.from(embedding.buffer);

    // 1. Vector search (KNN)
    const fetchK = type ? limit * 3 : limit;
    const vecRows = this.db.query(`
      SELECT rowid, distance
      FROM knowledge_vecs
      WHERE embedding MATCH ?
      AND k = ?
      ORDER BY distance
    `).all(vecBuf, fetchK) as Array<{ rowid: number; distance: number }>;

    const distMap = new Map<number, number>();
    for (const r of vecRows) {
      distMap.set(r.rowid, r.distance);
    }

    // 2. Hybrid: keyword search + type boost (if query provided)
    if (query) {
      const extraIds = new Set<number>();

      // FTS5 keyword matches
      for (const id of this.ftsSearch(query, limit)) extraIds.add(id);

      // Type-name auto-include
      const queryLower = query.toLowerCase();
      for (const t of KnowledgeStorage.VALID_TYPES) {
        if (queryLower.includes(t)) {
          const typeRows = this.db.query(
            "SELECT id FROM knowledge WHERE type = ? ORDER BY id DESC LIMIT ?"
          ).all(t, Math.ceil(limit / 2)) as Array<{ id: number }>;
          for (const row of typeRows) extraIds.add(row.id);
          break;
        }
      }

      // Compute real distances for entries not in vector results
      const missing = [...extraIds].filter(id => !distMap.has(id));
      if (missing.length > 0) {
        const stmt = this.db.query("SELECT embedding FROM knowledge_vecs WHERE rowid = ?");
        for (const id of missing) {
          const row = stmt.get(id) as { embedding: Uint8Array } | null;
          if (row) {
            distMap.set(id, l2Distance(embedding, new Float32Array(new Uint8Array(row.embedding).buffer)));
          }
        }
      }

      // Boost all keyword/type-matched entries
      for (const id of extraIds) {
        if (distMap.has(id)) {
          distMap.set(id, distMap.get(id)! * KnowledgeStorage.KEYWORD_BOOST);
        }
      }
    }

    if (distMap.size === 0) return [];

    // 3. Fetch metadata for all result IDs
    const ids = Array.from(distMap.keys());
    const placeholders = ids.map(() => "?").join(",");
    let metaQuery = `SELECT id, content, type, tags, created FROM knowledge WHERE id IN (${placeholders})`;
    const params: any[] = [...ids];
    if (type) {
      metaQuery += " AND type = ?";
      params.push(type);
    }

    const rows = this.db.query(metaQuery).all(...params) as any[];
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

  private ftsSearch(query: string, limit: number): number[] {
    // Sanitize: strip non-alphanumeric, keep words > 1 char, quote each for FTS5
    const words = query
      .split(/\s+/)
      .map(w => w.replace(/[^a-zA-Z0-9_-]/g, ""))
      .filter(w => w.length > 1);
    if (words.length === 0) return [];

    const ftsQuery = words.map(w => `"${w}"`).join(" OR ");
    try {
      const rows = this.db.query(
        `SELECT rowid FROM knowledge_fts WHERE knowledge_fts MATCH ? ORDER BY rank LIMIT ?`
      ).all(ftsQuery, limit) as Array<{ rowid: number }>;
      return rows.map(r => r.rowid);
    } catch {
      return [];
    }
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
      this.db.run("DELETE FROM knowledge_fts WHERE rowid = ?", [id]);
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

function l2Distance(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}
