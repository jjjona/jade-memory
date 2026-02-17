import { describe, test, expect, mock, beforeEach, afterEach } from "bun:test";

describe("embed-client", () => {
  const originalFetch = globalThis.fetch;
  let mockFetch: ReturnType<typeof mock>;

  beforeEach(() => {
    mockFetch = mock(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            embeddings: [Array.from({ length: 768 }, () => Math.random())],
          }),
          { headers: { "Content-Type": "application/json" } }
        )
      )
    );
    globalThis.fetch = mockFetch as any;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("getEmbedding returns Float32Array of 768 dims", async () => {
    // Dynamic import to pick up mocked fetch
    const { getEmbedding } = await import("../src/embed-client");
    const result = await getEmbedding("test text");
    expect(result).toBeInstanceOf(Float32Array);
    expect(result.length).toBe(768);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  test("getEmbeddings returns array of Float32Arrays", async () => {
    mockFetch = mock(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            embeddings: [
              Array.from({ length: 768 }, () => Math.random()),
              Array.from({ length: 768 }, () => Math.random()),
            ],
          }),
          { headers: { "Content-Type": "application/json" } }
        )
      )
    );
    globalThis.fetch = mockFetch as any;

    const { getEmbeddings } = await import("../src/embed-client");
    const result = await getEmbeddings(["hello", "world"]);
    expect(result.length).toBe(2);
    expect(result[0]).toBeInstanceOf(Float32Array);
    expect(result[1]).toBeInstanceOf(Float32Array);
  });

  test("throws on non-OK response", async () => {
    mockFetch = mock(() =>
      Promise.resolve(new Response("error", { status: 500 }))
    );
    globalThis.fetch = mockFetch as any;

    const { getEmbedding } = await import("../src/embed-client");
    expect(getEmbedding("test")).rejects.toThrow("500");
  });
});
