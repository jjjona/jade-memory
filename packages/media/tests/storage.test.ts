import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { MediaStorage } from "../src/storage";
import type { IngestSource, IngestChunk } from "../src/storage";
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

function makeSource(overrides?: Partial<IngestSource>): IngestSource {
  return {
    title: "Test Book",
    type: "book",
    author: "Test Author",
    metadata: {},
    ...overrides,
  };
}

function makeChunks(count: number, embedBase?: Float32Array): Array<{ chunk: IngestChunk; embedding: Float32Array }> {
  const base = embedBase || randomEmbedding();
  return Array.from({ length: count }, (_, i) => ({
    chunk: {
      content: `Chunk content ${i}`,
      section: `Chapter ${Math.floor(i / 3) + 1}`,
      position: i,
      metadata: {},
    },
    embedding: similarEmbedding(base, 0.01),
  }));
}

describe("MediaStorage", () => {
  let storage: MediaStorage;

  beforeEach(() => {
    storage = new MediaStorage(":memory:");
  });

  afterEach(() => {
    storage.close();
  });

  // --- Ingest ---

  test("ingest creates source and returns source id", () => {
    const sourceId = storage.ingest(makeSource(), makeChunks(3));
    expect(sourceId).toBeGreaterThan(0);
  });

  test("ingest stores all chunks", () => {
    const sourceId = storage.ingest(makeSource(), makeChunks(5));
    expect(storage.sourceChunkCount(sourceId)).toBe(5);
  });

  test("ingest with empty chunks still creates source", () => {
    const sourceId = storage.ingest(makeSource(), []);
    expect(sourceId).toBeGreaterThan(0);
    const src = storage.getSource(sourceId);
    expect(src).not.toBeNull();
    expect(src!.title).toBe("Test Book");
  });

  // --- Dedup ---

  test("re-ingest same title+type replaces all data", () => {
    const source = makeSource({ title: "Dedup Book" });
    const id1 = storage.ingest(source, makeChunks(3));
    const id2 = storage.ingest(source, makeChunks(5));
    // New source ID (old one deleted)
    expect(id2).not.toBe(id1);
    expect(storage.getSource(id1)).toBeNull();
    expect(storage.sourceChunkCount(id2)).toBe(5);
  });

  test("different title does not trigger dedup", () => {
    const id1 = storage.ingest(makeSource({ title: "Book A" }), makeChunks(2));
    const id2 = storage.ingest(makeSource({ title: "Book B" }), makeChunks(2));
    expect(storage.getSource(id1)).not.toBeNull();
    expect(storage.getSource(id2)).not.toBeNull();
  });

  test("same title different type does not trigger dedup", () => {
    const id1 = storage.ingest(makeSource({ title: "Same Title", type: "book" }), makeChunks(2));
    const id2 = storage.ingest(makeSource({ title: "Same Title", type: "transcript" }), makeChunks(2));
    expect(storage.getSource(id1)).not.toBeNull();
    expect(storage.getSource(id2)).not.toBeNull();
  });

  // --- Sources ---

  test("sources lists all sources", () => {
    storage.ingest(makeSource({ title: "A" }), makeChunks(1));
    storage.ingest(makeSource({ title: "B" }), makeChunks(1));
    const result = storage.sources();
    expect(result.length).toBe(2);
  });

  test("sources filters by type", () => {
    storage.ingest(makeSource({ title: "Book", type: "book" }), makeChunks(1));
    storage.ingest(makeSource({ title: "Transcript", type: "transcript" }), makeChunks(1));
    const books = storage.sources("book");
    expect(books.length).toBe(1);
    expect(books[0].type).toBe("book");
  });

  test("sources respects limit", () => {
    for (let i = 0; i < 5; i++) {
      storage.ingest(makeSource({ title: `Source ${i}` }), makeChunks(1));
    }
    const result = storage.sources(undefined, 3);
    expect(result.length).toBe(3);
  });

  test("sources returns newest first", () => {
    storage.ingest(makeSource({ title: "Old" }), makeChunks(1));
    storage.ingest(makeSource({ title: "New" }), makeChunks(1));
    const result = storage.sources();
    expect(result[0].title).toBe("New");
  });

  // --- getSource ---

  test("getSource returns source with all fields", () => {
    const id = storage.ingest(
      makeSource({ title: "Full Source", author: "Jane", metadata: { isbn: "123" } }),
      makeChunks(1)
    );
    const src = storage.getSource(id);
    expect(src).not.toBeNull();
    expect(src!.title).toBe("Full Source");
    expect(src!.author).toBe("Jane");
    expect(src!.type).toBe("book");
    expect(src!.metadata).toEqual({ isbn: "123" });
    expect(src!.created).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test("getSource returns null for nonexistent id", () => {
    expect(storage.getSource(9999)).toBeNull();
  });

  // --- deleteSource ---

  test("deleteSource removes source and all chunks", () => {
    const emb = randomEmbedding();
    const id = storage.ingest(makeSource(), makeChunks(5, emb));
    expect(storage.deleteSource(id)).toBe(true);
    expect(storage.getSource(id)).toBeNull();
    // Chunks should be gone — search should not find them
    const results = storage.search(emb, 10);
    expect(results.length).toBe(0);
  });

  test("deleteSource returns false for nonexistent id", () => {
    expect(storage.deleteSource(9999)).toBe(false);
  });

  // --- Search ---

  test("search returns chunks ranked by similarity", () => {
    const emb = randomEmbedding();
    storage.ingest(makeSource({ title: "Close Book" }), [
      { chunk: { content: "close chunk", section: "Ch 1", position: 0 }, embedding: similarEmbedding(emb, 0.01) },
    ]);
    storage.ingest(makeSource({ title: "Far Book" }), [
      { chunk: { content: "far chunk", section: "Ch 1", position: 0 }, embedding: randomEmbedding() },
    ]);

    const results = storage.search(emb, 10);
    expect(results.length).toBe(2);
    expect(results[0].content).toBe("close chunk");
    expect(results[0].distance).toBeLessThan(results[1].distance);
  });

  test("search includes source metadata", () => {
    const emb = randomEmbedding();
    storage.ingest(makeSource({ title: "My Book", author: "Author" }), [
      { chunk: { content: "some text", section: "Ch 1", position: 0 }, embedding: similarEmbedding(emb) },
    ]);

    const results = storage.search(emb, 10);
    expect(results[0].source_title).toBe("My Book");
    expect(results[0].source_type).toBe("book");
    expect(results[0].source_author).toBe("Author");
  });

  test("search filters by source_type", () => {
    const emb = randomEmbedding();
    storage.ingest(makeSource({ title: "A Book", type: "book" }), [
      { chunk: { content: "book chunk", section: "Ch 1", position: 0 }, embedding: similarEmbedding(emb, 0.01) },
    ]);
    storage.ingest(makeSource({ title: "A Transcript", type: "transcript" }), [
      { chunk: { content: "transcript chunk", section: "00:00", position: 0 }, embedding: similarEmbedding(emb, 0.01) },
    ]);

    const results = storage.search(emb, 10, "book");
    expect(results.length).toBe(1);
    expect(results[0].source_type).toBe("book");
  });

  test("search respects limit", () => {
    const emb = randomEmbedding();
    storage.ingest(makeSource(), makeChunks(10, emb));
    const results = storage.search(emb, 3);
    expect(results.length).toBe(3);
  });

  test("search with query boosts keyword matches (hybrid)", () => {
    const queryEmb = new Float32Array(EMBEDDING_DIMS);
    for (let i = 0; i < EMBEDDING_DIMS; i++) queryEmb[i] = 1.0;

    const oppositeEmb = new Float32Array(EMBEDDING_DIMS);
    for (let i = 0; i < EMBEDDING_DIMS; i++) oppositeEmb[i] = -1.0;

    // Close to query but unrelated content
    storage.ingest(makeSource({ title: "Close Source" }), [
      { chunk: { content: "random unrelated text", section: "Ch 1", position: 0 }, embedding: similarEmbedding(queryEmb, 0.05) },
    ]);

    // Far from query but matching keyword
    storage.ingest(makeSource({ title: "Far Source" }), [
      { chunk: { content: "deploy kubernetes cluster", section: "Ch 1", position: 0 }, embedding: oppositeEmb },
    ]);

    // Hybrid search — keyword match should surface the far chunk
    const results = storage.search(queryEmb, 10, undefined, "deploy kubernetes");
    expect(results.map(r => r.content)).toContain("deploy kubernetes cluster");
  });

  test("search without query does pure vector search", () => {
    const emb = randomEmbedding();
    storage.ingest(makeSource(), makeChunks(3, emb));
    const results = storage.search(emb, 10);
    expect(results.length).toBe(3);
  });

  // --- Context ---

  test("context returns surrounding chunks by position", () => {
    const emb = randomEmbedding();
    const chunks = makeChunks(7, emb);
    const sourceId = storage.ingest(makeSource(), chunks);

    // Get chunk at position 3 (the 4th chunk)
    const searchResults = storage.search(emb, 100);
    const targetChunk = searchResults.find(r => r.position === 3);
    expect(targetChunk).toBeDefined();

    const ctx = storage.context(targetChunk!.id, 2);
    // Should return positions 1,2,3,4,5 (±2 window)
    expect(ctx.length).toBe(5);
    expect(ctx.map(c => c.position)).toEqual([1, 2, 3, 4, 5]);
  });

  test("context at start of document clips correctly", () => {
    const emb = randomEmbedding();
    const chunks = makeChunks(5, emb);
    const sourceId = storage.ingest(makeSource(), chunks);

    const searchResults = storage.search(emb, 100);
    const firstChunk = searchResults.find(r => r.position === 0);
    expect(firstChunk).toBeDefined();

    const ctx = storage.context(firstChunk!.id, 2);
    // Should return positions 0,1,2
    expect(ctx.map(c => c.position)).toEqual([0, 1, 2]);
  });

  test("context at end of document clips correctly", () => {
    const emb = randomEmbedding();
    const chunks = makeChunks(5, emb);
    const sourceId = storage.ingest(makeSource(), chunks);

    const searchResults = storage.search(emb, 100);
    const lastChunk = searchResults.find(r => r.position === 4);
    expect(lastChunk).toBeDefined();

    const ctx = storage.context(lastChunk!.id, 2);
    // Should return positions 2,3,4
    expect(ctx.map(c => c.position)).toEqual([2, 3, 4]);
  });

  test("context with default window of 2", () => {
    const emb = randomEmbedding();
    const chunks = makeChunks(10, emb);
    storage.ingest(makeSource(), chunks);

    const searchResults = storage.search(emb, 100);
    const midChunk = searchResults.find(r => r.position === 5);
    expect(midChunk).toBeDefined();

    const ctx = storage.context(midChunk!.id);
    expect(ctx.length).toBe(5); // positions 3,4,5,6,7
  });

  test("context returns empty for nonexistent chunk", () => {
    const ctx = storage.context(9999);
    expect(ctx).toEqual([]);
  });
});
