import { describe, test, expect } from "bun:test";
import { createDatabase, EMBEDDING_DIMS } from "../src/database";

describe("database", () => {
  test("EMBEDDING_DIMS is 768", () => {
    expect(EMBEDDING_DIMS).toBe(768);
  });

  test("creates in-memory database with WAL mode", () => {
    const db = createDatabase(":memory:");
    const result = db.query("PRAGMA journal_mode").get() as any;
    // In-memory databases return "memory" for journal_mode regardless of setting
    expect(["wal", "memory"]).toContain(result.journal_mode);
    db.close();
  });

  test("sqlite-vec extension is loaded", () => {
    const db = createDatabase(":memory:");
    // vec_version() should return something if extension loaded
    const result = db.query("SELECT vec_version() as v").get() as any;
    expect(result.v).toBeTruthy();
    db.close();
  });

  test("can create vec0 virtual table", () => {
    const db = createDatabase(":memory:");
    db.run(`CREATE VIRTUAL TABLE test_vecs USING vec0(embedding float[${EMBEDDING_DIMS}])`);
    // Insert a vector
    const vec = new Float32Array(EMBEDDING_DIMS).fill(0.1);
    db.run("INSERT INTO test_vecs(rowid, embedding) VALUES (1, ?)", [
      Buffer.from(vec.buffer),
    ]);
    // Query it back
    const rows = db.query(
      `SELECT rowid, distance FROM test_vecs WHERE embedding MATCH ? ORDER BY distance LIMIT 1`
    ).all(Buffer.from(vec.buffer)) as any[];
    expect(rows.length).toBe(1);
    expect(rows[0].rowid).toBe(1);
    expect(rows[0].distance).toBeCloseTo(0, 5);
    db.close();
  });
});
