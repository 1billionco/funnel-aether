import { z } from "zod";
import { createSupabaseServiceClient } from "../lib/db/service";
import { reembedBrand } from "../lib/brand-voice/process";
import { getEmbeddingProvider } from "../lib/embeddings";

async function main() {
  const [org, brand, flag] = process.argv.slice(2);
  const orgId = z.uuid().parse(org);
  const brandId = z.uuid().parse(brand);
  const provider = getEmbeddingProvider();
  if (provider.isMock || provider.model === "mock")
    throw new Error("Configure Voyage before re-indexing");
  const db = createSupabaseServiceClient();
  if (!db) throw new Error("Missing Supabase configuration");
  const { count, error } = await db
    .from("brand_chunks")
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId)
    .eq("brand_id", brandId)
    .neq("embedding_model", provider.model);
  if (error) throw error;
  console.log({ model: provider.model, staleChunks: count, apply: flag === "--apply" });
  if (count && flag === "--apply") console.log(await reembedBrand(db, orgId, brandId));
}
main().catch(() => {
  console.error("Re-indexing failed. Verify IDs, provider configuration and database access.");
  process.exitCode = 1;
});
