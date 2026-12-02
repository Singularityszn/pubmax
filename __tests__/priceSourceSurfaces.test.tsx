// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import FairPintStops from "@/components/map/fairpint/FairPintStops";
import ListedPriceLine from "@/components/map/inspector/ListedPriceLine";
import LandingHuntCard from "@/components/landing/LandingHuntCard";
import CoffeePilotSheet from "@/components/map/CoffeePilotSheet";
import { TodayCoffee } from "@/components/today/TodayDaytimeSections";
import OpenTableCard from "@/components/social/OpenTableCard";
import { summonShareText, summonText } from "@/lib/summonMates";
import { summonPriceSentence, type SummonPriceEvidence } from "@/lib/summonPrice";

const SOURCE = "https://example.com/price-evidence";
const READ = "2026-10-09T12:00:00.000Z";

const price: SummonPriceEvidence = {
  venueId: "v", rowId: "r", drink: "Lager", measure: "pint", amountGbp: 5.2,
  priceText: "£5.20", statement: null, sourceLabel: "Evidence publisher", sourceUrl: SOURCE,
  observedAt: READ, readDay: "2026-10-09",
};

const surfaces = {
  coffee: <CoffeePilotSheet cafe={{ id: "c", name: "The Cafe", address: "London", lat: 51.5, lng: -0.12, prices: [{ drink: "flat white", priceGbp: 5.2, sourceUrl: SOURCE, observedAt: "2026-10-09" }] }} />,
  todayCoffee: <TodayCoffee module={{ areaLabel: "Shoreditch", rows: [{ venueId: "c", name: "The Cafe", drinkLabel: "Flat white", priceGbp: 5.2, sourceUrl: SOURCE, sourceLine: "Evidence publisher, 9 October 2026" }] }} />,
  social: <OpenTableCard table={{ crewId: "c", hostHandle: "host", meetingPubName: "The Dog", startsAt: "2026-12-03T20:00:00Z", placesLine: null, price: { sentence: summonPriceSentence(price), sourceUrl: SOURCE } }} />,
  listed: <ListedPriceLine listed={{ priceGbp: 5.2, sourceUrl: SOURCE, observedAt: READ, publisher: "Evidence publisher", drinkLabel: "Lager", servingSize: "Pint" }} />,
  hunt: <LandingHuntCard pint={{ venueId: "v", pubName: "The Dog", cityId: "london", placeName: "London", priceGbp: 5.2, publisher: { label: "Evidence publisher", url: SOURCE }, observedOn: "2026-10-09", standing: "listed", lane: "uk-bundle", mapHref: "/map" }} />,
  route: <FairPintStops stops={[{ venueId: "v", venueName: "The Dog", priceCategory: "beer", listed: { pence: 520, source: { label: "Evidence publisher", url: SOURCE, observedAt: READ } } }] as unknown as Parameters<typeof FairPintStops>[0]["stops"]} />,
};

describe("price views omit evidence while preserving their answer", () => {
  it.each(Object.entries(surfaces))("%s", (name, view) => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(view);
    expect(host.textContent).not.toContain("Evidence publisher");
    expect(host.querySelector(`a[href="${SOURCE}"]`)).toBeNull();
    if (name !== "social") expect(host.querySelector("time")).toBeNull();
    expect(host.innerHTML).not.toMatch(/2026-10-09|9 October 2026/);
    expect(host.textContent).toContain(name === "listed" ? "Lager" : "£5.20");
    if (name === "hunt") expect(host.querySelector('a[href="/map"]')).not.toBeNull();
  });

  it("keeps the price and map link in shares without evidence text", () => {
    const map = "https://pubmaxxing.com/map?sel=v";
    for (const text of [summonText("The Dog", "20:00", price), summonShareText("The Dog", "20:00", price, map)]) {
      expect(text).toContain("Lager (pint): £5.20.");
      expect(text).not.toMatch(/Evidence publisher|price-evidence|2026|October|Source:/);
    }
    expect(summonShareText("The Dog", "20:00", price, map)).toContain(map);
  });

  it("keeps the cafe location credit", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(surfaces.coffee);
    expect(host.querySelector('a[href="https://www.openstreetmap.org/copyright"]')).not.toBeNull();
  });
});
