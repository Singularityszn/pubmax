import { describe, expect, it } from "vitest";

import {
  defaultVenueKindVisibility,
  filterVenuesByKind,
  isPubVenue,
  isPubVenueKind,
  toggleVenueKind,
  type CuratedVenueKind,
} from "@/lib/venueKindFilters";
import { ukBaseKindFilter } from "@/lib/ukBaseKindFilter";
import { type UkBasePub } from "@/lib/ukBasePubs";
import type { Venue } from "@/lib/venues";

const venue = (id: string, kind?: Venue["kind"]) => ({ id, kind }) as Venue;

describe("venueKindFilters", () => {
  it("treats absent kind as a backward-compatible pub", () => {
    const visibility = toggleVenueKind(defaultVenueKindVisibility(), "pub");
    expect(
      filterVenuesByKind([venue("legacy"), venue("bar", "bar")], visibility),
    ).toEqual([venue("bar", "bar")]);
  });

  it("toggles each kind independently", () => {
    const barsOff = toggleVenueKind(defaultVenueKindVisibility(), "bar");
    expect(barsOff).toEqual({
      pub: true,
      bar: false,
      club: true,
      food: true,
      restaurant: true,
      cafe: false,
      hotel_lounge: false,
      library: false,
      coworking: false,
      other: false,
    });
    expect(
      filterVenuesByKind(
        [
          venue("pub"),
          venue("bar", "bar"),
          venue("food", "food"),
          venue("restaurant", "restaurant"),
        ],
        barsOff,
      ).map((item) => item.id),
    ).toEqual(["pub", "food", "restaurant"]);
  });

  it("identifies only legacy and explicit pub venues for pint-domain consumers", () => {
    expect(
      [
        venue("legacy"),
        venue("pub", "pub"),
        venue("bar", "bar"),
        venue("food", "food"),
      ]
        .filter(isPubVenue)
        .map((item) => item.id),
    ).toEqual(["legacy", "pub"]);
    const kinds: Array<Venue["kind"]> = [undefined, "pub", "bar", "food"];
    expect(kinds.filter(isPubVenueKind)).toEqual([undefined, "pub"]);
  });
});

describe("the kind switches on the OpenStreetMap layer", () => {
  const place = (id: string, kind: UkBasePub["kind"], curatedVenueId = ""): UkBasePub =>
    ({ id, name: id, address: "", lat: 51.5, lng: -0.1, kind, curatedVenueId });
  const held = [place("osm-pub", "pub"), place("osm-bar", "bar"), place("our-pub", "bar", "p"), place("our-bar", "pub", "b")];
  const ours = new Map([["p", venue("p")], ["b", venue("b", "bar")]]);
  const all = defaultVenueKindVisibility("london");
  const off = (kind: CuratedVenueKind) => ukBaseKindFilter(toggleVenueKind(all, kind), "all", ours);
  const drawn = (kind: CuratedVenueKind) =>
    held.filter((pub) => !off(kind)?.hides(pub)).map((pub) => pub.id);

  it("keeps closed pubs off the base layer and leaves unknown hours visible", () => {
    const states = new Map<string, boolean | "unknown">([["p", false], ["b", "unknown"]]);
    const filter = ukBaseKindFilter(all, "all", ours, "", states);
    expect(held.filter((pub) => !filter?.hides(pub)).map((pub) => pub.id)).toEqual(["osm-pub", "osm-bar", "our-bar"]);
    expect(filter?.hidesOverview).toBe(false);
  });

  it("hides every place of a kind, by our own record where we hold the place", () => {
    expect(ukBaseKindFilter(all, "all", ours)).toBeNull();
    expect(drawn("pub")).toEqual(["osm-bar", "our-bar"]);
    expect(drawn("bar")).toEqual(["osm-pub", "our-pub"]);
    expect(drawn("restaurant")).toHaveLength(held.length);
  });
});
