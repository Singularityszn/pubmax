import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  fetchTicketmasterUkRows,
  TICKETMASTER_UK_CITIES,
  TICKETMASTER_UK_MAX_PAGES_PER_CITY,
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
  it("asks every map city, pages each answer, and keeps a row only inside its own city's box", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const manchesterLat = (53.38 + 53.55) / 2;
    const site = discovery(({ lat, page }) => {
      if (lat === manchesterLat) {
        return page === 0
          ? { events: [tmEvent("mcr-1", 53.4766, -2.2475), tmEvent("stockport", 53.41, -2.0)], totalPages: 2 }
          : { events: [tmEvent("mcr-2", 53.48, -2.24)], totalPages: 2 };
      }
      return { events: [], totalPages: 1 };
    });
    const pauses: number[] = [];

    const rows = await fetchTicketmasterUkRows(
      { now: NOW, window: WINDOW },
      { fetchImpl: site.fetchImpl, pause: async (ms) => void pauses.push(ms) },
    );

    expect(rows.map((row) => row.sourceId).sort()).toEqual(["mcr-1", "mcr-2"]);
    expect(site.asked).toHaveLength(TICKETMASTER_UK_CITIES.length + 1);
    expect(site.asked.every((url) => url.searchParams.get("countryCode") === "GB")).toBe(true);
    expect(pauses).toHaveLength(site.asked.length - 1);
    expect(Math.min(...pauses)).toBeGreaterThanOrEqual(200);
  });

  it("stops at the deep-paging limit", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const site = discovery(() => ({ events: [], totalPages: 50 }));

    await fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: site.fetchImpl, pause: async () => {} });

    expect(site.asked).toHaveLength(TICKETMASTER_UK_CITIES.length * TICKETMASTER_UK_MAX_PAGES_PER_CITY);
  });

  it("throws on a failed page so a part read never replaces the stored rows", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const fetchImpl = (async () => new Response("quota", { status: 429 })) as unknown as typeof fetch;

    await expect(
      fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl, pause: async () => {} }),
    ).rejects.toThrow("Ticketmaster Discovery API returned 429 for london");
  });
});
