import { afterEach, describe, expect, it, vi } from "vitest";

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
  it("rejects incomplete pages and accepts a valid empty result", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const fetchPage = (payload: unknown) => (async () => Response.json(payload)) as typeof fetch;
    await expect(fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: fetchPage({ page: { totalPages: 1, totalElements: 1 } }), pause: async () => {} })).rejects.toThrow("event list incomplete");
    await expect(fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: fetchPage({ page: { totalPages: 0, totalElements: 0 } }), pause: async () => {} })).resolves.toEqual({ rows: [], unreadIds: [], withdrawnIds: [] });
    const shortPage = discovery(() => ({ events: [tmEvent("short", 55.95, -3.18)], totalElements: 201 }));
    await expect(fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: shortPage.fetchImpl, pause: async () => {} })).rejects.toThrow("event list incomplete");
    const changingTotal = discovery((page) => page === 0
      ? { events: Array.from({ length: 200 }, (_, i) => tmEvent(String(i), 55.95, -3.18)), totalElements: 201 }
      : { events: [tmEvent("last", 55.95, -3.18)], totalElements: 202 });
    await expect(fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: changingTotal.fetchImpl, pause: async () => {} })).rejects.toThrow("page metadata incomplete");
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
      { ...event, id: "cancelled", dates: { ...event.dates, status: { code: "cancelled" } } },
      { ...event, id: "postponed", dates: { ...event.dates, status: { code: "postponed" } } },
      { ...event, id: "cancelled-no-start", dates: { status: { code: "cancelled" } } },
      { ...event, id: "postponed-no-name", name: "", dates: { status: { code: "postponed" } } },
      { ...event, id: "mixed-kind", classifications: [{ segment: { name: "Music" } }, null] },
    ];
    const site = discovery(() => ({ events: entries, totalElements: entries.length }));
    const { rows, unreadIds } = await fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: site.fetchImpl, pause: async () => {} });
    expect(rows.map((row) => row.sourceId)).toEqual(["valid", "mixed-kind"]);
    expect(unreadIds).toEqual(["no-title"]);
  });

  it("refuses a page whose events have lost their names and dates", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const site = discovery(() => ({ events: [{ id: "a" }, { id: "b" }], totalElements: 2 }));
    await expect(
      fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl: site.fetchImpl, pause: async () => {} }),
    ).rejects.toThrow("Ticketmaster events unreadable");
  });

  it("throws on a failed page so a part read never replaces the stored rows", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const fetchImpl = (async () => new Response("quota", { status: 429 })) as unknown as typeof fetch;

    await expect(
      fetchTicketmasterUkRows({ now: NOW, window: WINDOW }, { fetchImpl, pause: async () => {} }),
    ).rejects.toThrow("Ticketmaster Discovery API returned 429");
  });
});
