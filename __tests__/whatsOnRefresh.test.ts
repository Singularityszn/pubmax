import { describe, expect, it, vi } from "vitest";

import { isVibesListingId } from "@/lib/vibesHref";
import {
  refreshOfficialWhatsOnListings,
  refreshWhatsOnListings,
} from "@/lib/whatsOnRefresh.server";
import type { WhatsOnListingStore } from "@/lib/whatsOnListingStore";
import type { WhatsOnRow } from "@/lib/whatsOn";
import type { OutLiveProvider } from "@/lib/out/loadOut";
import { buildOutVenueMatchIndex } from "@/lib/out/venueMatch";
import { loadWhatsOn } from "@/lib/whatsOnStore";
import type { VenueRef } from "@/lib/venueIndex";
import { defined } from "@/__tests__/helpers/defined";

const NOW = Date.parse("2026-08-24T20:00:00.000Z");
const GENERATED = "2026-08-24T20:00:00.000Z";
const LEXINGTON: VenueRef = {
  id: "venue-1137z1c",
  name: "The Lexington",
  borough: "Islington",
  lat: 51.5326,
  lng: -0.1119,
};

function eventRow(id: string, sourceLabel = "Ticketmaster"): WhatsOnRow {
  return {
    id,
    placeName: "Jazz Cafe",
    kind: "event",
    startsAt: "2026-08-24T19:00:00.000Z",
    endsAt: "2026-08-24T22:00:00.000Z",
    title: "Live jazz",
    source: { label: sourceLabel, url: `https://www.ticketmaster.co.uk/event/${id}` },
    observedAt: "2026-08-24T10:00:00.000Z",
    confidence: "listed",
    sourceId: id,
  };
}

function quizRow(id: string): WhatsOnRow {
  return {
    id,
    placeName: "The Quiz Pub",
    kind: "quiz",
    startsAt: "2026-08-25T19:30:00.000Z",
    title: "Tuesday pub quiz",
    source: { label: "Question One", url: "https://questionone.com/venues/quiz-pub" },
    observedAt: "2026-08-24T10:00:00.000Z",
    confidence: "listed",
  };
}

function kindRow(kind: Exclude<WhatsOnRow["kind"], "event" | "quiz">): WhatsOnRow {
  return { ...quizRow(`${kind}-1`), kind, title: `${kind} listing` };
}

function memoryStore(): WhatsOnListingStore & { kinds: string[] } {
  const rows = new Map<string, WhatsOnRow[]>();
  return {
    kinds: [],
    async replaceKind(kind, next) {
      this.kinds.push(kind);
      rows.set(kind, next);
      return { written: next.length };
    },
    async readAll() {
      return { rows: [...rows.values()].flat(), generatedAt: GENERATED };
    },
    async readGeneratedAt() {
      return { generatedAt: GENERATED };
    },
  };
}

describe("refreshOfficialWhatsOnListings", () => {
  it("uses Ticketmaster and Luma by default", async () => {
    vi.stubEnv("TICKETMASTER_API_KEY", "");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    try {
      const result = await refreshOfficialWhatsOnListings({ now: NOW, store: memoryStore() });
      expect(result.providers.map((provider) => provider.name)).toEqual(["ticketmaster", "luma"]);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it("writes live event rows to the durable store", async () => {
    const store = memoryStore();
    let fetchContext: Parameters<NonNullable<OutLiveProvider["fetchTonight"]>>[0] | undefined;
    const providers: OutLiveProvider[] = [
      {
        name: "ticketmaster",
        isConfigured: () => true,
        fetchTonight: async (context) => {
          fetchContext = context;
          return [eventRow("tm-1")];
        },
      },
    ];
    const result = await refreshOfficialWhatsOnListings({ now: NOW, store, providers });
    expect(result).toMatchObject({ ok: true, mode: "providers", written: 1 });
    expect(result.observedAt).toBeTruthy();
    expect(fetchContext?.cache).toBe("bypass");
    const snap = await store.readAll();
    expect(snap.rows.map((row) => row.id)).toEqual(["tm-1"]);
  });

  it("matches a canonical pub before the durable write", async () => {
    const store = memoryStore();
    const venueMatchIndex = buildOutVenueMatchIndex([LEXINGTON]);
    const row = {
      ...eventRow("tm-lexington"),
      placeName: LEXINGTON.name,
      lat: LEXINGTON.lat,
      lng: LEXINGTON.lng,
    };
    const providers: OutLiveProvider[] = [
      {
        name: "ticketmaster",
        isConfigured: () => true,
        fetchTonight: async () => [row],
      },
    ];

    const result = await refreshOfficialWhatsOnListings({
      now: NOW,
      store,
      providers,
      loadVenueMatchIndex: async () => venueMatchIndex,
    });

    expect(result.providers).toEqual([
      expect.objectContaining({
        name: "ticketmaster",
        fetched: 1,
        dateValid: 1,
        matchStatus: "ready",
        matched: 1,
        unmatched: 0,
      }),
    ]);

    const snap = await store.readAll();
    expect(snap.rows).toHaveLength(1);
    expect(defined(snap.rows[0]).venueId).toBe(LEXINGTON.id);

    const pubOnly = await loadWhatsOn(
      { pubOnly: true, venueMatchIndex },
      {
        now: NOW,
        loadBaseline: () => snap.rows,
        fetchLive: async () => [],
      },
    );
    expect(pubOnly.rows.map((stored) => stored.id)).toEqual(["tm-lexington"]);
  });

  it("keeps previous matched rows when the venue index is unavailable", async () => {
    const store = memoryStore();
    await store.replaceKind("event", [{ ...eventRow("kept"), venueId: LEXINGTON.id }], GENERATED);
    const providers: OutLiveProvider[] = [
      {
        name: "ticketmaster",
        isConfigured: () => true,
        fetchTonight: async () => [eventRow("new")],
      },
    ];

    const result = await refreshOfficialWhatsOnListings({
      now: NOW,
      store,
      providers,
      loadVenueMatchIndex: async () => null,
    });

    expect(result.ok).toBe(false);
    expect(result.providers).toEqual([
      expect.objectContaining({
        name: "ticketmaster",
        matchStatus: "unavailable",
        matched: 0,
        unmatched: 1,
      }),
    ]);
    expect((await store.readAll()).rows).toEqual([
      expect.objectContaining({ id: "kept", venueId: LEXINGTON.id }),
    ]);
  });

  it("keeps unmatched entertainment out of pub-only supply and reports the loss", async () => {
    const store = memoryStore();
    const venueMatchIndex = buildOutVenueMatchIndex([LEXINGTON]);
    const arena = {
      ...eventRow("tm-arena"),
      placeName: "The O2 Arena",
      lat: 51.503,
      lng: 0.0032,
    };
    const providers: OutLiveProvider[] = [
      {
        name: "ticketmaster",
        isConfigured: () => true,
        fetchTonight: async () => [arena],
      },
    ];

    const result = await refreshOfficialWhatsOnListings({
      now: NOW,
      store,
      providers,
      loadVenueMatchIndex: async () => venueMatchIndex,
    });

    expect(result.providers).toEqual([
      expect.objectContaining({
        fetched: 1,
        dateValid: 1,
        cityValid: 1,
        matchStatus: "ready",
        matched: 0,
        unmatched: 1,
      }),
    ]);
    const snap = await store.readAll();
    expect(snap.rows).toEqual([expect.objectContaining({ id: "tm-arena" })]);
    expect(snap.rows[0]).not.toHaveProperty("venueId");
    const pubOnly = await loadWhatsOn(
      { pubOnly: true, venueMatchIndex },
      { now: NOW, loadBaseline: () => snap.rows, fetchLive: async () => [] },
    );
    expect(pubOnly.rows).toEqual([]);
  });

  it("reports and drops provider rows outside Greater London", async () => {
    const store = memoryStore();
    const outsideLondon = {
      ...eventRow("tm-brighton"),
      placeName: "Brighton Dome",
      lat: 50.823,
      lng: -0.138,
    };
    const providers: OutLiveProvider[] = [
      {
        name: "ticketmaster",
        isConfigured: () => true,
        fetchTonight: async () => [outsideLondon],
      },
    ];

    const result = await refreshOfficialWhatsOnListings({ now: NOW, store, providers });

    expect(result.providers).toEqual([
      expect.objectContaining({ fetched: 1, dateValid: 1, cityValid: 0, rows: 0 }),
    ]);
    expect((await store.readAll()).rows).toEqual([]);
  });

  it("keeps the previous store when every configured provider fails", async () => {
    const store = memoryStore();
    await store.replaceKind("event", [eventRow("kept")], GENERATED);
    const providers: OutLiveProvider[] = [
      {
        name: "ticketmaster",
        isConfigured: () => true,
        fetchTonight: async () => {
          throw new Error("Ticketmaster Discovery API returned 500");
        },
      },
    ];
    const result = await refreshOfficialWhatsOnListings({ now: NOW, store, providers });
    expect(result.ok).toBe(false);
    expect((await store.readAll()).rows.map((row) => row.id)).toEqual(["kept"]);
  });

  it("a failed provider keeps its own rows while another provider advances", async () => {
    const store = memoryStore();
    await store.replaceKind(
      "event",
      [eventRow("old-ticketmaster"), eventRow("kept-luma", "Luma")],
      GENERATED,
    );
    const providers: OutLiveProvider[] = [
      {
        name: "ticketmaster",
        isConfigured: () => true,
        fetchTonight: async () => [eventRow("new")],
      },
      {
        name: "luma",
        isConfigured: () => true,
        fetchTonight: async () => {
          throw new Error("Luma /london: page data missing");
        },
      },
    ];
    const result = await refreshOfficialWhatsOnListings({ now: NOW, store, providers });
    expect(result.ok).toBe(false);
    expect(result.providers).toEqual([
      expect.objectContaining({ name: "ticketmaster", rows: 1 }),
      expect.objectContaining({ name: "luma", error: "Luma /london: page data missing" }),
    ]);
    expect((await store.readAll()).rows.map((row) => row.id).sort()).toEqual(["kept-luma", "new"]);
  });

  it("refreshes quiz, deal, music, and sport feeds into the durable store", async () => {
    const store = memoryStore();
    const result = await refreshWhatsOnListings({
      now: NOW,
      store,
      providers: [
        {
          name: "ticketmaster",
          isConfigured: () => true,
          fetchTonight: async () => [eventRow("event-1")],
        },
      ],
      refreshers: {
        quiz: async () => [quizRow("quiz-1")],
        deal: async () => [kindRow("deal")],
        music: async () => [kindRow("music")],
        sport: async () => [kindRow("sport")],
      },
    });

    expect(result.ok).toBe(true);
    expect(store.kinds.sort()).toEqual(["deal", "event", "music", "quiz", "sport"]);
    expect((await store.readAll()).rows.map((row) => row.kind).sort()).toEqual([
      "deal",
      "event",
      "music",
      "quiz",
      "sport",
    ]);
  });

  it("serves no deal rows from a table that reads no source", async () => {
    const store = memoryStore();
    await store.replaceKind("deal", [kindRow("deal")], GENERATED);
    const result = await refreshWhatsOnListings({
      now: Date.parse("2026-07-20T20:00:00.000Z"),
      store,
      providers: [],
      refreshers: {
        quiz: async () => [],
        music: async () => [],
        sport: async () => [],
      },
    });

    const deals = (await store.readAll()).rows.filter((row) => row.kind === "deal");
    expect(deals.map((row) => `${row.observedAt} ${row.detail ?? ""}`)).toEqual([]);
    expect(result.kinds).toContainEqual({ name: "deal", kind: "deal", rows: 0 });
  });
});

describe("live sport for a London reader", () => {
  it("fills Saturday to Saturday from weekly nights and a fixture file changed this week", async () => {
    const now = Date.parse("2027-01-02T00:10:00Z");
    vi.stubEnv("FOOTBALL_DATA_API_KEY", "");
    vi.stubEnv("THESPORTSDB_API_KEY", "");
    let changed = "2027-01-01T10:00:00Z";
    const matches = [
      { round: "Matchday 20", date: "2027-01-05", time: "19:30", team1: "Arsenal", team2: "Chelsea" },
      { round: "Matchday 20", date: "2027-01-06", time: "20:15", team1: "Manchester City", team2: "Fulham" },
      { round: "Matchday 21", date: "2027-01-09", time: "20:00", team1: "Leeds", team2: "Burnley" },
      { round: "Matchday 21", date: "2027-01-09", time: "17:30", team1: "Brentford", team2: "Wolves" },
    ];
    const noTimesYet = [
      { round: "Matchday 22", date: "2027-01-08", time: "15:00", team1: "Hull", team2: "Derby" },
      { round: "Matchday 22", date: "2027-01-08", time: "15:00", team1: "Stoke", team2: "Luton" },
    ];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => new Response(JSON.stringify(
      String(input).includes("/commits?")
        ? [{ sha: "a".repeat(40), commit: { committer: { date: changed } } }]
        : { matches: [...matches, ...noTimesYet] },
    ))));
    try {
      const store = memoryStore();
      const refresh = () => refreshWhatsOnListings({ now, store, providers: [], refreshers: { quiz: async () => [] } });
      const first = await refresh();
      expect(first.failed).toEqual([]);
      const { rows } = await store.readAll();
      expect(rows.filter((row) => row.id === "music-skehans-saturday-gig").map((row) => row.startsAt)).toEqual([
        "2027-01-02T21:00:00+00:00", "2027-01-09T21:00:00+00:00",
      ]);
      const titles = new Set(rows.filter((row) => row.kind === "sport").map((row) => row.title));
      expect(rows.filter((row) => !isVibesListingId(row.id)).map((row) => row.id)).toEqual([]);
      expect(titles).toEqual(new Set(matches.map(({ team1, team2 }) => `${team1} v ${team2} - Premier League`)));

      // An old file cannot vouch for a match, and it is no outage.
      changed = "2026-09-22T10:00:00Z";
      expect(await refresh()).toMatchObject({ ok: true, failed: [] });
      expect((await store.readAll()).rows.filter((row) => row.kind === "sport")).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    { licensed: "ready", openFootball: "ready" },
    { licensed: "empty", openFootball: "ready" },
    { licensed: "unconfigured", openFootball: "ready" },
    { licensed: "ready", openFootball: "empty" },
    { licensed: "ready", openFootball: "failed" },
  ])("stores each match once per pub with its source: %j", async ({ licensed, openFootball }) => {
    const now = Date.parse("2026-10-05T12:00:00Z");
    vi.stubEnv("FOOTBALL_DATA_API_KEY", licensed === "unconfigured" ? "" : "test-key");
    vi.stubEnv("THESPORTSDB_API_KEY", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const isOpenFootball = url.includes("api.github.com");
      const state = isOpenFootball ? openFootball : licensed;
      if (state === "failed") throw new Error("provider unavailable");
      if (url.includes("/commits?")) {
        return new Response(JSON.stringify([{ sha: "a".repeat(40), commit: { committer: { date: "2026-10-05T10:00:00Z" } } }]));
      }
      const matches = state === "empty" ? [] : isOpenFootball
        ? [
          { date: "2026-10-09", time: "20:00", team1: "Arsenal", team2: "Chelsea" },
          { date: "2026-10-09", time: "20:00", team1: "Bournemouth", team2: "Brentford" },
          { date: "2026-10-09", time: "20:00", team1: "Chelsea", team2: "Arsenal" },
          { date: "2026-10-09", time: "21:00", team1: "Everton", team2: "Fulham" },
          { date: "2026-10-10", time: "20:00", team1: "Arsenal", team2: "Chelsea" },
        ]
        : url.includes("/PL/") || url.includes("/CL/") ? [{
          id: url.includes("/PL/") ? 1 : 2,
          utcDate: "2026-10-09T19:00:00Z",
          status: "SCHEDULED",
          homeTeam: { name: "Arsenal FC" },
          awayTeam: { name: "Chelsea FC" },
          competition: { name: url.includes("/PL/") ? "Premier League" : "Champions League" },
        }] : [];
      return new Response(JSON.stringify({ matches }));
    }));
    try {
      const store = memoryStore();
      const result = await refreshWhatsOnListings({
        now, store, providers: [],
        refreshers: { quiz: async () => [], deal: async () => [], music: async () => [] },
      });
      expect(result.kinds.find((kind) => kind.kind === "sport")?.error).toBeUndefined();
      const { rows } = await store.readAll();
      // With a key, a league football-data.org lists as empty is empty. The file never fills it in.
      expect(rows.length > 0).toBe(licensed !== "empty");
      if (licensed === "unconfigured") {
        expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("no football fixtures"));
        expect(vi.mocked(fetch).mock.calls.every(([url]) => String(url).includes("api.github.com"))).toBe(true);
      }
      const pubs = new Set(rows.map((row) => row.source.url));
      for (const pub of pubs) {
        const pubRows = rows.filter((row) => row.source.url === pub);
        expect(pubRows).toHaveLength(licensed === "ready" ? 2 : 5);
        const arsenal = pubRows.filter((row) => row.title.startsWith("Arsenal") && row.title.endsWith("Premier League") && Date.parse(row.startsAt ?? "") === Date.parse("2026-10-09T19:00:00Z"));
        expect(arsenal).toHaveLength(1);
        expect(defined(arsenal[0]).detail).toContain(
          licensed === "ready" ? "Fixture per football-data.org" : "Fixture per OpenFootball",
        );
        if (licensed !== "ready") {
          expect(pubRows.find((row) => row.title.includes("Bournemouth"))?.detail).toContain("Fixture per OpenFootball");
        }
      }
    } finally {
      warn.mockRestore();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it.each<{
    licensedFailure: "all" | "PL" | "none";
    /** The file is only read without a key, so this case has none. */
    openFootballFails: boolean;
    /** The file still lists a match that football-data.org called off before it went down. */
    calledOff?: boolean;
    footballKickoff?: string;
    rugbyKickoff?: string;
  }>([
    { licensedFailure: "all", openFootballFails: false },
    { licensedFailure: "none", openFootballFails: true },
    { licensedFailure: "none", openFootballFails: false },
    { licensedFailure: "PL", openFootballFails: false },
    { licensedFailure: "PL", openFootballFails: false, calledOff: true },
    { licensedFailure: "PL", openFootballFails: false, footballKickoff: "2026-08-24T17:00:00Z" },
    { licensedFailure: "PL", openFootballFails: false, footballKickoff: "2026-09-04T19:00:00Z" },
    { licensedFailure: "PL", openFootballFails: false, footballKickoff: "2026-08-29T14:00:00Z" },
    { licensedFailure: "all", openFootballFails: false, rugbyKickoff: "2026-08-25T19:00:00Z" },
    { licensedFailure: "PL", openFootballFails: false, rugbyKickoff: "2026-08-25T19:00:00Z" },
    { licensedFailure: "none", openFootballFails: false, rugbyKickoff: "2026-08-25T19:00:00Z" },
    { licensedFailure: "all", openFootballFails: false, rugbyKickoff: "2026-08-24T17:00:00Z" },
    { licensedFailure: "all", openFootballFails: false, rugbyKickoff: "2026-09-04T19:00:00Z" },
  ])("keeps only the failed league's stored matches: %j", async ({ licensedFailure, openFootballFails, calledOff, footballKickoff, rugbyKickoff }) => {
    vi.stubEnv("FOOTBALL_DATA_API_KEY", openFootballFails ? "" : "test-key");
    vi.stubEnv("THESPORTSDB_API_KEY", rugbyKickoff ? "paid-test-key" : "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("api.github.com")) {
        if (openFootballFails) throw new Error("provider unavailable");
        if (url.includes("/contents/")) return new Response(JSON.stringify({ matches: calledOff
          ? [{ round: "Matchday 2", date: "2026-08-25", time: "20:00", team1: "Arsenal", team2: "Chelsea" }] : [] }));
        return new Response(JSON.stringify([
          { sha: "a".repeat(40), commit: { committer: { date: calledOff ? "2026-08-24T10:00:00Z" : "2026-08-01T10:00:00Z" } } },
        ]));
      }
      if (url.includes("football-data.org")) {
        if (licensedFailure === "all" || (licensedFailure === "PL" && url.includes("/PL/"))) {
          throw new Error("provider unavailable");
        }
        return new Response(JSON.stringify({ matches: footballKickoff ? [{
          id: 1,
          utcDate: footballKickoff,
          status: "SCHEDULED",
          homeTeam: { name: "Arsenal" },
          awayTeam: { name: "Chelsea" },
        }] : [] }));
      }
      return new Response(JSON.stringify({ events: rugbyKickoff ? [{
        idEvent: "rugby-1",
        strHomeTeam: "Harlequins",
        strAwayTeam: "Bath",
        strTimestamp: rugbyKickoff,
        strStatus: "NS",
      }] : [] }));
    }));
    try {
      const store = memoryStore();
      const stored = (id: string, title: string): WhatsOnRow => ({ ...kindRow("sport"), id, title, placeName: id });
      const league = stored("sport-fixture-fd-9-pub", "Leeds v Everton - Premier League");
      const europe = stored("sport-fixture-fd-8-pub", "Arsenal v Inter - Champions League");
      const file = stored("sport-fixture-of-a-pub", "Fulham v Brentford - Premier League");
      await store.replaceKind("sport", [league, europe, file], GENERATED);
      const result = await refreshWhatsOnListings({
        now: NOW,
        store,
        providers: [],
        refreshers: { quiz: async () => [], deal: async () => [], music: async () => [] },
      });
      const report = result.kinds.find((kind) => kind.kind === "sport");
      expect(report?.error).toBeUndefined();
      expect(result.ok).toBe(licensedFailure === "none" && !openFootballFails);
      const named = result.failed.map((entry) => entry.split(":")[0]);
      expect(named).toEqual([
        ...(licensedFailure === "none" ? [] : ["football-data.org Premier League"]),
        ...(licensedFailure === "all" ? ["football-data.org UEFA Champions League", "football-data.org Championship"] : []),
        ...(openFootballFails && licensedFailure === "none" ? ["OpenFootball"] : []),
      ]);
      const after = (await store.readAll()).rows;
      expect(after.filter((row) => row.title.startsWith("Arsenal v Chelsea") && licensedFailure !== "none")).toEqual([]);
      const left = after.filter((row) => [league, europe, file].some((old) => old.id === row.id));
      expect(left).toEqual([
        ...(openFootballFails || licensedFailure !== "none" ? [league] : []),
        ...(licensedFailure === "all" ? [europe] : []),
        ...(openFootballFails || licensedFailure !== "none" ? [file] : []),
      ]);
    } finally {
      warn.mockRestore();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
