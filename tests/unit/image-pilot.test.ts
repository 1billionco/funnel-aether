import { describe, expect, it, vi, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import sharp from "sharp";
import {
  buildImagePrompt,
  imagePilotEnabled,
  prepareGeneratedImage,
  reservePilotAttempt,
  generatePilotImage,
  PILOT_MODEL,
  CLOUDFLARE_MODEL,
  imagePilotProvider,
} from "@/lib/publishing/image-pilot";

const env = {
  NODE_ENV: "development",
  AETHER_MOCK_PUBLISHING: "1",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  SUPABASE_SERVICE_ROLE_KEY: "test",
  AETHER_IMAGE_PILOT: "1",
  AETHER_IMAGE_PILOT_PROVIDER: "openai",
  AETHER_IMAGE_PILOT_OPENAI_KEY: "fake-test-key",
};
afterEach(() => vi.unstubAllEnvs());
describe("local personal-brand image engine", () => {
  it("requires an explicit flag, isolated local DB and pilot key; denies prod/Netlify", () => {
    expect(imagePilotEnabled(env)).toBe(true);
    for (const overrides of [
      { NODE_ENV: "production" },
      { NETLIFY: "true" },
      { NEXT_PUBLIC_SUPABASE_URL: "https://example.com" },
      { AETHER_IMAGE_PILOT: "0" },
      { AETHER_IMAGE_PILOT_OPENAI_KEY: "" },
    ])
      expect(imagePilotEnabled({ ...env, ...overrides })).toBe(false);
  });
  it("only lets one concurrent attempt reserve the budget", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "image-pilot-"));
    try {
      const marker = path.join(dir, "attempt");
      const res = await Promise.allSettled([
        reservePilotAttempt(marker),
        reservePilotAttempt(marker),
        reservePilotAttempt(marker),
      ]);
      expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      await expect(reservePilotAttempt(marker)).rejects.toThrow();
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
  it("bounds and serializes design context without passing credentials", () => {
    const prompt = buildImagePrompt({
      brandName: "Joshua",
      audience: "Marketers",
      offer: "Insights",
      title: "AI oversight",
      body: "a".repeat(3000),
      direction: "navy/teal",
    });
    expect(prompt).toContain("Joshua");
    expect(prompt).toContain("navy/teal");
    expect(prompt).not.toContain("a".repeat(2001));
  });
  it("accepts bounded raster and rejects non-raster or huge images", async () => {
    const png = await sharp({ create: { width: 24, height: 24, channels: 3, background: "navy" } })
      .png()
      .toBuffer();
    expect(await prepareGeneratedImage(png.toString("base64"))).toMatchObject({
      width: 24,
      height: 24,
    });
    await expect(
      prepareGeneratedImage(
        Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>").toString("base64"),
      ),
    ).rejects.toThrow();
    const huge = await sharp({
      create: { width: 2049, height: 10, channels: 3, background: "red" },
    })
      .png()
      .toBuffer();
    await expect(prepareGeneratedImage(huge.toString("base64"))).rejects.toThrow();
  });
  it("uses one fixed provider call with bounded output and no redirects", async () => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const png = await sharp({ create: { width: 24, height: 24, channels: 3, background: "navy" } })
      .png()
      .toBuffer();
    const mock = vi.fn(async () => Response.json({ data: [{ b64_json: png.toString("base64") }] }));
    expect(
      await generatePilotImage("A visual", "actor", "openai", mock as typeof fetch),
    ).toMatchObject({
      width: 24,
      height: 24,
    });
    expect(mock).toHaveBeenCalledTimes(1);
    const [url, opts] = mock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/images/generations");
    expect(opts.redirect).toBe("error");
    expect(JSON.parse(String(opts.body))).toMatchObject({
      model: PILOT_MODEL,
      n: 1,
      quality: "low",
      output_format: "png",
    });
    expect(String(opts.body)).not.toContain("fake-test-key");
  });
  it("does not make any request when disabled", async () => {
    vi.stubEnv("AETHER_IMAGE_PILOT", "0");
    const mock = vi.fn();
    await expect(generatePilotImage("visual", "actor", "openai", mock)).rejects.toThrow();
    expect(mock).not.toHaveBeenCalled();
  });
  it("rejects provider errors and multiple outputs without retry", async () => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    for (const res of [new Response("error", { status: 429 }), Response.json({ data: [{}, {}] })]) {
      const mock = vi.fn(async () => res);
      await expect(
        generatePilotImage("visual", "actor", "openai", mock as typeof fetch),
      ).rejects.toThrow();
      expect(mock).toHaveBeenCalledTimes(1);
    }
  });
  it("uses only the selected free Cloudflare provider, with a bounded multipart request", async () => {
    const cf = {
      ...env,
      AETHER_IMAGE_PILOT_PROVIDER: "cloudflare",
      AETHER_IMAGE_PILOT_CF_FREE_ONLY: "1",
      AETHER_IMAGE_PILOT_CF_ACCOUNT_ID: "a".repeat(32),
      AETHER_IMAGE_PILOT_CF_TOKEN: "test-token",
    };
    expect(imagePilotProvider(cf)).toBe("cloudflare");
    expect(imagePilotProvider({ ...cf, AETHER_IMAGE_PILOT_CF_TOKEN: "" })).toBeNull();
    expect(imagePilotProvider({ ...cf, AETHER_IMAGE_PILOT_CF_FREE_ONLY: "0" })).toBeNull();
    expect(imagePilotProvider({ ...cf, AETHER_IMAGE_PILOT_CF_ACCOUNT_ID: "../bad" })).toBeNull();
    for (const [k, v] of Object.entries(cf)) vi.stubEnv(k, v);
    const png = await sharp({ create: { width: 24, height: 24, channels: 3, background: "navy" } })
      .png()
      .toBuffer();
    const mock = vi.fn(async () =>
      Response.json({ success: true, result: { image: png.toString("base64") } }),
    );
    await expect(
      generatePilotImage("visual", "actor", "openai", mock as typeof fetch),
    ).rejects.toThrow();
    expect(mock).not.toHaveBeenCalled();
    expect(
      await generatePilotImage("visual", "actor", "cloudflare", mock as typeof fetch),
    ).toMatchObject({ width: 24, height: 24 });
    const [url, opts] = mock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      "https://api.cloudflare.com/client/v4/accounts/" +
        "a".repeat(32) +
        "/ai/run/" +
        CLOUDFLARE_MODEL,
    );
    expect(opts.body).toBeInstanceOf(FormData);
    expect((opts.body as FormData).get("width")).toBe("1024");
    expect((opts.body as FormData).get("height")).toBe("1024");
    expect(opts.redirect).toBe("error");
    const rateLimited = vi.fn(async () => new Response("quota reached", { status: 429 }));
    await expect(
      generatePilotImage("visual", "actor", "cloudflare", rateLimited as typeof fetch),
    ).rejects.toThrow();
    expect(rateLimited).toHaveBeenCalledTimes(1);
  });
});
