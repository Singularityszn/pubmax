import { describe, expect, it } from "vitest";
import { nearbyStationPlaces, nearbyStationPubs, stationFromSlug, stationPintVenues } from "@/lib/stationPages";
import type { IndexedVenue } from "@/lib/venueIndex";
import type { Venue } from "@/lib/venues";

const station = { name: "Example", lat: 51.5, lng: -0.1, zone: 1 };
function pub(id: string, price: number | null, lat: number, source = "Menu"): Venue {
  return { id, name: id, latitude: lat, longitude: -0.1, kind: "pub", cheapestPrice: price,
    priceSource: source, priceObservedAt: "2026-01-01", cheapestPint: "Lager", measure: "pint" } as Venue;
}

describe("station pages", () => {
  it("resolves a station and rejects an unknown slug", () => {
    expect(stationFromSlug("liverpool-street")?.name).toBe("Liverpool Street");
    expect(stationFromSlug("not-a-real-station")).toBeNull();
  });

  it.each([
    ["oxford-circus", "Oxford Circus"],
    ["barking-riverside", "Barking Riverside"],
    ["battersea-park", "Battersea Park"],
    ["bethnal-green-rail", "Bethnal Green Rail"],
    ["abbey-wood", "Abbey Wood"],
    ["woolwich-arsenal", "Woolwich Arsenal"],
    ["hammersmith-met", "Hammersmith (Met.)"],
    ["hammersmith-district", "Hammersmith (District)"],
  ])("keeps the supported network station %s", (slug, name) => {
    expect(stationFromSlug(slug)?.name).toBe(name);
  });

  it.each(["addington-village", "birkbeck", "beckenham-junction", "albany-park", "city-thameslink", "kings-cross"])("rejects the tram or National Rail-only station %s", (slug) => {
    expect(stationFromSlug(slug)).toBeNull();
  });

  it("sorts recorded nearby pints and omits unknown prices", () => {
    const rows = nearbyStationPubs(station, [pub("unknown", null, 51.501), pub("expensive", 6, 51.501), pub("cheap", 4, 51.502), pub("far", 3, 51.6), pub("undated", 2, 51.501, "")]);
    expect(rows.map((row) => row.venue.id)).toEqual(["cheap", "expensive"]);
    expect(rows[0]?.distanceMetres).toBeGreaterThan(0);
    expect(rows[0]?.street).toBe(false);
  });

  it("ranks unrecorded servings as pints and excludes non-pints", () => {
    const unknownServing = { ...pub("Crosse Keys", 2.99, 51.501), measure: undefined };
    const pint = pub("Recorded pint", 5, 51.501);
    const half = { ...pub("Half", 2, 51.501), measure: "half" as const };
    const third = { ...pub("Third", 1, 51.501), cheapestPint: "Third of lager" };
    expect(nearbyStationPubs(station, [unknownServing, pint, half, third]).map((row) => row.venue.id)).toEqual(["Crosse Keys", "Recorded pint"]);
  });

  it("keeps nearby map choices public, selectable, inside the radius and separate from ranked pints", () => {
    const place = (id: string, lat: number) => ({ id, name: id, lat, lng: -0.1, borough: "London", kind: "bar" as const });
    const places = [
      place("far", 51.6), place("Members Only Bar", 51.501), place("missing", 51.501),
      place("ranked", 51.501), place("second", 51.503), place("first", 51.502),
      { ...place("duplicate", 51.504), name: "first" },
      { ...place("food", 51.501), kind: "restaurant" as const },
      { ...place("local", 51.5005), kind: "pub" as const },
    ];
    const ids = new Set(places.map(({ id }) => id).filter((id) => id !== "missing"));
    const ranked = nearbyStationPubs(station, ["ranked", "a", "b", "c"].map((id) => pub(id, 5, 51.501)));
    expect(nearbyStationPlaces(station, places, ids, ranked).map((p) => p.venue.id)).toEqual(["first", "second"]);
    expect(nearbyStationPlaces(station, places, ids, ranked.slice(0, 3)).map((p) => p.venue.id)).toEqual(["local", "ranked", "first", "second"]);
    expect(nearbyStationPlaces(station, places, null, [])).toEqual([]);
    expect(nearbyStationPlaces(station, places, ids, [])[0]?.venue.id).toBe("local");
  });

  it("suggests a pub once when another record of it is already on the page", () => {
    const place = (id: string, name: string, lat: number) => ({ id, name, lat, lng: -0.1, borough: "London", kind: "pub" as const });
    const places = [place("priced", "The Tap Room", 51.501), place("further", "The Fatling", 51.507), place("branch", "The Railway", 51.502)];
    const further = [{ ...pub("fatling", 5, 51.5105), name: "Fatling" }, { ...pub("railway", 5, 51.5105), name: "The Railway" }];
    expect(nearbyStationPlaces(station, places, new Set(places.map(({ id }) => id)), [{ venue: { id: "a", name: "TapRoom" } }],
      further.map((venue) => ({ venue }))).map(({ venue }) => venue.id)).toEqual(["branch"]);
  });

  it("fills only missing station pints from the same map ID and keeps the drink with its evidence", () => {
    const empty = { ...pub("local", null, 51.501), prices: [] };
    const slim = { id: "local", name: "local", lat: 51.501, lng: -0.1, borough: "London",
      cheapestPrice: 4.95, cheapestPint: "Fosters", measure: "pint", priceSource: "Pub menu", priceObservedAt: "2026-01-05" };
    const entry: IndexedVenue = { venue: slim, slimVenue: slim };
    const index = new Map([[slim.id, entry]]);
    const existing = { ...pub("local", 5.75, 51.501), prices: [] };
    expect(stationPintVenues([existing], index)[0]).toBe(existing);
    const [filled] = stationPintVenues([empty], index);
    expect(filled).toMatchObject({ cheapestPrice: 4.95, cheapestPint: "Fosters", measure: "pint",
      priceSource: "Pub menu", priceObservedAt: "2026-01-05" });
    expect(empty.cheapestPrice).toBeNull();
    expect(stationPintVenues([empty], null)[0]).toBe(empty);
    for (const change of [{ id: "other" }, { measure: "half" }, { priceSource: "" },
      { cheapestPint: "Bottle of lager" }, { priceObservedAt: "not a date" }, { anchorLabel: "Estimate" }]) {
      const pin = { ...slim, ...change };
      expect(stationPintVenues([empty], new Map([[pin.id, { ...entry, slimVenue: pin }]]))[0]).toBe(empty);
    }
  });

  it("does not list restaurants as pubs", () => {
    const restaurant = { ...pub("restaurant", 3, 51.501), kind: "restaurant" } as Venue;
    expect(nearbyStationPubs(station, [restaurant])).toEqual([]);
  });

  it.each(["pub", undefined, "bar"] as const)("excludes restricted venues with kind %s before ranking", (kind) => {
    const restricted = ["The Three Tuns - LSE Student Union", "Finchley United Services Club Ltd", "Members Only Bar"]
      .map((name, index) => ({ ...pub(`restricted-${index}`, 2.95, 51.501), name, kind, legacyOsmBar: true as const }));
    const publicPub = { ...pub("public", 5, 51.501), name: "The Union", kind, legacyOsmBar: true as const };
    expect(nearbyStationPubs(station, [...restricted, publicPub]).map((row) => row.venue.id)).toEqual(["public"]);
  });
});
