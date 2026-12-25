import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  callCityMcpTool,
  fetchThingsToDo,
  resetCityPlaceCache,
  resetCityStatusCache,
  resetThingsToDoCache,
  trimCityPlace,
} from "@/lib/citymcp/client";
import { defined } from "@/__tests__/helpers/defined";

function sseFrame(payload: unknown): string {
  return `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
}

beforeEach(() => {
  resetCityStatusCache();
  resetCityPlaceCache();
  resetThingsToDoCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("callCityMcpTool", () => {
  it("POSTs a JSON-RPC tools/call with the correct headers and body", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        sseFrame({
          jsonrpc: "2.0",
          id: 1,
          result: { structuredContent: { ok: true } },
        }),
        { status: 200, headers: { "content-type": "text/event-stream" } },
      ),
    );
    const result = await callCityMcpTool<{ ok: boolean }>(
      "city_status",
      { borough: "Hackney" },
      { fetchImpl, endpoint: "https://example.test/mcp" },
    );
    expect(result.structuredContent?.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const [url, init] = call;
    expect(url).toBe("https://example.test/mcp");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.accept).toBe("application/json, text/event-stream");
    expect(headers["content-type"]).toBe("application/json");
    const body = JSON.parse(String(init.body));
    expect(body.method).toBe("tools/call");
    expect(body.params.name).toBe("city_status");
    expect(body.params.arguments).toEqual({ borough: "Hackney" });
    expect(body.jsonrpc).toBe("2.0");
  });
});

describe("trimCityPlace", () => {
  it("whitelists identity + enrichment fields and drops unknown blobs", () => {
    const place = trimCityPlace("abc", {
      name: "The George",
      address: "75 Borough High St",
      area: "Southwark",
      location: { lat: 51.5, lng: -0.09 },
      types: ["pub", "bar", "restaurant", "food", "point_of_interest", "establishment", "extra_type"],
      rating: 4.3,
      userRatingCount: 7373,
      priceBand: "££",
      openNow: true,
      hygiene: {
        value: { businessName: "The George Inn", rating: 5 },
        source: "FSA",
        fetchedAt: "2026-07-11T00:00:00Z",
      },
      transit: {
        value: {
          nearest: "London Bridge",
          lines: ["Northern", "Jubilee"],
          walkMinutes: 4,
          summary: "London Bridge — 4 min walk",
        },
        source: "TfL",
      },
      air: { value: { index: "Low", site: "Southwark" }, source: "LAQN" },
      // Not on whitelist — must be dropped.
      rawDump: { anything: true },
    });
    expect(place.id).toBe("abc");
    expect(place.name).toBe("The George");
    expect(place.types).toHaveLength(6);
    expect(place.hygiene?.value?.rating).toBe(5);
    expect(place.transit?.value?.summary).toBe("London Bridge — 4 min walk");
    expect(place.air?.value?.index).toBe("Low");
    expect((place as unknown as { rawDump?: unknown }).rawDump).toBeUndefined();
  });

  it("skips enrichment blocks with no usable value", () => {
    const place = trimCityPlace("abc", {
      hygiene: { source: "FSA" },
      transit: { value: {} },
    });
    expect(place.hygiene).toBeUndefined();
    expect(place.transit).toBeUndefined();
  });

  // A2 — the live get_place shape: transit.value.nearbyStops[]. The legacy
  // nearest/lines/walkMinutes fields stopped arriving, which made the strip
  // render nothing; the trim now reads the live shape first.
  it("keeps live nearbyStops transit, capped at 3, dropping malformed stops", () => {
    const place = trimCityPlace("abc", {
      transit: {
        value: {
          nearbyStops: [
            { name: "Old Street", modes: ["tube"], distanceM: 210 },
            { name: "Moorgate", modes: ["tube", "rail"], distanceM: 480 },
            { notAName: true },
            { name: "Liverpool Street", distanceM: 700 },
            { name: "Bank", modes: ["tube"], distanceM: 900 },
          ],
        },
        source: "TfL",
      },
    });
    expect(place.transit?.value?.nearbyStops).toEqual([
      { name: "Old Street", modes: ["tube"], distanceM: 210 },
      { name: "Moorgate", modes: ["tube", "rail"], distanceM: 480 },
      { name: "Liverpool Street", distanceM: 700 },
    ]);
  });
});

describe("fetchThingsToDo", () => {
  it("trims opportunities, caps by limit, and caches per args", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        sseFrame({
          jsonrpc: "2.0",
          id: 1,
          result: {
            structuredContent: {
              area: "Soho",
              opportunities: [
                {
                  title: "Show 1",
                  kind: "gig",
                  areas: ["Soho"],
                  startsAt: "2026-07-29T20:00:00+01:00",
                },
                { title: "Show 2", price: "cheap" },
                { title: "" },
                null,
                { title: "Show 3", place: { name: "Ronnie Scott's" } },
                { title: "Show 4" },
              ],
            },
          },
        }),
        { status: 200 },
      ),
    );

    const first = await fetchThingsToDo({
      window: "tonight",
      area: "Soho",
      limit: 2,
      fetchImpl,
    });
    expect(first.opportunities).toHaveLength(2);
    expect(first.opportunities.map((o) => o.title)).toEqual(["Show 1", "Show 2"]);
    expect(defined(first.opportunities[0]).startsAt).toBe("2026-07-29T20:00:00+01:00");

    // Cache hit — no new upstream call.
    const second = await fetchThingsToDo({
      window: "tonight",
      area: "Soho",
      limit: 2,
      fetchImpl,
    });
    expect(second).toEqual(first);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // Different window bypasses cache.
    await fetchThingsToDo({ window: "tomorrow_night", fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    resetThingsToDoCache();
    await fetchThingsToDo({ window: "tonight", area: "Soho", limit: 2, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});

describe("callCityMcpTool transient retry", () => {
  it("does NOT retry a 429, because an instant retry ignores the upstream's limit", async () => {
    const fetchImpl = vi.fn(async () => new Response("slow down", { status: 429 }));
    await expect(
      callCityMcpTool("city_status", {}, { fetchImpl }),
    ).rejects.toMatchObject({ kind: "http", httpStatus: 429 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
