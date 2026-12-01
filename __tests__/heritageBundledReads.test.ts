import { beforeEach, expect, it, vi } from "vitest";

const packs = vi.hoisted(() => ({ values: new Map<string, string | Error>() }));

vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  return { ...actual, readFile: async (...args: Parameters<typeof actual.readFile>) => {
    const name = [...packs.values.keys()].find((key) => String(args[0]).endsWith(key));
    if (!name) return actual.readFile(...args);
    const value = packs.values.get(name)!;
    if (value instanceof Error) throw value;
    return value;
  } };
});
vi.mock("@/lib/venueIndex", () => ({
  lookupCanonicalVenue: async () => ({ status: "found", canonicalId: "venue-test" }),
  getVenueIndexSnapshot: async () => ({ complete: true, index: new Map() }),
}));
vi.mock("@/lib/harvestOverlayVenue", () => ({ resolveHarvestOverlayVenue: async () => ({ status: "unknown" }) }));
vi.mock("@/lib/serverEnv", () => ({ assertProductionSecrets: () => {} }));

const emptyPacks: Record<string, unknown> = {
  "historic_pubs.json": [],
  "heritage_listings.json": { listings: {} },
  "osm_wikidata/london.json": { version: 1, fetchedAt: "2026-11-25", links: [] },
  "wikidata_history/london.json": { version: 1, retrievedAt: "2026-11-25", license: "CC0 1.0", items: {} },
};

beforeEach(() => {
  vi.resetModules();
  packs.values.clear();
  for (const [name, value] of Object.entries(emptyPacks)) packs.values.set(name, JSON.stringify(value));
});

it.each(Object.keys(emptyPacks).flatMap((name) => ["unreadable", "invalid-json", "invalid-shape"].map((failure) => ({ name, failure }))))(
  "reports $failure in $name as unavailable and can recover", async ({ name, failure }) => {
    packs.values.set(name, failure === "unreadable" ? new Error("test read failure") : failure === "invalid-json" ? "{" : "null");
    const { answerHeritage, retrieveHeritageWithStatus, HERITAGE_UNAVAILABLE_LINE, NO_STORY_LINE } = await import("@/lib/heritage");
    const input = { venueId: "venue-test", venueName: "Test pub", question: "What is its history?" };
    expect(await retrieveHeritageWithStatus(input)).toEqual({ status: "degraded", facts: [] });
    const { GET } = await import("@/app/api/heritage/route");
    const request = new Request("http://localhost/api/heritage?venueId=venue-test&venueName=Test%20pub");
    const response = await GET(request);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(await response.json()).toEqual({ status: "degraded", facts: [] });
    const failed = await answerHeritage(input);
    expect(failed.answer).toBe(HERITAGE_UNAVAILABLE_LINE);
    expect(failed.clarifyingQuestion).toBeUndefined();
    packs.values.set(name, JSON.stringify(emptyPacks[name]));
    expect(await retrieveHeritageWithStatus(input)).toEqual({ status: "ready", facts: [] });
    expect(await (await GET(request)).json()).toEqual({ status: "ready", facts: [] });
    expect((await answerHeritage(input)).answer).toBe(NO_STORY_LINE);
  },
);

it("preserves verified facts while reporting another source's failure", async () => {
  packs.values.set("historic_pubs.json", new Error("test read failure"));
  packs.values.set("heritage_listings.json", JSON.stringify({ listings: {
    "venue-test": { fact: "Grade II listed public house.", url: "https://historicengland.org.uk/listing/the-list/list-entry/1111111" },
  } }));
  const { answerHeritage, HERITAGE_UNAVAILABLE_LINE } = await import("@/lib/heritage");
  const answer = await answerHeritage({ venueId: "venue-test", venueName: "Test pub", question: "Tell me its history" });
  expect(answer.answer).toContain("Grade II listed public house");
  expect(answer.answer).toContain(HERITAGE_UNAVAILABLE_LINE);
  expect(answer.citations).toContainEqual({ source: "nhle", ref: "https://historicengland.org.uk/listing/the-list/list-entry/1111111" });
  const { GET } = await import("@/app/api/heritage/route");
  const response = await GET(new Request("http://localhost/api/heritage?venueId=venue-test&venueName=Test%20pub"));
  expect(await response.json()).toEqual({ status: "degraded", facts: [
    { source: "nhle", fact: "Grade II listed public house.", sourceRef: "https://historicengland.org.uk/listing/the-list/list-entry/1111111" },
  ] });
});

it("reports an unexpected heritage read failure without claiming absence", async () => {
  vi.doMock("@/lib/heritage", async (original) => ({
    ...await original<typeof import("@/lib/heritage")>(),
    retrieveHeritageWithStatus: async () => { throw new Error("test read failure"); },
  }));
  try {
    const { GET } = await import("@/app/api/heritage/route");
    const response = await GET(new Request("http://localhost/api/heritage?venueName=Test%20pub"));
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(await response.json()).toEqual({ status: "degraded", facts: [] });
  } finally {
    vi.doUnmock("@/lib/heritage");
  }
});
