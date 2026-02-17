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

  test("list returns entries in reverse order", () => {
    storage.store("first", "fact", [], randomEmbedding());
    storage.store("second", "decision", [], randomEmbedding());
    storage.store("third", "general", [], randomEmbedding());

    const results = storage.list(10, 0);
    expect(results.length).toBe(3);
    expect(results[0].content).toBe("third");
    expect(results[2].content).toBe("first");
  });

  test("list paginates with limit and offset", () => {
    for (let i = 0; i < 5; i++) {
      storage.store(`entry ${i}`, "general", [], randomEmbedding());
    }

    const page1 = storage.list(2, 0);
    expect(page1.length).toBe(2);
    expect(page1[0].content).toBe("entry 4");

    const page2 = storage.list(2, 2);
    expect(page2.length).toBe(2);
    expect(page2[0].content).toBe("entry 2");
  });

  test("list filters by type", () => {
    storage.store("a fact", "fact", [], randomEmbedding());
    storage.store("a decision", "decision", [], randomEmbedding());
    storage.store("another fact", "fact", [], randomEmbedding());

    const results = storage.list(10, 0, "fact");
    expect(results.length).toBe(2);
    expect(results.every(r => r.type === "fact")).toBe(true);
  });

  test("count returns total entries", () => {
    expect(storage.count()).toBe(0);
    storage.store("one", "fact", [], randomEmbedding());
    storage.store("two", "decision", [], randomEmbedding());
    expect(storage.count()).toBe(2);
  });

  test("count filters by type", () => {
    storage.store("a fact", "fact", [], randomEmbedding());
    storage.store("a decision", "decision", [], randomEmbedding());
    storage.store("another fact", "fact", [], randomEmbedding());
    expect(storage.count("fact")).toBe(2);
    expect(storage.count("decision")).toBe(1);
  });

  test("get returns single entry by id", () => {
    const id = storage.store("target", "procedure", ["tag1"], randomEmbedding());
    const entry = storage.get(id);
    expect(entry).not.toBeNull();
    expect(entry!.id).toBe(id);
    expect(entry!.content).toBe("target");
    expect(entry!.type).toBe("procedure");
    expect(entry!.tags).toEqual(["tag1"]);
  });

  test("get returns null for nonexistent id", () => {
    expect(storage.get(9999)).toBeNull();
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

  // --- Hybrid recall (vector + keyword) ---

  test("recall with query finds keyword matches missed by vector search", () => {
    // Query embedding: all positive
    const queryEmb = new Float32Array(EMBEDDING_DIMS);
    for (let i = 0; i < EMBEDDING_DIMS; i++) queryEmb[i] = 1.0;

    // Opposite embedding: all negative (maximally far from query)
    const oppositeEmb = new Float32Array(EMBEDDING_DIMS);
    for (let i = 0; i < EMBEDDING_DIMS; i++) oppositeEmb[i] = -1.0;

    // 3 entries close to query embedding
    for (let i = 0; i < 3; i++) {
      storage.store(`close entry ${i}`, "general", [], similarEmbedding(queryEmb, 0.05));
    }

    // 1 entry far from query embedding but matching keywords
    storage.store("deploy checklist steps", "procedure", ["deploy"], oppositeEmb);

    // Pure vector recall — deploy entry should be ranked last (highest distance)
    const pureResults = storage.recall(queryEmb, 3);
    expect(pureResults.map(r => r.content)).not.toContain("deploy checklist steps");

    // Hybrid recall — deploy entry SHOULD appear thanks to keyword match
    const hybridResults = storage.recall(queryEmb, 5, undefined, "deploy checklist");
    expect(hybridResults.map(r => r.content)).toContain("deploy checklist steps");
  });

  test("recall with query boosts entries matching both vector and keyword", () => {
    const queryEmb = new Float32Array(EMBEDDING_DIMS);
    for (let i = 0; i < EMBEDDING_DIMS; i++) queryEmb[i] = 1.0;

    // Two entries equally close to the query embedding
    const emb1 = similarEmbedding(queryEmb, 0.01);
    const emb2 = similarEmbedding(queryEmb, 0.01);
    storage.store("network topology diagram", "fact", ["infra"], emb1);
    storage.store("unrelated but close embedding", "fact", [], emb2);

    // Hybrid recall with keyword matching first entry
    const results = storage.recall(queryEmb, 10, undefined, "network topology");
    const first = results.find(r => r.content === "network topology diagram")!;
    const second = results.find(r => r.content === "unrelated but close embedding")!;
    // The keyword-matched entry should have a lower (better) distance due to boost
    expect(first.distance).toBeLessThan(second.distance);
  });

  test("recall with query matching type name includes type-matched entries", () => {
    const queryEmb = new Float32Array(EMBEDDING_DIMS);
    for (let i = 0; i < EMBEDDING_DIMS; i++) queryEmb[i] = 1.0;

    const oppositeEmb = new Float32Array(EMBEDDING_DIMS);
    for (let i = 0; i < EMBEDDING_DIMS; i++) oppositeEmb[i] = -1.0;

    // Close entries (general type)
    for (let i = 0; i < 5; i++) {
      storage.store(`general entry ${i}`, "general", [], similarEmbedding(queryEmb, 0.05));
    }

    // Far entry but with matching type
    storage.store("fix for segfault in parser", "troubleshooting", [], oppositeEmb);

    // Query containing type name "troubleshooting"
    const results = storage.recall(queryEmb, 6, undefined, "troubleshooting");
    expect(results.map(r => r.content)).toContain("fix for segfault in parser");
  });

  test("recall with query still works when query has no keyword matches", () => {
    const emb = randomEmbedding();
    storage.store("some content", "fact", [], similarEmbedding(emb, 0.01));
    storage.store("other content", "fact", [], similarEmbedding(emb, 0.02));

    // Query with text that matches nothing — should still return vector results
    const results = storage.recall(emb, 10, undefined, "xyznonexistent");
    expect(results.length).toBe(2);
  });

  test("recall without query is backward compatible (pure vector)", () => {
    const emb = randomEmbedding();
    storage.store("entry a", "fact", [], similarEmbedding(emb, 0.01));
    storage.store("entry b", "decision", [], randomEmbedding());

    const results = storage.recall(emb, 10);
    expect(results.length).toBe(2);
    expect(results[0].content).toBe("entry a");
  });
});
