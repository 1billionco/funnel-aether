import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { canonicalMockMedia } from "@/lib/publishing/mock-media";
import { isMockMediaRef } from "@/lib/publishing/mock-media-ref";

const raster = () =>
  sharp({ create: { width: 12, height: 8, channels: 3, background: "#193B55" } })
    .png()
    .toBuffer();
const file = (b: Buffer, mime = "image/png") =>
  new File([new Uint8Array(b)], "demo.png", { type: mime });

describe("canonical mock image", () => {
  it("re-encodes real images and strips trailing data", async () => {
    const original = await raster();
    const payload = Buffer.concat([original, Buffer.from("untrusted-trailer")]);
    const r = await canonicalMockMedia(file(payload));
    const decoded = Buffer.from(r.png, "base64");
    expect(decoded.includes("untrusted-trailer")).toBe(false);
    expect(await sharp(decoded).metadata()).toMatchObject({ format: "png", width: 12, height: 8 });
  });
  it("converts JPEG to safe PNG", async () => {
    const jpg = await sharp(await raster())
      .jpeg()
      .toBuffer();
    expect(await canonicalMockMedia(file(jpg, "image/jpeg"))).toMatchObject({
      width: 12,
      height: 8,
    });
  });
  it("rejects malformed, truncated, SVG, MIME spoof, oversized and out-of-bounds images", async () => {
    const valid = await raster();
    const wide = await sharp({ create: { width: 2049, height: 1, channels: 3, background: "red" } })
      .png()
      .toBuffer();
    for (const bad of [
      file(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")),
      file(valid.subarray(0, 32)),
      file(valid, "image/jpeg"),
      file(Buffer.alloc(524289)),
      file(wide),
      file(Buffer.from("https://example.com/image.png")),
    ])
      await expect(canonicalMockMedia(bad)).rejects.toThrow();
  });
  it("accepts only bounded reference fields, not an arbitrary URL", () => {
    const ref = {
      id: "a0000000-0000-4000-8000-000000000003",
      digest: "a".repeat(64),
      alt: "Test",
      width: 12,
      height: 8,
    };
    expect(isMockMediaRef(ref)).toBe(true);
    expect(isMockMediaRef({ ...ref, id: "https://example.com" })).toBe(false);
    expect(isMockMediaRef({ ...ref, alt: "" })).toBe(false);
    expect(isMockMediaRef({ ...ref, width: 4096 })).toBe(false);
  });
});
