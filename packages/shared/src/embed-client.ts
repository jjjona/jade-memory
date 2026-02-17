import type { EmbedResponse } from "./types";

const EMBEDDINGS_URL = process.env.EMBEDDINGS_URL || "http://localhost:3102";

export async function getEmbedding(text: string): Promise<Float32Array> {
  const res = await fetch(`${EMBEDDINGS_URL}/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(`Embedding request failed: ${res.status}`);
  const data: EmbedResponse = await res.json();
  return new Float32Array(data.embeddings[0]);
}

export async function getEmbeddings(texts: string[]): Promise<Float32Array[]> {
  const res = await fetch(`${EMBEDDINGS_URL}/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: texts }),
  });
  if (!res.ok) throw new Error(`Embedding request failed: ${res.status}`);
  const data: EmbedResponse = await res.json();
  return data.embeddings.map((e) => new Float32Array(e));
}
