import { Database } from "bun:sqlite";
import { createDatabase, EMBEDDING_DIMS } from "@jade-memory/shared";

export type SourceType = "book" | "transcript" | "article";

export interface Source {
  id: number;
  title: string;
  type: SourceType;
  author: string;
  metadata: Record<string, unknown>;
  created: string;
  updated: string;
}

export interface Chunk {
  id: number;
  source_id: number;
  content: string;
  section: string;
  position: number;
  metadata: Record<string, unknown>;
  created: string;
}

export interface SearchResult extends Chunk {
  distance: number;
  source_title: string;
  source_type: SourceType;
  source_author: string;
}

export interface IngestSource {
  title: string;
  type: SourceType;
  author?: string;
  metadata?: Record<string, unknown>;
}

export interface IngestChunk {
  content: string;
  section?: string;
  position: number;
  metadata?: Record<string, unknown>;
}

export class MediaStorage {
  private db: Database;

  constructor(dbPath: string) {
    this.db = createDatabase(dbPath);
    this.init();
  }

  private init(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS sources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        type TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT '',
        metadata TEXT NOT NULL DEFAULT '{}',
        created TEXT NOT NULL,
        updated TEXT NOT NULL
      )
    `);
    this.db.run(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_sources_title_type ON sources(title, type)
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
        content TEXT NOT NULL,
        section TEXT NOT NULL DEFAULT '',
        position INTEGER NOT NULL,
        metadata TEXT NOT NULL DEFAULT '{}',
        created TEXT NOT NULL
      )
    `);
    this.db.run(`
      CREATE INDEX IF NOT EXISTS idx_chunks_source_position ON chunks(source_id, position)
    `);
    this.db.run(`
      CREATE VIRTUAL TABLE IF NOT EXISTS chunk_vecs USING vec0(
        embedding float[${EMBEDDING_DIMS}]
      )
    `);
    this.db.run(`
      CREATE VIRTUAL TABLE IF NOT EXISTS chunk_fts USING fts5(content, section)
    `);
  }

  ingest(source: IngestSource, chunks: Array<{ chunk: IngestChunk; embedding: Float32Array }>): number {
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      // Dedup: find existing source with same title+type
      const existing = this.db.query(
        "SELECT id FROM sources WHERE title = ? AND type = ?"
      ).get(source.title, source.type) as { id: number } | null;

      if (existing) {
        // Collect chunk IDs for vector/fts cleanup
        const chunkRows = this.db.query(
          "SELECT id FROM chunks WHERE source_id = ?"
        ).all(existing.id) as Array<{ id: number }>;

        for (const row of chunkRows) {
          this.db.run("DELETE FROM chunk_vecs WHERE rowid = ?", [row.id]);
          this.db.run("DELETE FROM chunk_fts WHERE rowid = ?", [row.id]);
        }
        // CASCADE deletes chunks
        this.db.run("DELETE FROM sources WHERE id = ?", [existing.id]);
      }

      // Insert source
      const result = this.db.run(
        "INSERT INTO sources (title, type, author, metadata, created, updated) VALUES (?, ?, ?, ?, ?, ?)",
        [source.title, source.type, source.author || "", JSON.stringify(source.metadata || {}), now, now]
      );
      const sourceId = Number(result.lastInsertRowid);

      // Insert chunks
      for (const { chunk, embedding } of chunks) {
        const chunkResult = this.db.run(
          "INSERT INTO chunks (source_id, content, section, position, metadata, created) VALUES (?, ?, ?, ?, ?, ?)",
          [sourceId, chunk.content, chunk.section || "", chunk.position, JSON.stringify(chunk.metadata || {}), now]
        );
        const chunkId = Number(chunkResult.lastInsertRowid);
        this.db.run(
          "INSERT INTO chunk_vecs (rowid, embedding) VALUES (?, ?)",
          [chunkId, Buffer.from(embedding.buffer)]
        );
        this.db.run(
          "INSERT INTO chunk_fts (rowid, content, section) VALUES (?, ?, ?)",
          [chunkId, chunk.content, chunk.section || ""]
        );
      }

      return sourceId;
    });
    return tx();
  }

  private static KEYWORD_BOOST = 0.85;

  search(embedding: Float32Array, limit: number = 10, sourceType?: SourceType, query?: string): SearchResult[] {
    const vecBuf = Buffer.from(embedding.buffer);
    const fetchK = sourceType ? limit * 3 : limit;

    // 1. Vector KNN search
    const vecRows = this.db.query(`
      SELECT rowid, distance
      FROM chunk_vecs
      WHERE embedding MATCH ?
      AND k = ?
      ORDER BY distance
    `).all(vecBuf, fetchK) as Array<{ rowid: number; distance: number }>;

    const distMap = new Map<number, number>();
    for (const r of vecRows) {
      distMap.set(r.rowid, r.distance);
    }

    // 2. Hybrid: keyword search (if query provided)
    if (query) {
      const extraIds = new Set<number>();
      for (const id of this.ftsSearch(query, limit)) extraIds.add(id);

      // Compute real distances for entries not in vector results
      const missing = [...extraIds].filter(id => !distMap.has(id));
      if (missing.length > 0) {
        const stmt = this.db.query("SELECT embedding FROM chunk_vecs WHERE rowid = ?");
        for (const id of missing) {
          const row = stmt.get(id) as { embedding: Uint8Array } | null;
          if (row) {
            distMap.set(id, l2Distance(embedding, new Float32Array(new Uint8Array(row.embedding).buffer)));
          }
        }
      }

      // Boost keyword-matched entries
      for (const id of extraIds) {
        if (distMap.has(id)) {
          distMap.set(id, distMap.get(id)! * MediaStorage.KEYWORD_BOOST);
        }
      }
    }

    if (distMap.size === 0) return [];

    // 3. Fetch chunk + source metadata
    const ids = Array.from(distMap.keys());
    const placeholders = ids.map(() => "?").join(",");
    let metaQuery = `
      SELECT c.id, c.source_id, c.content, c.section, c.position, c.metadata, c.created,
             s.title as source_title, s.type as source_type, s.author as source_author
      FROM chunks c
      JOIN sources s ON c.source_id = s.id
      WHERE c.id IN (${placeholders})
    `;
    const params: any[] = [...ids];
    if (sourceType) {
      metaQuery += " AND s.type = ?";
      params.push(sourceType);
    }

    const rows = this.db.query(metaQuery).all(...params) as any[];
    return rows
      .map((r: any) => ({
        id: r.id as number,
        source_id: r.source_id as number,
        content: r.content as string,
        section: r.section as string,
        position: r.position as number,
        metadata: JSON.parse(r.metadata) as Record<string, unknown>,
        created: r.created as string,
        distance: distMap.get(r.id)!,
        source_title: r.source_title as string,
        source_type: r.source_type as SourceType,
        source_author: r.source_author as string,
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, limit);
  }

  private ftsSearch(query: string, limit: number): number[] {
    const words = query
      .split(/\s+/)
      .map(w => w.replace(/[^a-zA-Z0-9_-]/g, ""))
      .filter(w => w.length > 1);
    if (words.length === 0) return [];

    const ftsQuery = words.map(w => `"${w}"`).join(" OR ");
    try {
      const rows = this.db.query(
        "SELECT rowid FROM chunk_fts WHERE chunk_fts MATCH ? ORDER BY rank LIMIT ?"
      ).all(ftsQuery, limit) as Array<{ rowid: number }>;
      return rows.map(r => r.rowid);
    } catch {
      return [];
    }
  }

  sources(type?: SourceType, limit: number = 20): Source[] {
    let query = "SELECT id, title, type, author, metadata, created, updated FROM sources";
    const params: any[] = [];
    if (type) {
      query += " WHERE type = ?";
      params.push(type);
    }
    query += " ORDER BY id DESC LIMIT ?";
    params.push(limit);
    const rows = this.db.query(query).all(...params) as any[];
    return rows.map((r: any) => ({
      id: r.id as number,
      title: r.title as string,
      type: r.type as SourceType,
      author: r.author as string,
      metadata: JSON.parse(r.metadata) as Record<string, unknown>,
      created: r.created as string,
      updated: r.updated as string,
    }));
  }

  context(chunkId: number, window: number = 2): Chunk[] {
    // Find the chunk to get its source_id and position
    const target = this.db.query(
      "SELECT source_id, position FROM chunks WHERE id = ?"
    ).get(chunkId) as { source_id: number; position: number } | null;

    if (!target) return [];

    const minPos = target.position - window;
    const maxPos = target.position + window;

    const rows = this.db.query(`
      SELECT id, source_id, content, section, position, metadata, created
      FROM chunks
      WHERE source_id = ? AND position >= ? AND position <= ?
      ORDER BY position
    `).all(target.source_id, minPos, maxPos) as any[];

    return rows.map((r: any) => ({
      id: r.id as number,
      source_id: r.source_id as number,
      content: r.content as string,
      section: r.section as string,
      position: r.position as number,
      metadata: JSON.parse(r.metadata) as Record<string, unknown>,
      created: r.created as string,
    }));
  }

  getSource(id: number): Source | null {
    const row = this.db.query(
      "SELECT id, title, type, author, metadata, created, updated FROM sources WHERE id = ?"
    ).get(id) as any;
    if (!row) return null;
    return {
      id: row.id as number,
      title: row.title as string,
      type: row.type as SourceType,
      author: row.author as string,
      metadata: JSON.parse(row.metadata) as Record<string, unknown>,
      created: row.created as string,
      updated: row.updated as string,
    };
  }

  deleteSource(id: number): boolean {
    const tx = this.db.transaction(() => {
      // Get chunk IDs for vec/fts cleanup
      const chunkRows = this.db.query(
        "SELECT id FROM chunks WHERE source_id = ?"
      ).all(id) as Array<{ id: number }>;

      for (const row of chunkRows) {
        this.db.run("DELETE FROM chunk_vecs WHERE rowid = ?", [row.id]);
        this.db.run("DELETE FROM chunk_fts WHERE rowid = ?", [row.id]);
      }

      const result = this.db.run("DELETE FROM sources WHERE id = ?", [id]);
      return result.changes > 0;
    });
    return tx();
  }

  sourceChunkCount(sourceId: number): number {
    return (this.db.query(
      "SELECT COUNT(*) as count FROM chunks WHERE source_id = ?"
    ).get(sourceId) as any).count;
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
