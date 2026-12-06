import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  fetchTicketmasterUkRows,
} from "@/lib/events/ticketmasterUk.server";

const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const WINDOW = { startMs: NOW, endMs: NOW + 3 * 24 * 60 * 60 * 1000 };

function tmEvent(id: string, lat: number, lng: number) {
  return {
    id,
    name: `Gig ${id}`,
    url: `https://www.ticketmaster.co.uk/event/${id}`,
    dates: { start: { dateTime: "2026-12-06T19:30:00Z" } },
    classifications: [{ segment: { name: "Music" } }],
    _embedded: {
      venues: [{ name: `Venue ${id}`, location: { latitude: String(lat), longitude: String(lng) } }],
    },
  };
}

function discovery(handler: (page: number) => { events: unknown[]; totalElements: number }) {
  const asked: URL[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    asked.push(url);
    const page = Number(url.searchParams.get("page"));
    const { events, totalElements } = handler(page);
    return Response.json({ _embedded: { events }, page: { totalElements, totalPages: Math.ceil(totalElements / 200) } });
  }) as typeof fetch;
  return { asked, fetchImpl };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("fetchTicketmasterUkRows", () => {
  it("reads UK-wide pages and keeps events outside map cities", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const site = discovery((page) => page === 0
      ? { events: Array.from({ length: 200 }, (_, i) => tmEvent(`edinburgh-${i}`, 55.9533, -3.1883)), totalElements: 201 }
      : { events: [tmEvent("manchester", 53.4766, -2.2475)], totalElements: 201 });
    const rows = await fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: site.fetchImpl, pause: async () => {} });
    expect(rows).toHaveLength(201);
    expect(rows.some((row) => row.sourceId === "manchester")).toBe(true);
    expect(site.asked).toHaveLength(2);
    expect(site.asked.every((url) => url.searchParams.get("countryCode") === "GB" && !url.searchParams.has("latlong"))).toBe(true);
  });

  it("splits an over-limit window and reads both halves", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    let calls = 0;
    const site = discovery(() => {
      calls += 1;
      const totalElements = calls === 1 ? 1001 : 1;
      return { events: Array.from({ length: Math.min(200, totalElements) }, (_, i) => tmEvent(`${calls}-${i}`, 55.9533, -3.1883)), totalElements };
    });
    const rows = await fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: site.fetchImpl, pause: async () => {} });
    expect(rows).toHaveLength(2);
    expect(site.asked).toHaveLength(3);
    const boundaries = site.asked.map((url) => [url.searchParams.get("startDateTime"), url.searchParams.get("endDateTime")]);
    expect(boundaries).toEqual([
      ["2026-12-05T12:00:00Z", "2026-12-08T12:00:00Z"],
      ["2026-12-05T12:00:00Z", "2026-12-07T00:00:00Z"],
      ["2026-12-07T00:00:01Z", "2026-12-08T12:00:00Z"],
    ]);
  });

  it("rejects incomplete pages and accepts a valid empty result", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const fetchPage = (payload: unknown) => (async () => Response.json(payload)) as typeof fetch;
    await expect(fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: fetchPage({ page: { totalPages: 1, totalElements: 1 } }), pause: async () => {} })).rejects.toThrow("event list incomplete");
    await expect(fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: fetchPage({ page: { totalPages: 0, totalElements: 0 } }), pause: async () => {} })).resolves.toEqual([]);
    const shortPage = discovery(() => ({ events: [tmEvent("short", 55.95, -3.18)], totalElements: 201 }));
    await expect(fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: shortPage.fetchImpl, pause: async () => {} })).rejects.toThrow("event list incomplete");
    const changingTotal = discovery((page) => page === 0
      ? { events: Array.from({ length: 200 }, (_, i) => tmEvent(String(i), 55.95, -3.18)), totalElements: 201 }
      : { events: [tmEvent("last", 55.95, -3.18)], totalElements: 202 });
    await expect(fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: changingTotal.fetchImpl, pause: async () => {} })).rejects.toThrow("page metadata incomplete");
  });

  it("rejects malformed event entries", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const event = tmEvent("bad", 55.95, -3.18);
    for (const invalid of [null, [], { ...event, id: "" }, { ...event, id: undefined }]) {
      const site = discovery(() => ({ events: [invalid], totalElements: 1 }));
      await expect(fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: site.fetchImpl, pause: async () => {} })).rejects.toThrow("event entry invalid");
    }
  });

  it("skips unrepresentable entries while retaining valid events", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const event = tmEvent("valid", 55.95, -3.18);
    const entries = [
      event,
      { ...event, id: "no-time", dates: { start: { localDate: "2026-12-06" } } },
      { ...event, id: "no-venue", _embedded: { venues: [{ name: "" }] } },
      { ...event, id: "no-kind", classifications: undefined },
      { ...event, id: "unsupported", classifications: [{ segment: { name: "Other" } }] },
      { ...event, id: "no-url", url: "invalid" },
      { ...event, id: "no-title", name: "" },
      { ...event, id: "mixed-kind", classifications: [{ segment: { name: "Music" } }, null] },
    ];
    const site = discovery(() => ({ events: entries, totalElements: entries.length }));
    const rows = await fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: site.fetchImpl, pause: async () => {} });
    expect(rows.map((row) => row.sourceId)).toEqual(["valid", "mixed-kind"]);
  });

  it("accepts well-formed unsupported segments without serving them", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const event = { ...tmEvent("unsupported", 55.95, -3.18), classifications: [{ segment: { name: "Other" } }] };
    const site = discovery(() => ({ events: [event], totalElements: 1 }));
    await expect(fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: site.fetchImpl, pause: async () => {} })).resolves.toEqual([]);
  });

  it("throws on a failed page so a part read never replaces the stored rows", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const fetchImpl = (async () => new Response("quota", { status: 429 })) as unknown as typeof fetch;

    await expect(
      fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl, pause: async () => {} }),
    ).rejects.toThrow("Ticketmaster Discovery API returned 429");
  });
});
