/**
 * Browser upload to a Supabase Storage signed upload URL, without the 66 KB
 * Supabase client. Mirrors storage-js `uploadToSignedUrl` for a File/Blob
 * (v2.118): PUT multipart to /object/upload/sign/{bucket}/{path}?token=…
 */
export async function uploadToSignedUrl(
  bucket: string,
  path: string,
  token: string,
  file: Blob,
): Promise<{ ok: boolean }> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!base || !key) return { ok: false };
  const clean = path.replace(/^\/|\/$/g, "").replace(/\/+/g, "/");
  const url = new URL(`${base}/storage/v1/object/upload/sign/${bucket}/${clean}`);
  url.searchParams.set("token", token);
  const body = new FormData();
  body.append("cacheControl", "3600");
  body.append("", file);
  try {
    const res = await fetch(url, {
      method: "PUT",
      headers: { apikey: key, authorization: `Bearer ${key}`, "x-upsert": "false" },
      body,
    });
    return { ok: res.ok };
  } catch {
    return { ok: false };
  }
}
