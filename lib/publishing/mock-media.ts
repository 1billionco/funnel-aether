import sharp from "sharp";

export const MAX_MEDIA_INPUT = 512 * 1024;
export const MAX_MEDIA_DIMENSION = 2048;

/** The only supported visual is a canonical server-decoded/re-encoded PNG.
 * Never accept an external reference, SVG, GIF, animation, or metadata.
 */
export async function canonicalMockMedia(file: File) {
  if (
    !["image/png", "image/jpeg"].includes(file.type) ||
    file.size < 16 ||
    file.size > MAX_MEDIA_INPUT
  )
    throw new Error("Upload a PNG or JPEG under 512 KB.");
  const input = Buffer.from(await file.arrayBuffer());
  const image = sharp(input, { limitInputPixels: MAX_MEDIA_DIMENSION ** 2, failOn: "warning" });
  const m = await image.metadata();
  if (
    !["png", "jpeg"].includes(m.format ?? "") ||
    (file.type === "image/png" ? m.format !== "png" : m.format !== "jpeg") ||
    !m.width ||
    !m.height ||
    m.width > MAX_MEDIA_DIMENSION ||
    m.height > MAX_MEDIA_DIMENSION ||
    (m.pages ?? 1) !== 1
  )
    throw new Error("Use a single PNG or JPEG no larger than 2048 × 2048.");
  const { data, info } = await image
    .rotate()
    .png({ compressionLevel: 9 })
    .toBuffer({ resolveWithObject: true });
  if (data.length > MAX_MEDIA_INPUT) throw new Error("The prepared image is too large.");
  return { png: data.toString("base64"), width: info.width, height: info.height };
}
