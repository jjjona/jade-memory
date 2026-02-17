import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { KnowledgeStorage } from "../src/storage";
import { EMBEDDING_DIMS } from "@jade-memory/shared";

function randomEmbedding(): Float32Array {
  const arr = new Float32Array(EMBEDDING_DIMS);
  for (let i = 0; i < EMBEDDING_DIMS; i++) arr[i] = Math.random() - 0.5;
  return arr;
}

function similarEmbedding(base: Float32Array, noise: number = 0.01): Float32Array {
  const arr = new Float32Array(EMBEDDING_DIMS);
  for (let i = 0; i < EMBEDDING_DIMS; i++) arr[i] = base[i] + (Math.random() - 0.5) * noise;
  return arr;
}

describe("KnowledgeStorage", () => {
  let storage: KnowledgeStorage;

  beforeEach(() => {
    storage = new KnowledgeStorage(":memory:");
  });

  afterEach(() => {
    storage.close();
  });

  test("store returns an id", () => {
    const id = storage.store("test fact", "fact", ["test"], randomEmbedding());
    expect(id).toBeGreaterThan(0);
  });

  test("store multiple entries returns incrementing ids", () => {
    const id1 = storage.store("fact one", "fact", [], randomEmbedding());
    const id2 = storage.store("fact two", "fact", [], randomEmbedding());
    expect(id2).toBeGreaterThan(id1);
  });

  test("recall returns stored entries by similarity", () => {
    const emb = randomEmbedding();
    storage.store("close match", "fact", ["a"], similarEmbedding(emb, 0.01));
    storage.store("far match", "fact", ["b"], randomEmbedding());

    const results = storage.recall(emb, 10);
    expect(results.length).toBe(2);
    expect(results[0].content).toBe("close match");
    expect(results[0].distance).toBeLessThan(results[1].distance);
  });

  test("recall filters by type", () => {
    const emb = randomEmbedding();
    storage.store("a fact", "fact", [], similarEmbedding(emb, 0.01));
    storage.store("a decision", "decision", [], similarEmbedding(emb, 0.01));

    const results = storage.recall(emb, 10, "fact");
    expect(results.length).toBe(1);
    expect(results[0].type).toBe("fact");
  });

  test("recall respects limit", () => {
    const emb = randomEmbedding();
    for (let i = 0; i < 5; i++) {
      storage.store(`entry ${i}`, "general", [], similarEmbedding(emb, 0.01));
    }

    const results = storage.recall(emb, 3);
    expect(results.length).toBe(3);
  });

  test("recall returns tags as array", () => {
    const emb = randomEmbedding();
    storage.store("tagged", "fact", ["tag1", "tag2"], similarEmbedding(emb));
    const results = storage.recall(emb, 1);
    expect(results[0].tags).toEqual(["tag1", "tag2"]);
  });

  test("recall returns created timestamp", () => {
    const emb = randomEmbedding();
    storage.store("timestamped", "fact", [], similarEmbedding(emb));
    const results = storage.recall(emb, 1);
    expect(results[0].created).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test("forget removes entry", () => {
    const emb = randomEmbedding();
    const id = storage.store("to delete", "fact", [], similarEmbedding(emb));
    const deleted = storage.forget(id);
    expect(deleted).toBe(true);

    const results = storage.recall(emb, 10);
    expect(results.length).toBe(0);
  });

  test("forget returns false for nonexistent id", () => {
    const deleted = storage.forget(9999);
    expect(deleted).toBe(false);
  });
});
