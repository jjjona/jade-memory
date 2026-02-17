import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { JournalStorage } from "../src/storage";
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

describe("JournalStorage", () => {
  let storage: JournalStorage;

  beforeEach(() => {
    storage = new JournalStorage(":memory:");
  });

  afterEach(() => {
    storage.close();
  });

  test("write returns an id", () => {
    const id = storage.write("my first entry", randomEmbedding());
    expect(id).toBeGreaterThan(0);
  });

  test("write multiple entries returns incrementing ids", () => {
    const id1 = storage.write("entry one", randomEmbedding());
    const id2 = storage.write("entry two", randomEmbedding());
    expect(id2).toBeGreaterThan(id1);
  });

  test("search returns entries by similarity", () => {
    const emb = randomEmbedding();
    storage.write("close match", similarEmbedding(emb, 0.01));
    storage.write("far match", randomEmbedding());

    const results = storage.search(emb, 10);
    expect(results.length).toBe(2);
    expect(results[0].content).toBe("close match");
    expect(results[0].distance).toBeLessThan(results[1].distance);
  });

  test("search respects limit", () => {
    const emb = randomEmbedding();
    for (let i = 0; i < 5; i++) {
      storage.write(`entry ${i}`, similarEmbedding(emb, 0.01));
    }
    const results = storage.search(emb, 3);
    expect(results.length).toBe(3);
  });

  test("search returns created timestamp", () => {
    const emb = randomEmbedding();
    storage.write("timestamped", similarEmbedding(emb));
    const results = storage.search(emb, 1);
    expect(results[0].created).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test("recent returns entries in reverse chronological order", () => {
    storage.write("first", randomEmbedding());
    storage.write("second", randomEmbedding());
    storage.write("third", randomEmbedding());

    const results = storage.recent(10);
    expect(results.length).toBe(3);
    expect(results[0].content).toBe("third");
    expect(results[2].content).toBe("first");
  });

  test("recent respects limit", () => {
    for (let i = 0; i < 5; i++) {
      storage.write(`entry ${i}`, randomEmbedding());
    }
    const results = storage.recent(2);
    expect(results.length).toBe(2);
  });

  test("recent returns empty array when no entries", () => {
    const results = storage.recent(10);
    expect(results).toEqual([]);
  });
});
