import { describe, expect, it } from "vitest";

import { presentableVenueDescription } from "@/lib/venueDescription";

const BROCHURE =
  "Located at 49 Chiswell St in London, The Jugged Hare is a pub that offers food. With a website for more information and bookings, this pub is a great choice for those looking to enjoy a meal in a cozy setting.";

describe("presentableVenueDescription", () => {
  it.each([
    ["long scraped copy with no source", BROCHURE],
    ["an import note", "nicholsons pub from scrape + OSM geocode."],
    ["a seed note", "London chain gazetteer seed. Young's beer-garden pub."],
  ])("hides %s", (_, description) => {
    expect(presentableVenueDescription({ description })).toBeNull();
  });

  it("keeps a one-line fact, and long copy that cites its source", () => {
    const fact = "pub on Farringdon Street, City of London";
    expect(presentableVenueDescription({ description: fact })).toBe(fact);
    expect(presentableVenueDescription({ description: BROCHURE, storySourceUrl: "https://example.com/story" })).toBe(BROCHURE);
  });
});
