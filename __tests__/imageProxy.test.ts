import { afterEach, describe, expect, it, vi } from "vitest";

// The route rate-limits per IP before anything else; the limiter's durable
// path would hit the network under the Vercel prod-env vitest run, so it is
// neutralised here (same pattern as planRoutes.test.ts) — the limiter has its
// own suite.
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: async () => false };
});

// The proxy only fetches hosts present in the app's own datasets (SSRF gate);
// tests pin behaviour with a controlled allowlist instead of the real files.
vi.mock("@/lib/venueImageHosts.server", () => ({
  allowedVenueImageHosts: () =>
    new Set([
      "www.thelamblondon.com",
      "www.oldshiphammersmith.co.uk",
      "www.jdwetherspoon.com",
      "example.com",
      "cdn.example.com",
    ]),
}));

import sharp from "sharp";

import { GET } from "@/app/api/image-proxy/route";

function req(src: string, query = ""): Request {
  return new Request(
    `http://localhost/api/image-proxy?src=${encodeURIComponent(src)}${query}`,
  );
}

/** A real JPEG, so sharp is exercised rather than stubbed. */
async function photograph(width: number, height: number): Promise<Uint8Array> {
  const out = await sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 90, b: 40 } },
  })
    .jpeg({ quality: 92 })
    .toBuffer();
  return new Uint8Array(out);
}

function upstream(bytes: Uint8Array): Response {
  return new Response(bytes as BodyInit, {
    status: 200,
    headers: { "content-type": "image/jpeg" },
  });
}

afterEach(() => vi.restoreAllMocks());

describe("GET /api/image-proxy", () => {
  it("rejects non-https, IP-literal, and localhost sources without fetching", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    for (const bad of [
      "http://example.com/p.jpg",
      "https://127.0.0.1/p.jpg",
      "https://10.0.0.5/p.jpg",
      "https://localhost/p.jpg",
      "https://internal.local/p.jpg",
      "ftp://example.com/p.jpg",
      // Public host NOT present in the app's datasets — the SSRF gate rejects
      // it before any DNS/network activity (covers rebinding-style attacks).
      "https://attacker-controlled.example.net/p.jpg",
      "",
    ]) {
      const res = await GET(req(bad));
      expect(res.status, bad).toBe(400);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it("recovers a transient gateway error within the original request deadline", async () => {
    const fetchPhoto = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(upstream(await photograph(8, 8)));
    const res = await GET(req("https://example.com/p.jpg"));
    expect(res.status).toBe(200);
    expect(fetchPhoto).toHaveBeenCalledTimes(2);
    expect(fetchPhoto.mock.calls[1]?.[1]?.signal).toBe(fetchPhoto.mock.calls[0]?.[1]?.signal);
  });

  it("respects a provider asking the proxy to retry later", async () => {
    const fetchPhoto = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(null, { status: 503, headers: { "retry-after": "120" } }));
    expect((await GET(req("https://example.com/p.jpg"))).status).toBe(502);
    expect(fetchPhoto).toHaveBeenCalledTimes(1);
  });

  it("refuses SVG — executable content must never be served same-origin", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<svg onload=alert(1)></svg>", {
        status: 200,
        headers: { "content-type": "image/svg+xml" },
      }),
    );
    expect((await GET(req("https://example.com/logo.svg"))).status).toBe(502);
  });

  it.each([
    "image/png, text/html",
    "image/png,text/html",
    "image/x-icon",
    "image/tiff",
    "image/",
  ])("refuses the upstream type %s instead of echoing it", async (type) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<script>document.title='SCRIPT_RAN'</script>", {
        status: 200,
        headers: { "content-type": type },
      }),
    );
    const res = await GET(req("https://example.com/x"));

    expect(res.status).toBe(502);
    expect(res.headers.get("content-type")).not.toContain("text/html");
  });

  it.each([
    ["image/jpeg", "image/jpeg"],
    ["IMAGE/PNG; charset=binary", "image/png"],
    ["image/jpg", "image/jpeg"],
    ["image/webp", "image/webp"],
    ["image/gif", "image/gif"],
    ["image/avif", "image/avif"],
  ])("answers the upstream type %s as %s from a closed set", async (type, answered) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": type },
      }),
    );
    const res = await GET(req("https://example.com/p"));

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(answered);
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
  });

  it("rejects a redirect to a forbidden host", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 302, headers: { location: "https://127.0.0.1/p.jpg" } }),
    );
    expect((await GET(req("https://example.com/p.jpg"))).status).toBe(502);
  });
});

// Astra's live walk (7 Sep 2026, finding B8): /pubs shipped five photographs at
// their natural 1632x636 and 680x453 into a 344x168 box, 792 KB of it, and its
// load was the slowest on the site. Nothing had ever asked the source for a
// smaller picture.
describe("the proxy resizes to a width the page really draws", () => {
  it("answers a closed width as WebP, narrowed to the ask", async () => {
    const bytes = await photograph(1632, 636);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(upstream(bytes));

    const res = await GET(req("https://example.com/p.jpg", "&w=384"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");

    const out = new Uint8Array(await res.arrayBuffer());
    expect((await sharp(out).metadata()).width).toBe(384);
    expect(out.byteLength).toBeLessThan(bytes.byteLength);
  });
});
