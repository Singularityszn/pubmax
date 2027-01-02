// The passport rules (lib/profilePassport.ts): the Been fold across three
// sources, who may read what, the explicit overlap, the taste card in stored
// facts, and the top-ten share list.

import { describe, expect, it } from "vitest";

import {
  aggregateBeen,
  beenSourcesFor,
  passportAccess,
  sharedTopFive,
  sharedWantToTry,
  type BeenSighting,
  type RankedVenue,
} from "@/lib/profilePassport";
import { passportTrails } from "@/lib/passportTrails";
import { stampPlace, stampPlaces, stampPubName, stampStreet } from "@/lib/passportStamps";

describe("aggregateBeen", () => {
  it("folds the diary, drops and plans into one row per pub, newest day first", () => {
    const sightings: BeenSighting[] = [
      { venueId: "lamb", venueName: "The Lamb", date: "2026-10-01", source: "diary" },
      { venueId: "lamb", venueName: "", date: "2026-10-20T19:00:00.000Z", source: "pint_drop" },
      { venueId: "lamb", venueName: "The Lamb (Holborn)", date: "2026-09-02", source: "plan" },
      { venueId: "mitre", venueName: "Ye Olde Mitre", date: "2026-10-10", source: "plan" },
      { venueId: "stars", venueName: "Seven Stars", date: "2026-10-10", source: "pint_drop" },
      { venueId: "stars", venueName: "Seven Stars", date: "2026-10-10", source: "pint_drop" },
    ];
    const been = aggregateBeen(sightings);
    expect(been.map((venue) => venue.venueId)).toEqual(["lamb", "stars", "mitre"]);
    expect(been[0]).toEqual({
      venueId: "lamb",
      venueName: "The Lamb",
      lastDate: "2026-10-20",
      sources: ["diary", "pint_drop", "plan"],
    });
    expect(been[1]!.sources).toEqual(["pint_drop"]);
  });
});

describe("passportAccess", () => {
  const cases: Array<[Parameters<typeof passportAccess>, string]> = [
    [["been", "owner", true], "full"],
    [["been", "mate", true], "shared"],
    [["been", "stranger", true], "none"],
    [["been", "stranger", false], "shared"],
    [["overlap", "owner", false], "none"],
    [["overlap", "mate", true], "full"],
    [["overlap", "stranger", false], "none"],
    [["taste", "owner", false], "full"],
    [["taste", "mate", false], "none"],
    [["taste", "stranger", false], "none"],
  ];
  it.each(cases)("%j is %s", (args, expected) => {
    expect(passportAccess(...args)).toBe(expected);
  });

  it("keeps the diary, plans and the Been here list for the owner alone", () => {
    expect(beenSourcesFor("full")).toEqual(["diary", "pint_drop", "plan", "been_here"]);
    expect(beenSourcesFor("shared")).toEqual(["pint_drop"]);
    expect(beenSourcesFor("none")).toEqual([]);
  });
});

function ranked(ids: string[]): RankedVenue[] {
  return ids.map((id, index) => ({ venueId: id, venueName: id.toUpperCase(), place: index + 1 }));
}

describe("explicit overlap", () => {
  it("lists pubs in both top fives, by name, never by either order", () => {
    const viewer = ranked(["e", "a", "c", "x", "y", "b"]);
    const owner = ranked(["b", "c", "a", "z", "w", "e"]);
    // b is sixth for the viewer and e sixth for the owner: neither is shared.
    expect(sharedTopFive(viewer, owner)).toEqual([
      { venueId: "a", venueName: "A" },
      { venueId: "c", venueName: "C" },
    ]);
  });

  it("matches want-to-try on resolved venues only", () => {
    expect(
      sharedWantToTry(
        [{ venueId: "", venueName: "" }, { venueId: "lamb", venueName: "The Lamb" }],
        [{ venueId: "", venueName: "" }, { venueId: "lamb", venueName: "The Lamb" }, { venueId: "mitre", venueName: "Mitre" }],
      ),
    ).toEqual([{ venueId: "lamb", venueName: "The Lamb" }]);
  });
});

describe("the place on a stamp", () => {
  it("names the pub's own city, and names none for a pub no city holds", () => {
    expect(stampPlace("venue-1yd70c7")).toEqual({ name: "London", code: "LDN" });
    expect(stampPlace("venue-mcr-iy010v")).toEqual({ name: "Manchester", code: "MCR" });
    expect(stampPlace("venue-uk-n251829660")).toBeNull();
    expect(stampPubName({ venueId: "venue-lds-abc12", venueName: "" })).toBe("A pub in Leeds");
    expect(stampPubName({ venueId: "venue-uk-n251829660", venueName: " " })).toBe("A pub");
    expect(stampPlaces(["venue-1yd70c7", "venue-mcr-iy010v"])).toBe("2 cities");
    expect(stampPlaces(["venue-1yd70c7", "venue-uk-n251829660"])).toBeNull();
  });

  it("prints the house number and its street together, never a number alone", () => {
    expect([
      ["28a, 28b Jamestown Rd, London NW1 7BY, UK", "The Ice Wharf"],
      ["224, Camden High Street, London, NW1 8QR", "The Pub"],
      ["39-41, Katharine Street, Croydon, CR0 1NX", "The Pub"],
      ["Unit 23, Westmoreland Place, Bromley BR1 1DS, UK", "The Pub"],
      ["The Pub, 307 Ballards Ln, London N12 8LY, UK", "The Pub"],
      ["66 Acton St, London WC1X 9NB", "The Pub"],
      ["762-764, London N12 9QH", "The Pub"],
    ].map(([address, name]) => stampStreet(address, name!))).toEqual([
      "28a, 28b Jamestown Rd", "224 Camden High Street", "39-41 Katharine Street", "Unit 23, Westmoreland Place",
      "307 Ballards Ln", "66 Acton St", "",
    ]);
  });
});

it("counts each matching trail stop once, picks the next unvisited place and keeps completed routes", () => {
  const riverside = ["venue-xvusrx", "venue-1d8a5xb", "venue-16pnwmm", "venue-ekvkuv"];
  const one = passportTrails([riverside[1]!, riverside[1]!, "venue-mcr-iy010v"]);
  expect(one[0]).toMatchObject({ id: "riverside-heritage", earned: 1, total: 4, next: riverside[0] });
  expect(one[0]?.mapHref).toContain("crawl=riverside-heritage");
  expect(passportTrails(riverside).find(trail => trail.id === "riverside-heritage"))
    .toMatchObject({ earned: 4, total: 4, next: null });
  expect(passportTrails([]).every(trail => trail.earned === 0)).toBe(true);
  expect(passportTrails([]).some(trail => trail.mapHref.includes("alt=mocktail"))).toBe(true);
});
