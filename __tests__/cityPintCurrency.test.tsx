import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import AreaPintAnswer, { areaPintDescription, areaPintFaq } from "@/components/drinks/AreaPintAnswer";
import PricedLandingRows from "@/components/drinks/PricedLandingRows";
import { buildCityPintLanding } from "@/lib/cityPintLanding";

const landing = (prefix: string) => buildCityPintLanding({
  cityId: "town",
  cityName: "Town",
  pubs: Array.from({ length: 10 }, (_, i) => ({
    venueId: `${prefix}${i + 1}`, venueName: `Pub ${i}`, locality: "Town", latitude: 53.3, longitude: -6.2,
    pint: { priceGbp: 5 + i / 10, pintName: "Guinness", observedOn: "2026-12-01" }, pintRows: [],
  })),
})!;

const everyWord = (prefix: string) => {
  const page = landing(prefix);
  return [
    renderToStaticMarkup(<><AreaPintAnswer landing={page} /><PricedLandingRows rows={page.rows} /></>),
    areaPintDescription(page), JSON.stringify(areaPintFaq(page)),
  ].join("\n");
};

it("prices an Irish town in euros and a UK town in pounds, everywhere the page says a price", () => {
  expect(everyWord("venue-ie-n")).toContain("€5.00");
  expect(everyWord("venue-ie-n")).not.toContain("£");
  expect(everyWord("venue-uk-n")).toContain("£5.00");
  expect(everyWord("venue-uk-n")).not.toContain("€");
});
