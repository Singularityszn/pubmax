// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import FairPintStops from "@/components/map/fairpint/FairPintStops";
import ListedPriceLine from "@/components/map/inspector/ListedPriceLine";
import LandingHuntCard from "@/components/landing/LandingHuntCard";

const SOURCE = "https://example.com/price-evidence";
const READ = "2026-10-09T12:00:00.000Z";

const surfaces = {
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
    expect(host.querySelector("time")).toBeNull();
    expect(host.textContent).toContain(name === "listed" ? "Lager" : "£5.20");
    if (name === "hunt") expect(host.querySelector('a[href="/map"]')).not.toBeNull();
  });
});
