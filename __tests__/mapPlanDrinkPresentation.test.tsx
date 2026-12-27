// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    createElement("a", { ...props, href }, children),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: null, session: null, loading: false, identityResolved: true, getCurrentUserId: () => null }),
}));

import { buildMapSeed, routeDrinkSelection } from "@/lib/pubMap";
import { buildCrawlMapHref } from "@/lib/crawlUrl";
import { initialFilters } from "@/lib/venues";
import { mergeCommunityPriceSignals } from "@/components/map/communityPriceSignals";
import { pintsByBasePub } from "@/lib/loggedPints";
import { buildUkBasePubListModel } from "@/lib/mapVenueList";
import { nationalRouteVenue } from "@/components/map/route/nationalRouteVenue";
import type { UkBasePub } from "@/lib/ukBasePubs";
import RoutePanel from "@/components/map/RoutePanel";
import { planDrinkCategoryForAltStyle, type MapPlanDrinkSelection } from "@/lib/mapPlanDrinkPresentation";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { Venue } from "@/lib/venues";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import { readCrawlQuest } from "@/lib/crawlCompletion";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const duke = {
  id: "venue-149rmv7", name: "Duke of York", address: "London", latitude: 51.5, longitude: -0.12,
  cheapestPrice: 6.15, cheapestPint: "AMSTEL", primaryBorough: "Westminster", visibleBoroughs: ["Westminster"],
  curation: { nearWater: false, writerPick: false }, hasStory: false,
} as Venue;
const dove = { ...duke, id: "venue-dove", name: "The Dove", latitude: 51.51 };
const unpricedDuke = { ...duke, cheapestPrice: null, cheapestPint: "" } as Venue;
const unpricedDove = { ...dove, cheapestPrice: null, cheapestPint: "" } as Venue;
const unpricedCoffeePub = { ...unpricedDuke, id: "venue-unpriced-coffee" };
const wine: MapPlanDrinkSelection = { drinkCategory: "wine", drinkSubtype: "", drinkBrand: "" };
const coffee: MapPlanDrinkSelection = { drinkCategory: "coffee", drinkSubtype: "", drinkBrand: "" };
const wineQuote: MapLensPrice = {
  venueId: duke.id, category: "wine", categoryLabel: "Wine", priceGbp: 5.5,
  submittedAt: Date.parse("2026-09-25T18:00:00.000Z"), source: "community",
};
const listedCoffeePrice = (venueId: string, priceGbp: number): MapLensPrice => ({
  venueId, category: "coffee", categoryLabel: "Coffee", priceGbp,
  drinkLabel: "Flat White", servingSize: null,
  sourceUrl: "https://example.com/menu", observedAt: "2026-12-01T10:00:00.000Z",
  source: "listed-menu",
});

let container: HTMLDivElement;
let root: Root;
const props = {
  mode: "build" as const, crawlStyle: "balanced" as const, altStyle: "pint" as const,
  onAltStyleChange: vi.fn(), route: [duke], filteredVenues: [duke, dove], builtIds: [duke.id],
  activeVenueId: duke.id, venueSignals: new Map(), routeMapped: false, poisPath: null,
  curatedCrawls: [],
  onMapRoute: vi.fn(), onHideRoute: vi.fn(), onSelectVenue: vi.fn(), onToggleStop: vi.fn(),
};

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render(overrides: Partial<React.ComponentProps<typeof RoutePanel>> = {}) {
  await act(async () => root.render(createElement(RoutePanel, { ...props, ...overrides })));
}

function button(text: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.trim() === text);
  if (!match) throw new Error(`Missing ${text} button.`);
  return match;
}

describe("planner city catalogue", () => {
  it.each(["london", "manchester"] as const)("uses the arriving %s catalogue for completion and sharing", async (cityId) => {
    const crawl: CuratedCrawl = {
      id: "catalogue-crawl", name: "Catalogue crawl", blurb: "", crawlStyle: "balanced",
      venueIds: [duke.id, dove.id], placeStoryBandId: `${cityId}-band`,
    };
    const routeProps = { route: [duke, dove], cityId, crawlId: crawl.id };
    await render(routeProps);
    await render({ ...routeProps, curatedCrawls: [crawl] });
    await act(async () => button("Start this crawl").click());
    await act(async () => button("Mark complete").click());

    expect(readCrawlQuest().placeStoryBandIds).toEqual([`${cityId}-band`]);
    const link = container.querySelector<HTMLAnchorElement>('[data-testid="crawl-share-open"]')!;
    const href = new URL(link.href);
    expect(href.pathname).toBe(cityId === "london" ? "/map" : "/map/manchester");
    expect(href.searchParams.get("band")).toBe(`${cityId}-band`);
    expect(href.searchParams.get("crawl")).toBe(crawl.id);
    expect(href.searchParams.get("pubs")).toBe(`${duke.id},${dove.id}`);
  });
});

describe("Beer round total price coverage", () => {
  it("uses the same corroborated pint in the picker, route, total and subtotal", async () => {
    const hatton = { ...dove, id: "venue-1vle947", name: "The Sir Christopher Hatton", cheapestPrice: 6.3 };
    const venueSignals = mergeCommunityPriceSignals(new Map(), new Map([[hatton.id, {
      venueId: hatton.id, drinkCategory: "beer", priceGbp: 8, submittedAt: Date.now(), source: "community",
      mapCandidate: { priceGbp: 5, submittedAt: Date.now() - 1000, corroborations: 2 },
    }]]));
    await render({ route: [duke, hatton], filteredVenues: [duke, hatton], venueSignals });
    expect(container.querySelector(".routeList li:nth-child(2) button p")?.textContent).toBe("£5.00");
    expect(container.querySelector(".venuePickerList")?.textContent).toContain("£5.00");
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("£11.15round total");
    await render({ route: [unpricedDuke, hatton], venueSignals });
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("£5.00known subtotal · 1 of 2 stops priced");
  });

  it("shows no round total when no stop has a recorded price", async () => {
    await render({ route: [unpricedDuke, unpricedDove] });
    const total = container.querySelector(".routeMetrics > div");
    expect(total?.querySelector("span")?.textContent).toBe("Not recorded");
    expect(total?.querySelector("small")?.textContent).toBe("round total");
  });
});

describe("selected-drink hand-built Plan", () => {
  it("maps the builder's Coffee and Mocktail styles to their price lanes", () => {
    expect(planDrinkCategoryForAltStyle("coffee")).toBe("coffee");
    expect(planDrinkCategoryForAltStyle("mocktail")).toBe("alcohol-free");
    expect(planDrinkCategoryForAltStyle("pint")).toBe("beer");
    expect(planDrinkCategoryForAltStyle("food")).toBe("beer");
  });

  it("finds a national pub beyond the first 40 and keeps the selected stop removable", async () => {
    const pubs: UkBasePub[] = Array.from({ length: 41 }, (_, i) => ({
      id: `venue-ie-n${1300613610 + i}`, name: i === 40 ? "Dame Tavern" : `Dublin Pub ${i}`,
      address: "Dublin", kind: "pub", lat: 53.34, lng: -6.26, curatedVenueId: "", currency: "EUR",
    }));
    const nationalRows = buildUkBasePubListModel(pubs, null).rows;
    const first = nationalRouteVenue(pubs[0]!);
    await render({ nationalRows, searchQuery: "dame tav", route: [first], builtIds: [first.id], children: "No pubs match" });
    expect(container.textContent).not.toContain("No pubs match");
    expect(Array.from(container.querySelectorAll(".venuePickerList strong"), (el) => el.textContent))
      .toEqual(["Dublin Pub 0", "Dame Tavern"]);
    expect(container.querySelector(".pickerNote")).toBeNull();
  });

  it("keeps the map’s logged euro price on a restored stop and applies confirmed corrections", async () => {
    const pub: UkBasePub = { id: "venue-ie-w294962764", name: "The Temple Bar", address: "Dublin",
      kind: "pub", lat: 53.34, lng: -6.26, curatedVenueId: "", currency: "EUR", listedPint: [863, "2026-12-12"] };
    const route = [nationalRouteVenue(pub)];
    const builtIds = [pub.id];
    const nationalRows = buildUkBasePubListModel([{ ...pub, loggedPint: [745, "2026-12-26"] }], null).rows;
    const loggedPints = pintsByBasePub([{ venueId: pub.id, price: 7.45, observedAt: "2026-12-26", confirmed: true }], []);
    await render({ route, builtIds, nationalRows, loggedPints });
    expect(container.querySelector(".venuePickerList")?.textContent).toContain("€7.45");
    await render({ route, builtIds, nationalRows: [], loggedPints });
    expect(container.querySelector(".venuePickerList")?.textContent).toContain("€7.45");
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("€7.45");
    for (const communityCorroborated of [true, false]) {
      const venueSignals = new Map([[pub.id, { hasPintDrops: true, latestContributorPrice: 7.6, communityCorroborated }]]);
      await render({ route, builtIds, venueSignals });
      expect(container.querySelector(".routeMetrics")?.textContent).toContain(communityCorroborated ? "€7.60" : "€8.63");
    }
  });

  it("keeps euros on Irish stops and never adds them to a pound price", async () => {
    const common = { kind: "pub", lat: 53.34, lng: -6.26, address: "Dublin", curatedVenueId: "", currency: "EUR" } as const;
    const temple = nationalRouteVenue({ ...common, id: "venue-ie-w294962764", name: "The Temple Bar", listedPint: [863, "2026-12-12"] });
    const brazen = nationalRouteVenue({ ...common, id: "venue-ie-n10013398691", name: "The Brazen Head", listedPint: [880, "2026-12-12"] });
    const show = async (route: Venue[]) => render({ route, filteredVenues: route, builtIds: route.map((pub) => pub.id) });
    await show([temple, brazen]);
    expect(container.querySelector(".routeList")?.textContent).toContain("€8.63");
    expect(container.querySelector(".venuePickerList")?.textContent).toContain("€8.80");
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("€17.43");
    await show([temple, duke]);
    expect(container.querySelector(".routeList")?.textContent).toContain("£6.15");
    expect(container.querySelector(".routeList")?.textContent).toContain("€8.63");
    expect(container.querySelector(".routeMetrics")?.textContent).not.toMatch(/[£€]/);
  });

  it("counts only pints of the named beer at the selected stop", async () => {
    const retry = vi.fn();
    const drinkSelection = { drinkCategory: "beer", drinkSubtype: "", drinkBrand: "guinness" } as const;
    await render({ drinkSelection, drinkPriceStatus: "degraded", onRetryBeerPrices: retry });
    await act(async () => button("Retry Guinness prices").click());
    expect(retry).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".routeList")?.textContent).not.toContain("£6.15");

    const pint = { venueId: duke.id, category: "beer", categoryLabel: "Guinness", drinkLabel: "Guinness",
      servingSize: "pint", source: "listed-menu", priceGbp: 5.82, beerId: "guinness" } as const;
    await render({
      drinkSelection, onRetryBeerPrices: retry,
      route: [duke, dove], builtIds: [duke.id, dove.id],
      drinkPrices: new Map<string, MapLensPrice>([
        [duke.id, pint], [dove.id, { ...pint, venueId: dove.id, beerId: "amstel", drinkLabel: "Amstel", priceGbp: 4 }],
      ]),
      drinkPriceStatus: "ready",
    });
    expect(container.textContent).not.toContain("Retry Guinness prices");
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("£5.82known subtotal · 1 of 2 stops priced");
    expect(container.querySelector(".routeList")?.textContent).toContain("Guinness £5.82");
    expect(container.textContent).not.toMatch(/£4\.00|£6\.15/);
  });

  it("uses listed coffee prices for the total and says when a stop has no coffee price", async () => {
    await render({
      altStyle: "coffee",
      drinkSelection: coffee,
      route: [duke, dove, unpricedCoffeePub],
      filteredVenues: [duke, dove, unpricedCoffeePub],
      builtIds: [duke.id, dove.id, unpricedCoffeePub.id],
      drinkPrices: new Map([
        [duke.id, listedCoffeePrice(duke.id, 2.2)],
        [dove.id, listedCoffeePrice(dove.id, 3.5)],
      ]),
      drinkPriceStatus: "ready",
    });

    expect(container.querySelector(".routeMetrics")?.textContent).toContain("£5.70known subtotal · 2 of 3 stops priced");
    expect(container.querySelector(".routeList")?.textContent).toContain("Flat White £2.20.");
    expect(container.querySelector(".routeList")?.textContent).toContain("Flat White £3.50.");
    expect(container.querySelector(".routeList")?.textContent).toContain("no matching coffee price");
    expect(container.querySelector(".venuePickerList")?.textContent).toContain("Flat White £2.20.");
    expect(container.textContent).not.toMatch(/£6\.15|£12\.30/);
    expect(container.querySelector('[data-testid="alt-style-picker"]')).not.toBeNull();
  });

  it("does not substitute the price of any alcohol-free drink for a tea request", async () => {
    const builtIds = [duke.id, dove.id];
    const href = buildCrawlMapHref(builtIds, { drinkCategory: null, zeroProof: true });
    const seed = buildMapSeed(new URL(href!, "https://example.com").search);
    const drinkSelection = routeDrinkSelection("all", seed.filters, null, seed.unpricedPlan);
    expect(drinkSelection?.drinkCategory).toBe("alcohol-free");
    const beer = { ...listedCoffeePrice(duke.id, 7.35), category: "alcohol-free" as const, categoryLabel: "Alcohol-free", drinkLabel: "Lucky Saint" };
    await render({ builtIds, drinkSelection, drinkPrices: new Map([[duke.id, beer]]) });
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("Not recorded");
    expect(container.querySelector(".routeList")?.textContent).not.toContain("£7.35");
  });

  it("shows Wine with unknown total instead of the Duke's AMSTEL pint", async () => {
    await render({ drinkSelection: wine, drinkPriceStatus: "ready" });
    expect(container.querySelector("h2")?.textContent).toBe("Wine plan");
    expect(container.querySelector('[data-testid="alt-style-picker"]')).toBeNull();
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("Not recordedround total");
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("1wine stop");
    expect(container.querySelector(".routeList")?.textContent).toContain("no matching wine price");
    expect(container.querySelector(".routeList")?.textContent).not.toMatch(/AMSTEL|£6\.15/);
    expect(container.querySelector(".venuePickerList")?.textContent).not.toContain("£6.15");
  });

  it("dates a selected drink report without assuming a serving for the total", async () => {
    await render({ drinkSelection: wine, drinkPrices: new Map([[duke.id, wineQuote]]), drinkPriceStatus: "ready" });
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("Not recordedround total");
    expect(container.querySelector(".routeList")?.textContent).toContain("Wine £5.50. Reported 25 September 2026.");
    expect(container.querySelector(".venuePickerList")?.textContent).toContain("Wine £5.50. Reported 25 September 2026.");
    expect(container.textContent).not.toContain("Serving size not recorded");
  });

  it.each([
    { ...wine, drinkBrand: "rioja" },
    { ...wine, drinkSubtype: "wine-red" },
    { drinkCategory: "beer", drinkSubtype: "beer-cider", drinkBrand: "" },
    { drinkCategory: "beer", drinkSubtype: "", drinkBrand: "", topShelfOnly: true },
  ])("does not borrow category or pint money for a refined choice %j", async (selection) => {
    await render({ drinkSelection: selection, drinkPrices: new Map([[duke.id, wineQuote]]), drinkPriceStatus: "ready" });
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("Not recorded");
    expect(container.querySelector(".routeList")?.textContent).not.toMatch(/£5\.50|£6\.15|AMSTEL/);
    expect(container.querySelector(".venuePickerList")?.textContent).not.toMatch(/£5\.50|£6\.15/);
  });

  it.each([
    { ...wineQuote, category: "gin" as const },
    { ...wineQuote, venueId: dove.id },
    { ...wineQuote, source: "sourced-anchor" as const },
    { ...wineQuote, submittedAt: undefined },
  ])("rejects a report without matching category, venue, source and day", async (quote) => {
    await render({ drinkSelection: wine, drinkPrices: new Map([[duke.id, quote]]), drinkPriceStatus: "ready" });
    expect(container.querySelector(".routeList")?.textContent).not.toContain("£5.50");
  });

  it("keeps the stops while changing lanes and restores the original Beer presentation", async () => {
    await render({ drinkSelection: wine, route: [duke, dove] });
    await render({ drinkSelection: { drinkCategory: "gin", drinkSubtype: "", drinkBrand: "" }, route: [duke, dove] });
    expect(container.querySelector("h2")?.textContent).toBe("Gin plan");
    expect(container.querySelectorAll(".routeList li")).toHaveLength(2);
    await render({ drinkSelection: { drinkCategory: "", drinkSubtype: "", drinkBrand: "" }, route: [duke, dove] });
    expect(container.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toBe("Pint");
    expect(Array.from(container.querySelectorAll(".routeList button p"), (line) => line.textContent)).toEqual(["£6.15", "£6.15"]);
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("£12.30");
  });

  it("keeps Add, Remove and Reverse controls connected", async () => {
    const reverse = vi.fn();
    await render({ drinkSelection: wine, route: [duke, dove], onReverseRoute: reverse });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.venuePickerList button[aria-pressed="true"]')!.click();
      container.querySelector<HTMLButtonElement>('.venuePickerList button[aria-pressed="false"]')!.click();
      button("Reverse route").click();
    });
    expect(props.onToggleStop.mock.calls.map(([id]) => id)).toEqual([duke.id, dove.id]);
    expect(props.onSelectVenue).not.toHaveBeenCalled();
    expect(reverse).toHaveBeenCalledOnce();
    await act(async () => { container.querySelector<HTMLButtonElement>(".routeList > li > button")!.click(); });
    expect(props.onSelectVenue).toHaveBeenCalledExactlyOnceWith(duke.id);
    expect(props.onToggleStop).toHaveBeenCalledTimes(2);

    await render({ route: [duke], filteredVenues: [dove] });
    const remove = container.querySelector<HTMLButtonElement>('.venuePickerList button[aria-pressed="true"]');
    expect(remove?.textContent).toContain(duke.name);
    await act(async () => { remove!.click(); });
    expect(props.onToggleStop).toHaveBeenLastCalledWith(duke.id);
    expect(props.onSelectVenue).toHaveBeenCalledTimes(1);
  });
});

describe("header Copy link under a view that holds the drink down", () => {
  async function copied(overrides: Partial<React.ComponentProps<typeof RoutePanel>>, query = "") {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    window.history.replaceState(null, "", "/map?mode=build&pubs=venue-149rmv7,venue-dove" + query);
    await render({ route: [duke, dove], drinkPriceStatus: "ready", ...overrides });
    const copy = container.querySelector<HTMLButtonElement>("button.shareBtn");
    expect(copy).not.toBeNull();
    await act(async () => copy!.click());
    expect(writeText).toHaveBeenCalledTimes(1);
    return new URL((writeText.mock.calls[0] as unknown as [string])[0]);
  }

  it("copies every mixed-order stop before venue data loads and removes a stale choice immediately", async () => {
    const builtIds = [dove.id, duke.id];
    const drinkSelection = routeDrinkSelection("all", initialFilters, null, true);
    const link = await copied({ route: [], builtIds, drinkSelection }, "&drink=beer&q=lager");
    expect(buildMapSeed(link.search)).toMatchObject({ builtIds, unpricedPlan: true });
    expect(link.searchParams.has("drink")).toBe(false);
    expect(link.searchParams.has("q")).toBe(false);

    const changed = await copied({ builtIds, drinkSelection: wine }, "&routeDrink=other&q=lager+Soho+under+£7");
    expect(changed.searchParams.get("drink")).toBe("wine");
    expect(changed.searchParams.get("q")).toBe("Soho under £7");
    expect(changed.searchParams.has("routeDrink")).toBe(false);
  });
});
