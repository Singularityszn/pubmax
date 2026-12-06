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

function discovery(handler: (city: { lat: number; page: number }) => { events: unknown[]; totalPages: number }) {
  const asked: URL[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    asked.push(url);
    const lat = Number(url.searchParams.get("latlong")?.split(",")[0]);
    const page = Number(url.searchParams.get("page"));
    const { events, totalPages } = handler({ lat, page });
    return Response.json({ _embedded: { events }, page: { totalPages } });
  }) as typeof fetch;
  return { asked, fetchImpl };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("fetchTicketmasterUkRows", () => {
  it("reads UK-wide pages and keeps events outside map cities", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const site = discovery(({ page }) => page === 0
      ? { events: [tmEvent("edinburgh", 55.9533, -3.1883)], totalPages: 2 }
      : { events: [tmEvent("manchester", 53.4766, -2.2475)], totalPages: 2 });
    const rows = await fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: site.fetchImpl, pause: async () => {} });
    expect(rows.map((row) => row.sourceId).sort()).toEqual(["edinburgh", "manchester"]);
    expect(site.asked).toHaveLength(2);
    expect(site.asked.every((url) => url.searchParams.get("countryCode") === "GB" && !url.searchParams.has("latlong"))).toBe(true);
  });

  it("splits an over-limit window and reads both halves", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    let calls = 0;
    const site = discovery(() => ({ events: [tmEvent(String(++calls), 55.9533, -3.1883)], totalPages: calls === 1 ? 6 : 1 }));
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
    await expect(fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: fetchPage({ page: { totalPages: 1 } }), pause: async () => {} })).rejects.toThrow("event list incomplete");
    await expect(fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: fetchPage({ page: { totalPages: 0 } }), pause: async () => {} })).resolves.toEqual([]);
  });

  it("throws on a failed page so a part read never replaces the stored rows", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const fetchImpl = (async () => new Response("quota", { status: 429 })) as unknown as typeof fetch;

    await expect(
      fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl, pause: async () => {} }),
    ).rejects.toThrow("Ticketmaster Discovery API returned 429");
  });
});
