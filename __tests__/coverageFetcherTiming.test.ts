import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { coverageFetcher } from "@/scripts/harvest/uk-prices/londonCoverageFetch";
import type { Target } from "@/scripts/harvest/uk-prices/londonCoverageRoster";

vi.mock("node:timers/promises", () => ({
  setTimeout: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
}));

const target: Target = {
  venueId: "venue-test", name: "Test pub", kind: "pub", address: "1 Test Street", postcode: null,
  borough: "Camden", url: "https://example.com/menu", host: "example.com", chain: false,
};

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("spaces the bare domain and www robots check before starting the new origin's timeout", async () => {
  const calls: [string, number][] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    init.signal?.throwIfAborted();
    calls.push([url, Date.now()]);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nCrawl-delay: 30\nAllow: /");
    if (url === target.url) return new Response(null, { status: 301, headers: { location: "https://www.example.com/menu" } });
    return new Response("Draught beer");
  });

  const reading = coverageFetcher()(target.url, target);
  const result = expect(reading).resolves.toMatchObject({ body: "Draught beer" });
  await Promise.all([result, vi.advanceTimersByTimeAsync(90_000)]);
  expect(calls).toEqual([
    ["https://example.com/robots.txt", 0],
    [target.url, 30_000],
    ["https://www.example.com/robots.txt", 60_000],
    ["https://www.example.com/menu", 90_000],
  ]);
});

it("does not send a queued request after the pub asks us to stop", async () => {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    requests.push(url);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nCrawl-delay: 30\nAllow: /");
    return new Response(null, { status: 429 });
  });

  const read = coverageFetcher();
  const first = expect(read(target.url, target)).rejects.toMatchObject({ code: "http-refused" });
  const queued = expect(read(target.url + "/wine", target)).rejects.toThrow(/declined/);
  await Promise.all([first, queued, vi.advanceTimersByTimeAsync(60_000)]);
  expect(requests).toEqual(["https://example.com/robots.txt", target.url]);
});
