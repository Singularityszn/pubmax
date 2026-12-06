import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createLumaRefreshProvider, refreshLumaEvents } from "@/lib/events/luma.server";
import { refreshOfficialWhatsOnListings } from "@/lib/whatsOnRefresh.server";
import type { WhatsOnRow } from "@/lib/whatsOn";
import type { WhatsOnListingStore } from "@/lib/whatsOnListingStore";

const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const fixture = (name: string) =>
  readFileSync(path.join(__dirname, "fixtures/whats_on", name), "utf8");

function lumaSite(pages: Record<string, string>) {
  const asked: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    asked.push(url);
    const body = pages[new URL(url).pathname];
    return body === undefined ? new Response("missing", { status: 404 }) : new Response(body);
  }) as typeof fetch;
  return { asked, fetchImpl };
}

const allowRobots = async () => ({ allowed: true, evidence: "test" });
const noPause = async () => {};

describe("refreshLumaEvents", () => {
  it("reads every UK place /discover lists and keeps public in-person events with a shown address", async () => {
    const site = lumaSite({
      "/discover": fixture("luma-discover.html"),
      "/london": fixture("luma-london.html"),
      "/london/map": fixture("luma-london.html").replaceAll("evt-xYi2h0H1Zlw4QmS", "evt-map-only").replaceAll("67hwf1tv", "map-only"),
    });

    const result = await refreshLumaEvents(NOW, {
      fetchImpl: site.fetchImpl,
      robots: allowRobots,
      pause: noPause,
    });

    expect(site.asked).toEqual(["https://luma.com/discover", "https://luma.com/london", "https://luma.com/london/map"]);
    expect(result.places).toEqual(["london"]);
    expect(result.privateIds).toContain("evt-7FtT5TAMxdvrMST");
    expect(result.rows).toEqual([
      expect.objectContaining({
        kind: "event",
        title: "The Aperitivo Club - London Launch",
        startsAt: "2026-12-09T18:00:00.000Z",
        priceGbp: 15,
        source: { label: "Luma", url: "https://luma.com/67hwf1tv" },
        sourceId: expect.stringMatching(/^evt-/),
        lat: expect.any(Number),
        lng: expect.any(Number),
        observedAt: "2026-12-05T12:00:00.000Z",
      }),
      expect.objectContaining({
        title: "Fireside Chat with Hermann Hauser: From ARM to Scaleup Europe",
        priceGbp: 0,
        source: { label: "Luma", url: "https://luma.com/q4lchudj" },
      }),
      expect.objectContaining({ sourceId: "evt-map-only" }),
    ]);
  });

  it("invalidates a restricted event even when another page lists it publicly", async () => {
    const publicPage = fixture("luma-london.html");
    for (const [from, to] of <Array<[string, string]>>[
      ['"visibility": "public"', '"visibility": "private"'],
      ['"geo_address_visibility": "public"', '"geo_address_visibility": "guests_only"'],
      ['"mode": "shown"', '"mode": "obfuscated"'],
    ]) {
      const restrictedPage = publicPage.replace(from, to);
      const site = lumaSite({ "/discover": fixture("luma-discover.html"), "/london": publicPage, "/london/map": restrictedPage });
      const result = await refreshLumaEvents(NOW, { fetchImpl: site.fetchImpl, pause: noPause });
      expect(result.privateIds).toContain("evt-xYi2h0H1Zlw4QmS");
      expect(result.rows.some((row) => row.sourceId === "evt-xYi2h0H1Zlw4QmS")).toBe(false);
    }
  });

  it("throws rather than return a part read when a place page has no event data", async () => {
    const site = lumaSite({
      "/discover": fixture("luma-discover.html"),
      "/london": "<html><body>Luma is down</body></html>",
    });

    await expect(
      refreshLumaEvents(NOW, { fetchImpl: site.fetchImpl, robots: allowRobots, pause: noPause }),
    ).rejects.toThrow("Luma /london: page data missing");
  });

  it("removes observed unservable events after a later page fails", async () => {
    const publicPage = fixture("luma-london.html");
    for (const [from, to] of <Array<[string, string]>>[
      ['"visibility": "public"', '"visibility": "private"'],
      ['"geo_address_visibility": "public"', '"geo_address_visibility": "guests_only"'],
      ['"mode": "shown"', '"mode": "obfuscated"'],
      ['"location_type": "offline"', '"location_type": "online"'],
      ['"country_code": "GB"', '"country_code": "US"'],
    ]) {
      const site = lumaSite({ "/discover": fixture("luma-discover.html"), "/london": publicPage.replace(from, to) });
      const row = (sourceId: string): WhatsOnRow => ({
        id: sourceId, sourceId, kind: "event", title: "Event", placeName: "London",
        startsAt: "2026-12-09T18:00:00.000Z", observedAt: "2026-12-05T12:00:00.000Z",
        confidence: "listed", source: { label: "Luma", url: "https://luma.com/event" },
      });
      let stored = [row("evt-xYi2h0H1Zlw4QmS"), row("unseen")];
      const store: WhatsOnListingStore = {
        readAll: async () => ({ rows: stored, generatedAt: null }),
        readGeneratedAt: async () => ({ generatedAt: null }),
        replaceKind: async (_kind, rows) => { stored = rows; return { written: rows.length }; },
      };
      const result = await refreshOfficialWhatsOnListings({
        now: NOW, store, providers: [createLumaRefreshProvider({ fetchImpl: site.fetchImpl, pause: noPause })],
      });
      expect(result.ok).toBe(false);
      expect(stored.map((item) => item.sourceId)).toEqual(["unseen"]);
    }
  });

  it("removes unservable events beside malformed entries on either page", async () => {
    const publicPage = fixture("luma-london.html");
    const restrictedPage = publicPage.replace('"visibility": "public"', '"visibility": "private"');
    for (const path of ["/london", "/london/map"]) {
      for (const first of [true, false]) {
        const malformedPage = restrictedPage.replace(/(<script id="__NEXT_DATA__" type="application\/json">)([\s\S]*?)(<\/script>)/, (_match, start, json, end) => {
          const data = JSON.parse(json);
          const events = data.props.pageProps.initialData.data.events;
          if (first) events.unshift({ event: {} });
          else events.push({ event: {} });
          return start + JSON.stringify(data) + end;
        });
        const site = lumaSite({ "/discover": fixture("luma-discover.html"), "/london": path === "/london" ? malformedPage : publicPage, "/london/map": malformedPage });
        const row = (sourceId: string): WhatsOnRow => ({
          id: sourceId, sourceId, kind: "event", title: "Event", placeName: "London",
          startsAt: "2026-12-09T18:00:00.000Z", observedAt: "2026-12-05T12:00:00.000Z",
          confidence: "listed", source: { label: "Luma", url: "https://luma.com/event" },
        });
        let stored = [row("evt-xYi2h0H1Zlw4QmS"), row("unseen")];
        const store: WhatsOnListingStore = {
          readAll: async () => ({ rows: stored, generatedAt: null }),
          readGeneratedAt: async () => ({ generatedAt: null }),
          replaceKind: async (_kind, rows) => { stored = rows; return { written: rows.length }; },
        };
        const result = await refreshOfficialWhatsOnListings({ now: NOW, store, providers: [createLumaRefreshProvider({ fetchImpl: site.fetchImpl, pause: noPause })] });
        expect(result.ok).toBe(false);
        expect(stored.map((item) => item.sourceId)).toEqual(["unseen"]);
      }
    }
  });

  it("reports an outer event id when a private entry has no inner id", async () => {
    for (const innerId of [undefined, "", "   "]) {
      const page = fixture("luma-london.html").replace(/(<script id="__NEXT_DATA__" type="application\/json">)([\s\S]*?)(<\/script>)/, (_match, start, json, end) => {
        const data = JSON.parse(json);
        const entry = data.props.pageProps.initialData.data.events[0];
        entry.api_id = ` ${entry.event.api_id} `;
        entry.event.api_id = innerId;
        entry.event.visibility = "private";
        return start + JSON.stringify(data) + end;
      });
      for (const path of ["/london", "/london/map"]) {
        const site = lumaSite({ "/discover": fixture("luma-discover.html"), "/london": path === "/london" ? page : fixture("luma-london.html"), "/london/map": page });
        await expect(refreshLumaEvents(NOW, { fetchImpl: site.fetchImpl, pause: noPause })).rejects.toMatchObject({ privateIds: expect.arrayContaining(["evt-xYi2h0H1Zlw4QmS"]) });
      }
    }
  });

  it("reads approved public pages when robots.txt refuses them", async () => {
    const site = lumaSite({ "/discover": fixture("luma-discover.html"), "/london": fixture("luma-london.html"), "/london/map": fixture("luma-london.html") });

    const result = await refreshLumaEvents(NOW, {
      fetchImpl: site.fetchImpl,
      robots: async () => ({ allowed: false, evidence: "disallowed" }),
      pause: noPause,
    });
    expect(result.rows).toHaveLength(2);
    expect(site.asked).toHaveLength(3);
  });
});
