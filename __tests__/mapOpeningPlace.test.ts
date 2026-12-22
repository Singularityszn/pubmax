import { expect, it } from "vitest";

import { openingPlaceFor } from "@/lib/mapOpeningPlace";

const newcastle = { lat: 54.9738, lng: -1.6132 };
const cardiff = { lat: 51.4816, lng: -3.1791 };
const leeds = { lat: 53.7997, lng: -1.5492 };
const soho = { lat: 51.5136, lng: -0.1365 };
const opens = (location: typeof soho, over: Partial<Parameters<typeof openingPlaceFor>[0]> = {}) =>
  openingPlaceFor({ cityId: "london", location, savedCity: null, placeChosen: false, ...over });

it("opens the default map where the reader stands", () => {
  expect([soho, newcastle, cardiff, leeds].map((at) => opens(at))).toEqual(["here", "here", "here", "leeds"]);
  expect(opens({ lat: 48.8566, lng: 2.3522 })).toBeNull();
});

it("lets a saved city, a chosen place and a city map win over the location", () => {
  expect(opens(leeds, { savedCity: "london" })).toBeNull();
  expect(opens(newcastle, { savedCity: "london" })).toBeNull();
  expect(opens(leeds, { savedCity: "leeds" })).toBe("leeds");
  expect(opens(newcastle, { placeChosen: true })).toBeNull();
  expect(opens(leeds, { cityId: "manchester" })).toBeNull();
});
