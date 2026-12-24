import { promises as fs } from "fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

import { GET } from "@/app/api/pint-drops/route";
import { buildPassport, hasPassportAreas } from "@/lib/passport";
import { __resetPintDrops, addPintDrop, type PintDrop } from "@/lib/pintDrops";
import { memoryPintDropStore } from "@/lib/pintDropsStore";
import { buildPassportShareText } from "@/lib/shareArtifacts";
import { getVenueIndex, resetVenueIndexForTests } from "@/lib/venueIndex";
import { resetVenueAliasesForTests } from "@/lib/venueAliases";
import { badgeVisitsFrom } from "@/lib/visitBadges";

const author = "local_lifetime_geography_049";
function seed(index: number, venueId: string, handle = author) {
  const drop: PintDrop = {
    id: `lifetime-geography-${index}`, venueId, handle, drink: "", priceGbp: null,
    passedDownNote: "Disposable local fixture", era: "", provenance: "anecdote",
    status: "visible", visibility: "public",
    createdAt: new Date(Date.UTC(2026, 0, 1) + index * 60000).toISOString(),
  };
  addPintDrop(drop);
}

beforeEach(() => {
  resetVenueIndexForTests();
  resetVenueAliasesForTests();
});

afterEach(() => {
  __resetPintDrops();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetVenueIndexForTests();
  resetVenueAliasesForTests();
});

describe("public author API to lifetime Passport geography", () => {
  for (const handle of [author, "apubmaxxer"]) {
    it(`withholds anonymous and retired attribution for author ${handle}`, async () => {
      seed(0, "venue-eltcmh", handle);
      for (const retired of [false, true]) {
        addPintDrop({
          id: retired ? "retired-author-drop" : "private-author-drop",
          venueId: "venue-wrpmzq", handle,
          drink: "", priceGbp: null, passedDownNote: "Withheld observation",
          era: "", provenance: "anecdote", status: "visible",
          visibility: retired ? "public" : "anonymous",
          ...(retired ? { authorRetiredAt: "2026-01-02T00:00:00Z" } : {}),
          createdAt: "2026-02-01T00:00:00.000Z",
        });
      }
      const publicResponse = await GET(new Request("http://localhost/api/pint-drops?venueId=venue-wrpmzq"));
      expect(publicResponse.status).toBe(200);
      expect((await publicResponse.json()).drops).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: "private-author-drop", visibility: "anonymous" }),
        expect.objectContaining({ id: "retired-author-drop" }),
      ]));
      const response = await GET(new Request(`http://localhost/api/pint-drops?author=${handle}`));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.drops.map((drop: { id: string }) => drop.id)).toEqual(["lifetime-geography-0"]);
      expect(body.passportAreas).toEqual(["City of London"]);
    });
  }

  for (const total of [500, 501, 502]) {
    it(`retains older City and Hackney areas among ${total} visible drops`, async () => {
      vi.stubGlobal("fetch", async () => { throw new Error("Local fixture forbids provider/network calls"); });
      const index = await getVenueIndex();
      expect(index.get("venue-eltcmh")?.borough).toBe("City of London");
      expect(index.get("venue-wrpmzq")?.borough).toBe("Hackney");
      expect(index.get("venue-1pfnt71")?.borough).toBe("Camden");
      for (let i = 0; i < total; i++) {
        seed(i, i === 0 ? "venue-eltcmh" : i === 1 ? "venue-wrpmzq" : "venue-1pfnt71");
      }
      const response = await GET(new Request(`http://localhost/api/pint-drops?author=${author}`));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(hasPassportAreas(body)).toBe(true);
      const passport = buildPassport(body.drops, { areas: body.passportAreas });
      expect(body.drops).toHaveLength(Math.min(total, 500));
      expect(passport.boroughs).toEqual(["Camden", "City of London", "Hackney"]);
      expect(buildPassportShareText({
        displayName: "Local", pubs: passport.pubs, boroughs: passport.boroughs.length,
        cityVisited: passport.boroughs.includes("City of London"), pints: passport.pints,
        isEmpty: passport.isEmpty,
      })).toContain("2 boroughs + the City of London");
    });
  }

  it("keeps earned badges after 500 newer rounds push the old pints out of the timeline", async () => {
    for (let i = 0; i < 600; i++) {
      const old = i < 100;
      addPintDrop({
        id: `kept-badge-${i}`, venueId: "venue-eltcmh", handle: author, drink: old ? "Lager" : "Coffee",
        measure: old ? "pint" : "other", priceGbp: old ? 5 : 3, passedDownNote: "", era: "",
        provenance: "contributor", status: "visible", visibility: "public",
        createdAt: old ? "2026-12-24T20:00:00.000Z" : "2026-12-25T12:00:00.000Z",
      });
    }
    const body = await (await GET(new Request(`http://localhost/api/pint-drops?author=${author}`))).json();
    expect(body.drops).toHaveLength(500);
    expect(body.drops.every((drop: { drink: string }) => drop.drink === "Coffee")).toBe(true);
    const badgeVisits = badgeVisitsFrom(body);
    expect(badgeVisits).toEqual({ pintsBefore: 100, visitsBefore: 1, visitsSince: 1 });
    expect(buildPassport(body.drops, { areas: body.passportAreas, badgeVisits }).badges.map(({ id }) => id))
      .toEqual(["regular", "local-legend"]);
  });

  it("keeps unrelated-author crowding out of the author-scoped API", async () => {
    seed(0, "venue-eltcmh");
    seed(1, "venue-wrpmzq");
    for (let i = 2; i < 603; i++) seed(i, "venue-1pfnt71", "unrelated_author");
    const response = await GET(new Request(`http://localhost/api/pint-drops?author=${author}`));
    const body = await response.json();
    expect(body.drops).toHaveLength(2);
    expect(body.passportAreas).toEqual(["City of London", "Hackney"]);
  });

  it("keeps the global feed bounded without declaring complete author geography", async () => {
    seed(0, "venue-eltcmh");
    const response = await GET(new Request("http://localhost/api/pint-drops"));
    expect(await response.json()).not.toHaveProperty("passportAreas");
  });

  it("preserves canonical City geography under a venue filter", async () => {
    seed(0, "venue-1sw9ofl");
    const response = await GET(new Request(
      `http://localhost/api/pint-drops?author=${author}&venueId=venue-eltcmh&city=manchester`,
    ));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.passportAreas).toEqual(["City of London"]);
    expect(body.drops).toHaveLength(1);
    expect(body.drops[0].venueId).toBe("venue-eltcmh");
  });

  it("does not require an unrelated city pack for London geography", async () => {
    seed(0, "venue-eltcmh");
    const realRead = fs.readFile.bind(fs);
    vi.spyOn(fs, "readFile").mockImplementation(async (file, ...args) => {
      if (String(file).endsWith("cities/manchester/venues_slim.json")) {
        throw new Error("Disposable unrelated city pack failure");
      }
      return realRead(file, ...args);
    });
    const response = await GET(new Request(`http://localhost/api/pint-drops?author=${author}`));
    expect(response.status).toBe(200);
    expect((await response.json()).passportAreas).toEqual(["City of London"]);
    const unavailable = await GET(new Request(`http://localhost/api/pint-drops?author=${author}&city=manchester`));
    expect(unavailable.status).toBe(503);
    expect((await unavailable.json()).code).toBe("STORE_UNAVAILABLE");
  });

  it("fails the API read when complete geography cannot be read", async () => {
    seed(0, "venue-eltcmh");
    vi.spyOn(memoryPintDropStore, "listVisibleAuthorHistory").mockRejectedValueOnce(new Error("Disposable read failure"));
    const response = await GET(new Request(`http://localhost/api/pint-drops?author=${author}`));
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.code).toBe("STORE_UNAVAILABLE");
    expect(body).not.toHaveProperty("passportAreas");
  });

  for (const data of ["venues", "aliases"] as const) {
    for (const failure of ["read", "parse"] as const) {
      for (const scoped of [false, true]) {
        it(`refuses complete geography after a ${data} ${failure} failure with venue scope ${scoped}`, async () => {
          seed(0, "venue-1sw9ofl");
          const realRead = fs.readFile.bind(fs);
          vi.spyOn(fs, "readFile").mockImplementation(async (file, ...args) => {
            const failedPath = data === "venues"
              ? "public/data/venues_slim.json"
              : "public/data/venue_id_aliases.json";
            if (String(file).endsWith(failedPath)) {
              if (failure === "read") throw new Error("Disposable data read failure");
              return "{";
            }
            return realRead(file, ...args);
          });
          const response = await GET(new Request(
            `http://localhost/api/pint-drops?author=${author}${scoped ? "&venueId=venue-eltcmh&city=manchester" : ""}`,
          ));
          expect(response.status).toBe(503);
          const body = await response.json();
          expect(body.code).toBe("STORE_UNAVAILABLE");
          expect(body).not.toHaveProperty("passportAreas");
          expect(hasPassportAreas(body)).toBe(false);
        });
      }
    }
  }
});
