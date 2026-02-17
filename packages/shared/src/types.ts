export interface EmbedResponse {
  embeddings: number[][];
}

export type KnowledgeType = "fact" | "preference" | "decision" | "procedure" | "troubleshooting" | "general";
