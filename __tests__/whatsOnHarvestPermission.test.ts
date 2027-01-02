// No allowed policy row means no request at all. With a row, robots is read by
// lib/harvest/robots.ts, a failed robots read refuses, and the directory walk
// stays on its own host.

import { afterEach, describe, expect, it, vi } from "vitest";

const policy = vi.hoisted(() => ({ grants: new Map<string, unknown>(), removed: new Set<string>() }));

// A test may GRANT a row the table does not hold, to prove what happens after
// permission, or REMOVE one it does hold, to prove what happens without it.
// Nothing outside this file can do either.
vi.mock("@/lib/harvest/sourcePolicy.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/harvest/sourcePolicy")>();
  return {
    ...actual,
    harvestSource: (id: string) =>
      policy.removed.has(id) ? undefined : (policy.grants.get(id) ?? actual.harvestSource(id)),
  };
});

import { harvestSource } from "@/lib/harvest/sourcePolicy";
import {
  QUESTION_ONE_MAX_PAGES,
  QUESTION_ONE_SOURCE_ID,
  questionOneDirectoryPageUrl,
} from "@/scripts/whatson/questionOneDirectory.mjs";
import {
  GREENE_KING_SPORT_SOURCE_ID,
  openGreeneKingSportReader,
} from "@/scripts/whatson/scrape_greene_king_sport.mjs";
import {
  refreshQuestionOneQuiz,
  refreshWhatsOnListings,
} from "@/lib/whatsOnRefresh.server";
import type { WhatsOnListingStore } from "@/lib/whatsOnListingStore";
import type { WhatsOnRow } from "@/lib/whatsOn";

const CHALLENGE = "<!DOCTYPE html><html><head><title>Just a moment...</title></head><body></body></html>";

function grant(id: string, url: string) {
  policy.grants.set(id, {
    id,
    label: id,
    url,
    kind: "venue-events",
    firstParty: true,
    access: { allowed: true, evidence: "test grant", checkedOn: "2026-10-16" },
    notes: "test grant",
  });
}

function fakeFetch(routes: Record<string, () => Response>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const route = routes[url];
    if (!route) throw new Error(`unexpected fetch ${url}`);
    return route();
  });
}

const fetchedUrls = (mock: ReturnType<typeof fakeFetch>) => mock.mock.calls.map(([input]) => String(input));
const noSleep = async () => {};
const NOW = Date.parse("2026-10-16T20:00:00.000Z");

afterEach(() => {
  policy.grants.clear();
  policy.removed.clear();
  vi.restoreAllMocks();
});

// The directory JSON as WordPress serves it: the list, plus the page count.
function directoryPage(records: unknown[], totalPages: number) {
  return () =>
    new Response(JSON.stringify(records), {
      headers: { "content-type": "application/json", "x-wp-totalpages": String(totalPages) },
    });
}

describe("what's-on crawlers: no allowed policy row, no request", () => {
  it("allows Question One (captain, 28 Oct 2026) and holds no row for Greene King sport", () => {
    expect(harvestSource(QUESTION_ONE_SOURCE_ID)).toMatchObject({
      kind: "quiz-directory",
      firstParty: true,
      url: "https://questionone.com/wp-json/wp/v2/venues",
      access: { allowed: true, checkedOn: "2026-10-28" },
    });
    expect(harvestSource(GREENE_KING_SPORT_SOURCE_ID)).toBeUndefined();
  });

  it("refuses the Greene King sport reader before any fetch", async () => {
    const fetchImpl = fakeFetch({});
    await expect(openGreeneKingSportReader({ fetchImpl, sleep: noSleep })).rejects.toThrow(
      /^REFUSED greene-king-pub-sport: .*no row/,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("what's-on crawlers: robots is read by lib/harvest/robots.ts", () => {
  const QO_ROBOTS = "https://questionone.com/robots.txt";
  const QO_API = "https://questionone.com/wp-json/wp/v2/venues";
  const GK_ROBOTS = "https://www.greeneking.co.uk/robots.txt";

  const refusals: Array<[string, () => Response]> = [
    ["401", () => new Response("", { status: 401 })],
    ["403", () => new Response("Forbidden", { status: 403 })],
    ["a 200 challenge page", () => new Response(CHALLENGE, { status: 200 })],
    ["a 503", () => new Response("down", { status: 503 })],
  ];

  for (const [label, robots] of refusals) {
    it(`Question One refuses on ${label} and fetches no page`, async () => {
      grant(QUESTION_ONE_SOURCE_ID, QO_API);
      const fetchImpl = fakeFetch({ [QO_ROBOTS]: robots });
      await expect(refreshQuestionOneQuiz(NOW, { fetchImpl })).rejects.toThrow(/^REFUSED /);
      expect(fetchedUrls(fetchImpl)).toEqual([QO_ROBOTS]);
    });

    it(`Greene King sport refuses on ${label} and fetches no page`, async () => {
      grant(GREENE_KING_SPORT_SOURCE_ID, "https://www.greeneking.co.uk/pubs/");
      const fetchImpl = fakeFetch({ [GK_ROBOTS]: robots });
      await expect(openGreeneKingSportReader({ fetchImpl, sleep: noSleep })).rejects.toThrow(/^REFUSED /);
      expect(fetchedUrls(fetchImpl)).toEqual([GK_ROBOTS]);
    });
  }

  it("opens the Greene King sport reader on a robots.txt 404", async () => {
    grant(GREENE_KING_SPORT_SOURCE_ID, "https://www.greeneking.co.uk/pubs/");
    const fetchImpl = fakeFetch({ [GK_ROBOTS]: () => new Response("", { status: 404 }) });
    await expect(openGreeneKingSportReader({ fetchImpl, sleep: noSleep })).resolves.toBeTypeOf("function");
    expect(fetchedUrls(fetchImpl)).toEqual([GK_ROBOTS]);
  });
});

// GET /api/cron/refresh-whats-on walks Question One's directory.
describe("what's-on cron: the quiz lane asks the policy table first", () => {
  const QO_ROBOTS = "https://questionone.com/robots.txt";
  const QO_API = "https://questionone.com/wp-json/wp/v2/venues";

  function memoryStore(stored: Map<string, WhatsOnRow[]>): WhatsOnListingStore {
    return {
      async replaceKind(kind, next) {
        stored.set(kind, next);
        return { written: next.length };
      },
      async readAll() {
        return { rows: [...stored.values()].flat(), generatedAt: null };
      },
      async readGeneratedAt() {
        return { generatedAt: null };
      },
    };
  }

  it("refuses before any fetch when the table has no row", async () => {
    policy.removed.add(QUESTION_ONE_SOURCE_ID);
    const fetchImpl = fakeFetch({});
    await expect(refreshQuestionOneQuiz(NOW, { fetchImpl })).rejects.toThrow(
      /^REFUSED questionone-quiz-venues: .*no row/,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reports the quiz kind as refused, keeps its stored rows and does not fail the run", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    policy.removed.add(QUESTION_ONE_SOURCE_ID);
    const globalFetch = vi.spyOn(globalThis, "fetch");
    const kept = { id: "quiz-kept", kind: "quiz" } as WhatsOnRow;
    const stored = new Map<string, WhatsOnRow[]>([["quiz", [kept]]]);
    const store = memoryStore(stored);
    const result = await refreshWhatsOnListings({
      now: NOW,
      store,
      providers: [{ name: "ticketmaster", isConfigured: () => false, fetchTonight: async () => [] }],
      refreshers: { deal: async () => [], music: async () => [], sport: async () => [] },
    });
    expect(globalFetch).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(result.kinds).toContainEqual({
      name: "quiz",
      kind: "quiz",
      rows: 0,
      refused: expect.stringMatching(/^REFUSED questionone-quiz-venues: .*no row/),
    });
    expect(stored.get("quiz")).toEqual([kept]);
  });

  it("with the row, asks robots.txt first and reads the whole directory on the row's own url", async () => {
    const page1 = questionOneDirectoryPageUrl(QO_API, 1);
    const page2 = questionOneDirectoryPageUrl(QO_API, 2);
    const fetchImpl = fakeFetch({
      [QO_ROBOTS]: () => new Response("User-agent: *\nDisallow: /wp-admin/\n"),
      [page1]: directoryPage([
        { link: "https://questionone.com/venues/a/", title: { rendered: "A" }, acf: { location: { lat: 51.53, lng: -0.11 }, dates: [{ day: "Monday", time: "19:30:00" }] } },
      ], 2),
      [page2]: directoryPage([], 2),
    });
    await expect(refreshQuestionOneQuiz(NOW, { fetchImpl })).resolves.toEqual(expect.any(Array));
    expect(fetchedUrls(fetchImpl)).toEqual([QO_ROBOTS, page1, page2]);
  });

  it.each([
    ["an empty list", []],
    ["venues without a quiz night", [{ link: "https://questionone.com/venues/a/", title: { rendered: "A" } }]],
    ["quiz nights with no place", [{ link: "https://questionone.com/venues/a/", title: { rendered: "A" }, acf: { dates: [{ day: "Monday", time: "19:30:00" }] } }]],
  ])("refuses a directory that answers with %s", async (_, records) => {
    const fetchImpl = fakeFetch({
      [QO_ROBOTS]: () => new Response("", { status: 404 }),
      [questionOneDirectoryPageUrl(QO_API, 1)]: directoryPage(records, 1),
    });
    await expect(refreshQuestionOneQuiz(NOW, { fetchImpl })).rejects.toThrow(/states a quiz night for 0 of/);
  });

  it("keeps the stored night, with its own check date, of a venue it cannot read this time", async () => {
    const venue = (slug: string, acf: object) => ({ link: `https://questionone.com/venues/${slug}/`, title: { rendered: slug }, acf });
    const location = { lat: 51.53, lng: -0.11 };
    const read = (records: unknown[]) => fakeFetch({
      [QO_ROBOTS]: () => new Response("", { status: 404 }),
      [questionOneDirectoryPageUrl(QO_API, 1)]: directoryPage(records, 1),
    });
    const good = { location, dates: [{ day: "Monday", time: "19:30" }] };
    const first = await refreshQuestionOneQuiz(NOW, { fetchImpl: read([venue("a", good), venue("b", good), venue("c", good), venue("d", good), venue("e", good), venue("f", good), venue("g", good)]) });
    const store = memoryStore(new Map([["quiz", first]]));
    const later = await refreshQuestionOneQuiz(NOW + 3_600_000, { fetchImpl: read([
      venue("a", good), venue("d", good), venue("g", good), venue("h", good),
      venue("b", { location, dates: [{ day: "Monday", time: "TBC" }] }),
      venue("c", { location, dates: [] }),
      venue("e", { ...good, location: { lat: 0, lng: 0 } }),
      { ...venue("f", good), title: { rendered: "" } },
    ]) }, store);
    const observed = (rows: WhatsOnRow[]) => Object.fromEntries(rows.map((row) => [row.id, row.observedAt]));
    expect(Object.keys(observed(later)).sort()).toEqual(["a", "b", "d", "e", "f", "g", "h"].map((slug) => `quiz-qo-${slug}`));
    for (const id of ["quiz-qo-b", "quiz-qo-e", "quiz-qo-f"]) expect(observed(later)[id]).toBe(observed(first)[id]);
  });

  it("refuses a part read: a directory longer than the page cap keeps the stored quiz rows", async () => {
    const routes: Record<string, () => Response> = {
      [QO_ROBOTS]: () => new Response("", { status: 404 }),
    };
    for (let page = 1; page <= QUESTION_ONE_MAX_PAGES; page += 1) {
      routes[questionOneDirectoryPageUrl(QO_API, page)] = directoryPage([], QUESTION_ONE_MAX_PAGES + 1);
    }
    const fetchImpl = fakeFetch(routes);
    vi.stubGlobal("fetch", fetchImpl);
    const kept = { id: "quiz-kept", kind: "quiz" } as WhatsOnRow;
    const stored = new Map<string, WhatsOnRow[]>([["quiz", [kept]]]);
    try {
      const result = await refreshWhatsOnListings({
        now: NOW,
        store: memoryStore(stored),
        providers: [{ name: "ticketmaster", isConfigured: () => false, fetchTonight: async () => [] }],
        refreshers: { deal: async () => [], music: async () => [], sport: async () => [] },
      });
      expect(result.ok).toBe(false);
      expect(result.kinds).toContainEqual({
        name: "quiz",
        kind: "quiz",
        rows: 0,
        error: expect.stringMatching(/more than 5 pages/),
      });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(stored.get("quiz")).toEqual([kept]);
    expect(fetchedUrls(fetchImpl)).toHaveLength(1 + QUESTION_ONE_MAX_PAGES);
  });
});

it("releases a rejected directory body", async () => {
  const cancel = vi.fn();
  const source = harvestSource(QUESTION_ONE_SOURCE_ID);
  if (!source) throw new Error("Missing permitted fixture source");
  const QO_API = source.url;
  const QO_ROBOTS = new URL("/robots.txt", QO_API).href;
  grant(QUESTION_ONE_SOURCE_ID, QO_API);
  const fetchImpl = fakeFetch({
    [QO_ROBOTS]: () => new Response("", { status: 404 }),
    [questionOneDirectoryPageUrl(QO_API, 1)]: () => new Response(new ReadableStream({ cancel }), {
      status: 503, headers: { "content-type": "application/json" },
    }),
  });
  await expect(refreshQuestionOneQuiz(NOW, { fetchImpl })).rejects.toThrow(/returned 503/);
  expect(cancel).toHaveBeenCalledOnce();
});
