import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { VenueKindVisibility } from "@/lib/venueKindFilters";
import type { Venue, VenueKind } from "@/lib/venues";

import { check } from "./support";

// CLASS: eligibility. A list holds only the venues its reader may have: the
// kinds the reader switched on, bars the public can walk into, and pubs the
// reader has not ruled out.

const CHIP_KINDS = ["pub", "bar", "club", "food", "restaurant"] as const;
const OTHER_KINDS = ["cafe", "hotel_lounge", "library", "coworking", "other"] as const;
const ALL_KINDS = [...CHIP_KINDS, ...OTHER_KINDS];

const venuesOfKinds = (kinds: readonly (VenueKind | undefined)[]) =>
  kinds.map((kind, index) => ({ id: `venue-${index}`, name: `Venue ${index}`, kind }) as Venue);
const kindOf = (venue: Venue) => venue.kind ?? "pub";

const PUBLIC_NAMES = ["The Red Lion", "The Union Tavern", "Crown & Anchor", "The Social", "Students Arms", "The Members Rest"];
const NON_PUBLIC_MARKERS = ["Students' Union", "Student Union", "Social Club", "Working Men's Club", "Members Club", "Staff Bar", "SU"];
const namedVenue = fc.oneof(
  fc.constantFrom(...PUBLIC_NAMES).map((name) => ({ name, open: true })),
  fc.tuple(fc.constantFrom(...PUBLIC_NAMES), fc.constantFrom(...NON_PUBLIC_MARKERS), fc.boolean())
    .map(([name, marker, dash]) => ({ name: dash ? `${name} - LSE ${marker}` : `${name} ${marker}`, open: false })),
);
// Eight venues stay under the cap on the stops of one plan.
const namedVenues = fc.array(namedVenue, { minLength: 1, maxLength: 8 });

describe("history: eligibility", () => {
  it("a kind chip shows and hides its own kind and no other", async () => {
    const { filterVenuesByKind, toggleVenueKind } = await import("@/lib/venueKindFilters");
    const choices = fc.record({
      pub: fc.boolean(),
      bar: fc.boolean(),
      food: fc.boolean(),
      restaurant: fc.boolean(),
      club: fc.option(fc.boolean(), { nil: undefined }),
    });
    await check(fc.property(
      choices,
      fc.constantFrom(...CHIP_KINDS),
      fc.array(fc.constantFrom(undefined, ...CHIP_KINDS), { minLength: 1, maxLength: 10 }),
      (choice, chip, kinds) => {
        const { club, ...rest } = choice;
        const visibility: VenueKindVisibility = club === undefined ? rest : { ...rest, club };
        const venues = venuesOfKinds(kinds);
        const before = new Set(filterVenuesByKind(venues, visibility).map((venue) => venue.id));
        const after = new Set(filterVenuesByKind(venues, toggleVenueKind(visibility, chip)).map((venue) => venue.id));
        for (const venue of venues) {
          // A record saved before Clubs had a chip keeps its clubs with its bars.
          const follows = kindOf(venue) === "club" && chip === "bar" && club === undefined;
          const flips = kindOf(venue) === chip || follows;
          expect(after.has(venue.id), `${kindOf(venue)} after the ${chip} chip`).toBe(flips ? !before.has(venue.id) : before.has(venue.id));
        }
      },
    ));
  });

  it("every kind switched on shows every venue", async () => {
    const { filterVenuesByKind } = await import("@/lib/venueKindFilters");
    const everyKindOn = Object.fromEntries(ALL_KINDS.map((kind) => [kind, true])) as unknown as VenueKindVisibility;
    await check(fc.property(
      fc.array(fc.constantFrom(undefined, ...ALL_KINDS), { minLength: 1, maxLength: 12 }),
      (kinds) => {
        const venues = venuesOfKinds(kinds);
        expect(filterVenuesByKind(venues, everyKindOn).map((venue) => venue.id)).toEqual(venues.map((venue) => venue.id));
      },
    ));
  });

  it("a hosted night keeps every public bar in order and no bar the public cannot walk into", async () => {
    const { planStopsFromStory } = await import("@/lib/openCrawl");
    await check(fc.property(namedVenues, (venues) => {
      const story = venues.map((venue, index) => ({ venueId: `venue-${index}`, venueName: venue.name, open: venue.open }));
      const stops = planStopsFromStory(story.map(({ venueId, venueName }) => ({ venueId, venueName })));
      expect(stops.map((stop) => stop.venueId)).toEqual(story.filter((stop) => stop.open).map((stop) => stop.venueId));
    }));
  });

  it("the plan picker never offers a bar the public cannot walk into", async () => {
    const { planVenueOptions } = await import("@/lib/planVenueOptions");
    await check(fc.property(namedVenues, (venues) => {
      const options = planVenueOptions(venues.map((venue, index) => ({ id: `venue-${index}`, name: venue.name, lat: 51.5, lng: -0.1 })));
      const allowed = new Set(venues.filter((venue) => venue.open).map((venue) => venue.name));
      expect(options.filter((option) => !allowed.has(option.name))).toEqual([]);
      expect(options.length).toBe(venues.filter((venue) => venue.open).length);
    }));
  });

  it("Pal's wishlist never holds a pub the drinker has been to", async () => {
    const { buildPalTaste } = await import("@/lib/palTaste");
    const save = fc.record({
      venue: fc.integer({ min: 0, max: 7 }),
      listType: fc.constantFrom("Been here", "Want to go", "Favourites"),
    });
    await check(fc.property(fc.array(save, { minLength: 1, maxLength: 10 }), (saves) => {
      const taste = buildPalTaste({
        diary: [],
        drops: [],
        saved: saves.map(({ venue, listType }) => ({ venueId: `venue-${venue}`, venueName: `Pub ${venue}`, listType })),
        placeOf: () => null,
      });
      const been = new Set(saves.filter((row) => row.listType === "Been here").map((row) => `Pub ${row.venue}`));
      expect((taste?.wishlist ?? []).filter((name) => been.has(name))).toEqual([]);
    }));
  });
});
