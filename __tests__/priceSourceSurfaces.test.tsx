// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import PintLine from "@/components/wild/PintLine";
import type { WildCrawl } from "@/lib/wildPintLineCrawl";
import FairPintStops from "@/components/map/fairpint/FairPintStops";
import ListedPriceLine from "@/components/map/inspector/ListedPriceLine";
import CoffeePilotSheet from "@/components/map/CoffeePilotSheet";
import { TodayCoffee } from "@/components/today/TodayDaytimeSections";
import OpenTableCard from "@/components/social/OpenTableCard";
import MapOpeningEarly from "@/components/map/MapOpeningEarly";
import { useVenueShare } from "@/components/map/inspector/useVenueShare";
import type { Filters, Venue } from "@/lib/venues";
import { encodeDrinkLensSearch } from "@/lib/crawlUrl";
import { venueShareLens } from "@/lib/venueShareLens";
import { summonPriceSentence, type SummonPriceEvidence } from "@/lib/summonPrice";

const SOURCE = "https://example.com/price-evidence";
const READ = "2026-10-09T12:00:00.000Z";

const price: SummonPriceEvidence = {
  venueId: "v", rowId: "r", drink: "Lager", measure: "pint", amountGbp: 5.2,
  priceText: "£5.20", statement: null, sourceLabel: "Evidence publisher", sourceUrl: SOURCE,
};

const crawl: WildCrawl = {
  name: "Test route", plannedStops: 1, totalKm: 0, totalMinutes: 0,
  stops: [{ position: 1, name: "The Dog", point: [-0.12, 51.5], legMinutes: null,
    pint: { priceGbp: 5.2, drink: "Lager", band: "average", source: "Evidence publisher",
      readDay: "2026-10-09", readDayLabel: "9 October 2026" } }],
};

const surfaces = {
  pintLine: <PintLine crawl={crawl} />,
  coldMap: <MapOpeningEarly venues={[{ id: "v", name: "The Dog", figure: "£5.20", drink: "Lager", lng: -0.12, lat: 51.5, x: 0, y: 0, source: "Evidence publisher", date: "2026-10-09" }]} />,
  coffee: <CoffeePilotSheet cafe={{ id: "c", name: "The Cafe", address: "London", lat: 51.5, lng: -0.12, prices: [{ drink: "flat white", priceGbp: 5.2, sourceUrl: SOURCE, observedAt: "2026-10-09" }] }} />,
  todayCoffee: <TodayCoffee module={{ areaLabel: "Shoreditch", rows: [{ venueId: "c", name: "The Cafe", drinkLabel: "Flat white", priceGbp: 5.2, sourceUrl: SOURCE }] }} />,
  social: <OpenTableCard table={{ crewId: "c", hostHandle: "host", meetingPubName: "The Dog", startsAt: "2026-12-03T20:00:00Z", placesLine: null, price: { sentence: summonPriceSentence(price), sourceUrl: SOURCE } }} />,
  listed: <ListedPriceLine listed={{ priceGbp: 5.2, sourceUrl: SOURCE, observedAt: READ, publisher: "Evidence publisher", drinkLabel: "Lager", servingSize: "Pint" }} />,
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
    if (name === "coldMap") {
      expect(host.textContent).not.toContain("Read over");
      expect(host.querySelector(".mapEarlyButton")?.getAttribute("aria-label")?.includes("may have changed")).toBe(false);
      expect(host.querySelector(".mapEarlyDetail")?.textContent?.includes("may have changed")).toBe(false);
      expect(host.querySelector('button[popovertarget="early-venue-0"]')).not.toBeNull();
      expect(host.querySelector('a[href="/map?sel=v"]')).not.toBeNull();
    }
  });

  it("shares the authoritative price, or the drink lens figure the sheet shows, without its report date", async () => {
    const share = vi.fn<(payload: ShareData) => Promise<void>>(async () => undefined);
    const shareDescriptor = Object.getOwnPropertyDescriptor(navigator, "share");
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const flatWhite = {
      venueId: "v", category: "coffee", categoryLabel: "Coffee", priceGbp: 2.2,
      source: "listed-menu", drinkLabel: "Flat White", servingSize: null,
    } as const;
    function VenueShareAction() {
      const logged = { priceGbp: 4.7, atMs: Date.now() - 86_400_000 };
      const venue = { id: "v", name: "The Dog", kind: "pub", cheapestPrice: 6.5 } as Venue;
      const { shareVenue } = useVenueShare(venue, logged);
      const typedFilters = { drinkCategory: "coffee", drinkBrand: "", drinkSubtype: "", topShelfOnly: false } as Filters;
      const coffee = useVenueShare(venue, logged, "", venueShareLens({
        experienceLens: "all", drinkLensCategory: "coffee", lensPrice: flatWhite,
        drinkLensSearch: encodeDrinkLensSearch(typedFilters, 500),
      }));
      return <><button onClick={shareVenue}>Share</button><button onClick={coffee.shareVenue}>Share coffee</button></>;
    }
    const startPath = `${window.location.pathname}${window.location.search}`;
    try {
      await act(async () => root.render(<VenueShareAction />));
      await act(async () => host.querySelectorAll("button")[0]!.click());
      expect(share).toHaveBeenCalledWith({
        title: "The Dog",
        text: "The Dog. £4.70 a pint. On the PUBMAXX map.",
        url: new URL("/map?sel=v", window.location.origin).toString(),
      });
      // The address lags the typed choice and holds keys the link must not carry.
      window.history.replaceState(null, "", "/map?drink=soft-drink&sub=soft-drink-tea&drinkMax=9.00&sel=v&q=dog");
      await act(async () => host.querySelectorAll("button")[1]!.click());
      expect(share).toHaveBeenLastCalledWith({
        title: "The Dog",
        text: "The Dog. Flat White for £2.20. On the PUBMAXX map.",
        url: new URL("/map?sel=v&drink=coffee&drinkMax=5.00", window.location.origin).toString(),
      });
      // A named beer owns the pint map, so the share names that beer and never the pub's cheapest pint.
      const guinness = venueShareLens({ experienceLens: "all", drinkLensCategory: null, namedBeer: true, lensPrice: null,
        drinkLensSearch: encodeDrinkLensSearch({ drinkCategory: "beer", drinkBrand: "guinness", drinkSubtype: "", topShelfOnly: false } as Filters, null) });
      expect(new URLSearchParams(guinness?.query).get("brand")).toBe("guinness");
      expect(guinness?.price).toBeNull();
    } finally {
      window.history.replaceState(null, "", startPath);
      await act(async () => root.unmount());
      host.remove();
      if (shareDescriptor) Object.defineProperty(navigator, "share", shareDescriptor);
      else Reflect.deleteProperty(navigator, "share");
      vi.unstubAllGlobals();
    }
  });
});
