import { applyPlacesEnrichment } from "@/lib/venuePlacesEnrichment";
import { expect, it } from "vitest";
import { placesEnrichmentRecord, placesOpeningHours, planPlacesEnrichment } from "@/lib/placesEnrichment";
import { slimVenueToPin } from "@/lib/slimPins";
import { defined } from "@/__tests__/helpers/defined";

const now = new Date("2026-10-04T12:00:00Z");
const base = () => slimVenueToPin({ id: "venue-osm-n1", name: "Test Arms", lat: 51.5, lng: -0.1, borough: "Camden", cheapestPrice: null });

it("keeps the Terminal 2 departure pub after security and the stale Places credit off its address", () => {
  const pub = { ...base(), id: "venue-5c11ce", name: "London's Pride", address: "Hillingdon, Greater London" };
  const stale = "Queens Terminal, T2, Landside, Heathrow Airport, London TW6 1EW, UK";
  const record = placesEnrichmentRecord("venue-osm-n4527208488", "ChIJVerified123", {
    formattedAddress: stale,
    websiteUri: "https://www.londonspride.com/",
  }, "2026-10-04T10:28:13.596Z");
  const shown = applyPlacesEnrichment(pub, record, now);
  expect(shown.address).toBe("Terminal 2, after security, Heathrow Airport, London TW6 1EW");
  expect(shown.placesContent?.formattedAddress).toBeUndefined();
  expect(shown.placesContent?.websiteUri).toEqual(record.websiteUri);
  expect(shown.website).toBe("https://www.londonspride.com/");
  expect(record.formattedAddress?.value).toBe(stale);
  expect(applyPlacesEnrichment({ ...pub, id: "venue-other" }, record, now).address).toBe(stale);
  expect(applyPlacesEnrichment({ ...pub, name: "The Queen’s Arms" }, record, now).address).toBe(stale);
  const newer = { ...record, formattedAddress: { ...defined(record.formattedAddress), value: "Updated address" } };
  expect(applyPlacesEnrichment(pub, newer, now).address).toBe("Updated address");
  expect(applyPlacesEnrichment(pub, newer, now).placesContent?.formattedAddress).toEqual(newer.formattedAddress);
});

it("publishes the copied address, website and regular hours with each field's own source and day", () => {
  const record = placesEnrichmentRecord("venue-osm-n1", "ChIJVerified123", {
    formattedAddress: "1 High Street, London",
    nationalPhoneNumber: "020 7946 0123",
    internationalPhoneNumber: "+44 20 7946 0123",
    websiteUri: "https://pub.example/",
    regularOpeningHours: { periods: [{ open: { day: 0, hour: 12, minute: 0 }, close: { day: 0, hour: 23, minute: 0 } }], weekdayDescriptions: ["Sunday: 12:00–23:00"] },
  }, "2026-10-04T09:00:00Z");
  const venue = applyPlacesEnrichment(base(), record, now);
  expect(venue.address).toBe("1 High Street, London");
  expect(venue.website).toBe("https://pub.example/");
  expect(JSON.stringify(venue)).not.toContain("7946");
  expect(venue.openingHours?.[0]).toEqual([{ opens: "12:00", closes: "23:00" }]);
  expect(venue.placesContent?.formattedAddress).toEqual({ value: "1 High Street, London", source: "google_places", observedAt: "2026-10-04T09:00:00Z" });
});

it("keeps each copied field under its own date past 30 days, lets only fresh hours set open state, and refuses an unsafe website", () => {
  const record = placesEnrichmentRecord("venue-osm-n1", "ChIJVerified123", {
    formattedAddress: "New address", websiteUri: "javascript:alert(1)",
    regularOpeningHours: { periods: [{ open: { day: 0, hour: 12, minute: 0 }, close: { day: 0, hour: 23, minute: 0 } }] },
  }, "2026-10-04T09:00:00Z");
  record.regularOpeningHours!.observedAt = "2026-08-01T09:00:00Z";
  const venue = applyPlacesEnrichment(base(), record, now);
  expect(venue.address).toBe("New address");
  expect(venue.website).toBe(base().website);
  expect(venue.openingHours).toBeUndefined();
  expect(placesOpeningHours(venue.placesContent, now)?.[0]).toEqual([{ opens: "12:00", closes: "23:00" }]);
  expect(venue.placesContent?.regularOpeningHours?.observedAt).toBe("2026-08-01T09:00:00Z");
  expect(applyPlacesEnrichment(base(), record, new Date("2026-12-01T00:00:00Z")).address).toBe("New address");
});

it("keeps missing and invalid hours unknown, including future-dated hours", () => {
  const invalid = placesEnrichmentRecord("venue-osm-n1", "ChIJVerified123", {
    regularOpeningHours: { periods: [{ open: { day: 0, hour: 12, minute: 0 } }] },
  }, "2026-10-04T09:00:00Z");
  expect(invalid.regularOpeningHours).toBeUndefined();
  const future = placesEnrichmentRecord("venue-osm-n1", "ChIJVerified123", {
    regularOpeningHours: { periods: [{ open: { day: 0, hour: 0, minute: 0 } }] },
  }, "2026-11-04T09:00:00Z");
  expect(applyPlacesEnrichment(base(), future, now).openingHours).toBeUndefined();
});

it("prioritises incomparable and mismatched verified pubs, refusing unverified report ids and budget overruns", () => {
  const verified = ["1", "2", "3"].map((n) => ({ venueId: `venue-osm-n${n}`, googlePlaceId: `ChIJVerified00${n}` }));
  const report = [
    { ...defined(verified[1]), verdict: "mismatch" },
    { ...defined(verified[2]), verdict: "unknown" },
    { venueId: "venue-osm-n4", googlePlaceId: "ChIJNotVerified", verdict: "unknown" },
  ];
  const plan = planPlacesEnrichment(verified, report, 0.03, 0);
  expect(plan.rows.map((row) => row.venueId)).toEqual(["venue-osm-n3"]);
  expect(plan.projectedUsd).toBe(0.02);
  expect(plan.omittedForBudget).toBe(2);
  expect(planPlacesEnrichment(verified, report, 0.03, 0.02).rows).toEqual([]);
});
