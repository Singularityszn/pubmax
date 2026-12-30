import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/citymcp/status/route";
import { resetCityStatusCache } from "@/lib/citymcp/client";

const realFetch = global.fetch;
// The route now rate-limits per IP (S2) before anything else. Vercel's vitest
// run sets NODE_ENV=production with real Supabase env vars, which would send
// the limiter down its durable (network) path here; deleting the two env vars
// for the test keeps it on the deterministic in-memory path (same technique
// as __tests__/lastTrainRoute.test.ts).
const ORIGINAL_SUPABASE_URL = process.env.SUPABASE_URL;
const ORIGINAL_SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function sseFrame(payload: unknown): string {
  return `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
}

beforeEach(() => {
  vi.restoreAllMocks();
  resetCityStatusCache();
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

afterEach(() => {
  global.fetch = realFetch;
  if (ORIGINAL_SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = ORIGINAL_SUPABASE_URL;
  if (ORIGINAL_SUPABASE_SERVICE_ROLE_KEY === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = ORIGINAL_SUPABASE_SERVICE_ROLE_KEY;
});

describe("GET /api/citymcp/status", () => {
  it("does not claim clear lines, or keep the answer, when the upstream sends no lines", async () => {
    const signals = [{ headline: "Victoria line part closure", severity: "major" }];
    global.fetch = vi.fn(async () =>
      new Response(sseFrame({ jsonrpc: "2.0", id: 1, result: { structuredContent: { asOf: "2026-07-11T00:00:00Z", signals } } })),
    );
    const res = await GET(new Request("http://localhost/api/citymcp/status"));
    const body = await res.json();
    expect(body).not.toHaveProperty("tubeLines");
    expect(body.signals).toHaveLength(1);
    expect(res.headers.get("cache-control")).toBe("no-store");
    await GET(new Request("http://localhost/api/citymcp/status"));
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps each line and status once without losing separate closure details", async () => {
    const district = { line: "District", status: "Part Closure" };
    const delay = { line: "District", status: "Severe Delays" };
    const other = { line: "Circle", status: "Part Closure" };
    const tubeLines = [
      { ...district, disruption: "Richmond branch" },
      { ...district, disruption: "Richmond branch" },
      delay,
      { ...district, disruption: "Wimbledon branch" },
      other,
    ];
    global.fetch = vi.fn(async () => new Response(
      sseFrame({ jsonrpc: "2.0", id: 1, result: { structuredContent: { tubeLines, signals: [] } } }),
    ));
    const res = await GET(new Request("http://localhost/api/citymcp/status"));
    expect((await res.json()).tubeLines).toEqual([
      { ...district, disruption: "Richmond branch · Wimbledon branch" }, delay, other,
    ]);
  });

  it("collapses a story the upstream digest carries twice, keeping the sourced row", async () => {
    // The shapes production returned on 6 Oct 2026 (public QA finding F14): the
    // second copy of each story is cased differently and carries no source.
    const signals = [
      {
        kind: "event",
        headline: "The Strokes Concert at The O2 Arena",
        severity: "major",
        timeWindow: "18:30-22:45",
        sourceUrl: "https://www.timeout.com/london/news/the-strokes-o2",
      },
      { kind: "event", headline: "Holborn and St Pancras By-Election", severity: "notable", sourceUrl: "https://example.com/holborn-st-pancras-by-election" },
      { kind: "event", headline: "The Strokes concert at O2 Arena", severity: "notable" },
      { kind: "event", headline: "Holborn and St Pancras by-election", severity: "notable" },
    ];
    global.fetch = vi.fn(async () =>
      new Response(
        sseFrame({ jsonrpc: "2.0", id: 1, result: { structuredContent: { asOf: "2026-07-11T00:00:00Z", signals } } }),
        { status: 200 },
      ),
    );

    const res = await GET(new Request("http://localhost/api/citymcp/status"));
    const body = await res.json();
    expect(body.signals).toHaveLength(2);
    expect(body.signals.map((s: { headline: string }) => s.headline)).toEqual([
      "The Strokes Concert at The O2 Arena",
      "Holborn and St Pancras By-Election",
    ]);
    for (const row of body.signals) expect(row.sourceUrl).toMatch(/^https:\/\//);
  });

  it("keeps an event whose link is about another story, and drops only the link", async () => {
    const signals = [
      {
        kind: "event",
        headline: "Holborn and St Pancras By-Election",
        severity: "notable",
        sourceUrl: "https://www.standard.co.uk/news/london/protests-london-met-police-palestine-israel-b1299320.html",
      },
    ];
    global.fetch = vi.fn(async () =>
      new Response(
        sseFrame({ jsonrpc: "2.0", id: 1, result: { structuredContent: { asOf: "2026-07-11T00:00:00Z", signals } } }),
        { status: 200 },
      ),
    );

    const res = await GET(new Request("http://localhost/api/citymcp/status"));
    const body = await res.json();
    expect(body.signals).toEqual([
      { kind: "event", headline: "Holborn and St Pancras By-Election", severity: "notable" },
    ]);
  });

  it("forwards the borough parameter when short enough", async () => {
    global.fetch = vi.fn(async () =>
      new Response(
        sseFrame({
          jsonrpc: "2.0",
          id: 1,
          result: { structuredContent: { asOf: "z", signals: [] } },
        }),
        { status: 200 },
      ),
    );
    const res = await GET(new Request("http://localhost/api/citymcp/status?borough=Hackney"));
    expect(res.status).toBe(200);
    const [, init] = (global.fetch as unknown as { mock: { calls: [string, RequestInit][] } })
      .mock.calls[0]!;
    const body = JSON.parse(String(init.body));
    expect(body.params.arguments).toEqual({ borough: "Hackney" });
  });

  it("serves last-known-good stamped stale (no-store) when a refresh fails past TTL", async () => {
    vi.useFakeTimers();
    try {
      global.fetch = vi.fn(async () =>
        new Response(
          sseFrame({
            jsonrpc: "2.0",
            id: 1,
            result: {
              structuredContent: {
                asOf: "2026-07-11T00:00:00Z",
                signals: [{ headline: "Roadworks", severity: "notable" }],
                tubeLines: [],
              },
            },
          }),
          { status: 200 },
        ),
      );
      const fresh = await GET(new Request("http://localhost/api/citymcp/status"));
      const freshBody = await fresh.json();
      expect(freshBody.stale).toBeUndefined();
      // F10: /map spends this on every load, off the first-pin path, so the
      // edge holds it five minutes, and never serves it older than ten.
      expect(fresh.headers.get("cache-control")).toBe(
        "public, s-maxage=300, stale-while-revalidate=300",
      );

      // Age past the 5min city_status TTL so the next request refetches.
      vi.advanceTimersByTime(6 * 60 * 1000);
      global.fetch = vi.fn(async () => new Response("down", { status: 503 }));

      const stale = await GET(new Request("http://localhost/api/citymcp/status"));
      expect(stale.status).toBe(200);
      const staleBody = await stale.json();
      expect(staleBody.stale).toBe(true);
      expect(staleBody.asOf).toBe("2026-07-11T00:00:00Z");
      expect(staleBody.signals).toHaveLength(1);
      // A stale answer is never pinned at the edge.
      expect(stale.headers.get("cache-control")).toBe("no-store");
    } finally {
      vi.useRealTimers();
    }
  });
});
