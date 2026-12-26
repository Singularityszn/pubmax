import { expect, it } from "vitest";

import type { MapOpeningLocation } from "@/lib/mapOpeningLocation";
import { openingPlaceFor } from "@/lib/mapOpeningPlace";

const newcastle = { lat: 54.9738, lng: -1.6132 };
const cardiff = { lat: 51.4816, lng: -3.1791 };
const leeds = { lat: 53.7997, lng: -1.5492 };
const soho = { lat: 51.5136, lng: -0.1365 };
const opens = (location: MapOpeningLocation, over: Partial<Parameters<typeof openingPlaceFor>[0]> = {}) =>
  openingPlaceFor({ cityId: "london", location: { accuracy: 40, granted: true, ...location }, savedCity: null, placeChosen: false, ...over });

it("opens the default map where the reader stands", () => {
  expect([soho, newcastle, cardiff, leeds].map((at) => opens(at))).toEqual(["here", "here", "here", "leeds"]);
  expect(opens({ lat: 53.3498, lng: -6.2603 })).toBe("here");
  expect(opens({ lat: 53.27, lng: -9.05 })).toBe("here");
  expect(opens({ lat: 54.597, lng: -5.93 })).toBe("here");
  expect(opens({ lat: 50.95, lng: 1.85 })).toBeNull();
  expect(opens({ lat: 48.8566, lng: 2.3522 })).toBeNull();
});

it("lets a saved city, a chosen place and a city map win over the location", () => {
  expect(opens(leeds, { savedCity: "london" })).toBeNull();
  expect(opens(newcastle, { savedCity: "london" })).toBeNull();
  expect(opens(leeds, { savedCity: "leeds" })).toBe("leeds");
  expect(opens(newcastle, { placeChosen: true })).toBeNull();
  expect(opens(leeds, { cityId: "manchester" })).toBeNull();
});

it("leaves the city only for a granted position that names one town", () => {
  expect(opens({ ...leeds, accuracy: 50_000 })).toBeNull();
  expect(opens({ ...newcastle, accuracy: 5_001 })).toBeNull();
  expect(opens({ ...leeds, accuracy: undefined })).toBeNull();
  expect(opens({ ...leeds, granted: undefined })).toBeNull();
  expect(opens({ ...newcastle, granted: undefined })).toBeNull();
  expect(opens({ ...soho, accuracy: 50_000, granted: undefined })).toBe("here");
});
