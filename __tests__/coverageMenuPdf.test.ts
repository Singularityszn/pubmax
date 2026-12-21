import { afterEach, expect, it, vi } from "vitest";
import { MAX_PDF_BYTES } from "@/lib/harvest/pdfText";
import { coverageFetcher } from "@/scripts/harvest/uk-prices/londonCoverageFetch";
import type { Target } from "@/scripts/harvest/uk-prices/londonCoverageRoster";

vi.mock("node:timers/promises", () => ({ setTimeout: async () => undefined }));
vi.mock("@/lib/harvest/pdfText", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/harvest/pdfText")>(),
  readPdfText: async (bytes: Uint8Array) => {
    structuredClone(bytes, { transfer: [bytes.buffer as ArrayBuffer] });
    return "Pint £4.70";
  },
}));

const target: Target = {
  venueId: "venue-test", name: "Test pub", kind: "pub", address: "1 Test Street", postcode: null,
  borough: "Camden", url: "https://example.com/drinks", host: "example.com", chain: false,
};
const webLimit = 4 * 1024 * 1024;
afterEach(() => { vi.unstubAllGlobals(); });

function serve(type: string, size: number) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push(url);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /");
    const body = new Uint8Array(size);
    body[0] = 37;
    return new Response(body, { headers: { "content-type": type } });
  });
  return calls;
}

it("reads an approved pub menu up to the PDF parser limit and preserves its receipt", async () => {
  const calls = serve("Application/PDF; charset=binary", MAX_PDF_BYTES);
  const result = await coverageFetcher()(target.url, target);
  expect(result.body).toBe("Pint £4.70");
  expect("bytes" in result && result.bytes?.byteLength).toBe(MAX_PDF_BYTES);
  expect("bytes" in result && result.bytes?.[0]).toBe(37);
  expect(calls).toEqual(["https://example.com/robots.txt", target.url]);
});

it.each([
  ["application/pdf", MAX_PDF_BYTES + 1],
  ["text/html", webLimit + 1],
  ["text/plain", webLimit + 1],
  ["application/xhtml+xml", webLimit + 1],
] as const)("bounds %s by the response type even at a PDF URL", async (type, size) => {
  serve(type, size);
  await expect(coverageFetcher()(target.url + ".pdf", target)).rejects.toMatchObject({ code: "too-large" });
});

it("never extends an operator's permission to an unrelated document host", async () => {
  const calls = serve("application/pdf", 8);
  await expect(coverageFetcher()("https://other.example.com/drinks.pdf", target))
    .rejects.toMatchObject({ code: "policy-refused" });
  expect(calls).toEqual([]);
});
