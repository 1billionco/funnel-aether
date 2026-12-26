import type { EmbeddingProvider } from "./provider";

const ENDPOINT = "https://api.voyageai.com/v1/embeddings";
const BATCH = 64;

/** Voyage AI embeddings over REST (spec §3: voyage-4-lite, output_dimension 1024). */
export class VoyageEmbeddingProvider implements EmbeddingProvider {
  readonly isMock = false;
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    readonly dimensions: number,
  ) {}

  async embed(texts: string[], inputType: "document" | "query") {
    const vectors: number[][] = [];
    let totalTokens = 0;
    for (let i = 0; i < texts.length; i += BATCH) {
      const batch = texts.slice(i, i + BATCH);
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          input: batch,
          model: this.model,
          input_type: inputType,
          output_dimension: this.dimensions,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        throw new Error(`Voyage embeddings failed (${res.status})`);
      }
      const json = (await res.json()) as {
        data: { embedding: number[]; index: number }[];
        usage?: { total_tokens?: number };
      };
      // Reject incomplete or misaligned batches before a caller changes stored vectors.
      if (!Array.isArray(json.data) || json.data.length !== batch.length)
        throw new Error("Incomplete embedding batch");
      const ordered = [...json.data].sort((a, b) => a.index - b.index);
      for (const [index, d] of ordered.entries()) {
        if (
          d.index !== index ||
          !Array.isArray(d.embedding) ||
          d.embedding.length !== this.dimensions ||
          !d.embedding.every(Number.isFinite)
        ) {
          throw new Error("Invalid embedding response");
        }
        vectors.push(d.embedding);
      }
      totalTokens += json.usage?.total_tokens ?? 0;
    }
    return { vectors, totalTokens };
  }
}
