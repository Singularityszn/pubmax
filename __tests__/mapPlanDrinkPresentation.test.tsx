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

import { buildMapSeed, generatedMapDrinkLane, routeDrinkSelection } from "@/lib/pubMap";
import { buildCrawlMapHref, encodeCrawl } from "@/lib/crawlUrl";
import { crawlShareMapHref } from "@/lib/curatedCrawls";
import { initialFilters } from "@/lib/venues";
import { mergeCommunityPriceSignals } from "@/components/map/communityPriceSignals";
import RoutePanel from "@/components/map/RoutePanel";
import { planDrinkCategoryForAltStyle, type MapPlanDrinkSelection } from "@/lib/mapPlanDrinkPresentation";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { Venue } from "@/lib/venues";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import { acknowledgeCrawlCompletion, markCrawlComplete, readCrawlQuest, startCrawl } from "@/lib/crawlCompletion";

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

it("shows the mapped walk's distance and time when the planner reopens", async () => {
  const routeProps = {
    route: [duke, dove],
    routeMapped: true,
    walkingLegs: [{ fromIndex: 0, toIndex: 1, distanceKm: 1.2, source: "ors" as const }],
  };
  await render(routeProps);
  expect(container.querySelector(".routePaceTotal")?.textContent).toBe("15 min walk total · 1.2 km, walking route");
  expect(container.querySelector(".routeLeg")?.textContent).toContain("15 min walk · 1.2 km, walking route");
  expect(container.querySelector(".routeMapPrompt")?.textContent).toContain("1.2 km");
  expect(container.querySelector(".routeMetrics")?.textContent).toContain("1.2 km");
});

describe("planner city catalogue", () => {
  it.each(["london", "manchester"] as const)("keeps completion actions open when the %s catalogue arrives late", async (cityId) => {
    const crawl: CuratedCrawl = {
      id: "catalogue-crawl", name: "Catalogue crawl", blurb: "", crawlStyle: "balanced",
      venueIds: [duke.id, dove.id], placeStoryBandId: `${cityId}-band`,
    };
    const routeProps = { route: [duke, dove], cityId, crawlId: crawl.id };
    await render(routeProps);
    await act(async () => button("Start this crawl").click());
    await act(async () => button("Mark complete").click());
    expect(container.querySelector('[data-testid="crawl-celebration"]')).not.toBeNull();
    expect(readCrawlQuest().placeStoryBandIds).toEqual([]);

    await render({ ...routeProps, curatedCrawls: [crawl] });

    expect(container.querySelector('[data-testid="crawl-celebration"]')).not.toBeNull();
    expect(readCrawlQuest().placeStoryBandIds).toEqual([`${cityId}-band`]);
    const links = Array.from(container.querySelectorAll<HTMLAnchorElement>(".crawlCelebrationActions a"));
    expect(links).toHaveLength(3);
    expect(new URL(links[0]!.href).searchParams.get("sel")).toBe(dove.id);
    expect(new URL(links[2]!.href).pathname).toBe("/u/you");
    const shareHref = new URL(links[1]!.href);
    expect(shareHref.pathname).toBe(cityId === "london" ? "/map" : "/map/manchester");
    expect(shareHref.searchParams.get("band")).toBe(`${cityId}-band`);
    expect(shareHref.searchParams.get("crawl")).toBe(crawl.id);
    expect(shareHref.searchParams.get("pubs")).toBe(`${duke.id},${dove.id}`);

    await act(async () => button("Not now").click());
    expect(container.querySelector('[data-testid="crawl-celebration"]')).toBeNull();
  });

  it("credits a late band without reopening a dismissed celebration", async () => {
    const crawl: CuratedCrawl = {
      id: "catalogue-crawl", name: "Catalogue crawl", blurb: "", crawlStyle: "balanced",
      venueIds: [duke.id, dove.id], placeStoryBandId: "late-band",
    };
    const routeProps = { route: [duke, dove], crawlId: crawl.id };
    await render(routeProps);
    await act(async () => button("Start this crawl").click());
    await act(async () => button("Mark complete").click());
    await act(async () => button("Not now").click());
    await render({ ...routeProps, curatedCrawls: [crawl] });

    expect(container.querySelector('[data-testid="crawl-celebration"]')).toBeNull();
    expect(readCrawlQuest().placeStoryBandIds).toEqual(["late-band"]);
  });

  it("does not carry a celebration across crawls or repeat it after remount", async () => {
    startCrawl("previous-crawl", [duke.id, dove.id]);
    markCrawlComplete("previous-crawl");
    acknowledgeCrawlCompletion("previous-crawl");
    const routeProps = { route: [duke, dove], crawlId: "current-crawl" };
    await render(routeProps);
    await act(async () => button("Start this crawl").click());
    await act(async () => button("Mark complete").click());
    expect(container.querySelector('[data-testid="crawl-celebration"]')).not.toBeNull();

    await render({ ...routeProps, crawlId: "previous-crawl" });
    expect(container.querySelector('[data-testid="crawl-celebration"]')).toBeNull();
    await render(routeProps);
    expect(container.querySelector('[data-testid="crawl-celebration"]')).toBeNull();

    await act(async () => root.render(null));
    await render(routeProps);
    expect(container.querySelector('[data-testid="crawl-celebration"]')).toBeNull();
  });

  it.each([
    ["grows", 5],
    ["shrinks", 3],
    ["becomes too short", 1],
  ] as const)("clears the celebration when the route %s", async (_change, stopCount) => {
    const stops = [duke, dove, ...["third-stop", "fourth-stop", "fifth-stop"].map((id) => ({ ...duke, id }))];
    const routeProps = { route: stops.slice(0, 4), crawlName: "Suggested crawl" };
    await render(routeProps);
    await act(async () => button("Start this crawl").click());
    await act(async () => button("Mark complete").click());
    expect(container.querySelector('[data-testid="crawl-celebration"]')).not.toBeNull();

    await render({ ...routeProps, route: stops.slice(0, stopCount) });
    expect(container.querySelector('[data-testid="crawl-celebration"]')).toBeNull();
    await render(routeProps);
    expect(container.querySelector('[data-testid="crawl-celebration"]')).toBeNull();
  });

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

  it("does not borrow a London band while the city catalogue is empty", async () => {
    await render({ route: [duke, dove], crawlId: "fleet-street-writers" });
    await act(async () => button("Start this crawl").click());
    await act(async () => button("Mark complete").click());

    expect(readCrawlQuest().placeStoryBandIds).toEqual([]);
    const link = container.querySelector<HTMLAnchorElement>('[data-testid="crawl-share-open"]')!;
    expect(new URL(link.href).searchParams.has("band")).toBe(false);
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

  it("labels a partial amount as a known subtotal and names its coverage", async () => {
    await render({ route: [duke, unpricedDove] });
    const total = container.querySelector(".routeMetrics > div");
    expect(total?.querySelector("span")?.textContent).toBe("£6.15");
    expect(total?.querySelector("small")?.textContent).toBe(
      "known subtotal · 1 of 2 stops priced",
    );
  });

  it("shows no round total when no stop has a recorded price", async () => {
    await render({ route: [unpricedDuke, unpricedDove] });
    const total = container.querySelector(".routeMetrics > div");
    expect(total?.querySelector("span")?.textContent).toBe("Not recorded");
    expect(total?.querySelector("small")?.textContent).toBe("round total");
  });

  it("shows the round total when every stop has a price", async () => {
    await render({ route: [duke, dove] });
    const total = container.querySelector(".routeMetrics > div");
    expect(total?.querySelector("span")?.textContent).toBe("£12.30");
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

  it("keeps the style picker available after selecting Food in a drink plan", async () => {
    await render({ altStyle: "food", drinkSelection: coffee });
    expect(container.querySelector('[data-testid="alt-style-picker"]')).not.toBeNull();
    expect(button("Food").getAttribute("aria-checked")).toBe("true");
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

  it("keeps mixed orders unpriced in the address, shared link and Plan link without a drink filter", async () => {
    const builtIds = [duke.id, dove.id];
    const context = { drinkCategory: "other" as const, zeroProof: false };
    const unpricedPlan = generatedMapDrinkLane(context) === "other";
    const drinkSelection = routeDrinkSelection("all", initialFilters, null, unpricedPlan);
    const page = encodeCrawl({ mode: "build", filters: initialFilters, builtIds, unpricedPlan, selectedVenueId: "" });
    const share = crawlShareMapHref({ venueIds: builtIds, drinkSelection });
    const fromPlan = buildCrawlMapHref(builtIds, context);
    for (const link of ["?" + page, share, fromPlan!]) {
      const seed = buildMapSeed(new URL(link, "https://example.com").search);
      expect(seed.filters.drinkCategory).toBe("");
      expect(seed.builtIds).toEqual(builtIds);
      const restored = routeDrinkSelection("all", seed.filters, null, seed.unpricedPlan);
      await render({ route: [duke, dove], builtIds, drinkSelection: restored });
      expect(container.querySelector(".routeMetrics")?.textContent).toContain("Not recorded");
      expect(container.querySelector(".routeList")?.textContent).not.toContain("£6.15");
    }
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

  it("names a Top shelf Beer plan without its pint money, totals or story entry", async () => {
    await render({
      drinkSelection: { drinkCategory: "beer", drinkSubtype: "", drinkBrand: "", topShelfOnly: true },
      route: [duke, dove], drinkPriceStatus: "ready",
    });
    expect(container.querySelector("h2")?.textContent).toBe("Top shelf beer plan");
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("Not recordedround total");
    expect(container.querySelector(".routeMetrics")?.textContent).toContain("2top shelf beer stops");
    expect(container.querySelector(".routeList")?.textContent).toContain("Top shelf beer price unknown here. Ask at the bar.");
    expect(container.textContent).not.toMatch(/AMSTEL|£6\.15|£12\.30/);
    expect(Array.from(container.querySelectorAll("button")).some((item) => item.textContent?.includes("Save as story"))).toBe(false);
  });

  it.each([
    [{ drinkCategory: "beer", drinkSubtype: "beer-stout", drinkBrand: "", topShelfOnly: true }, "Top shelf stout plan", "top shelf stout stops"],
    [{ drinkCategory: "beer", drinkSubtype: "beer-ipa", drinkBrand: "", topShelfOnly: true }, "Top shelf IPA plan", "top shelf IPA stops"],
    [{ drinkCategory: "beer", drinkSubtype: "", drinkBrand: "guinness", topShelfOnly: true }, "Top shelf Guinness plan", "top shelf Guinness stops"],
    [{ drinkCategory: "beer", drinkSubtype: "", drinkBrand: "guinness" }, "Guinness plan", "Guinness stops"],
    [{ drinkCategory: "wine", drinkSubtype: "wine-red", drinkBrand: "" }, "Red wine plan", "red wine stops"],
    [{ drinkCategory: "gin", drinkSubtype: "gin-london-dry", drinkBrand: "" }, "London dry gin plan", "London dry gin stops"],
    [{ drinkCategory: "gin", drinkSubtype: "gin-old-tom", drinkBrand: "", topShelfOnly: true }, "Top shelf Old Tom gin plan", "top shelf Old Tom gin stops"],
    [{ drinkCategory: "whisky", drinkSubtype: "whisky-irish", drinkBrand: "" }, "Irish whiskey plan", "Irish whiskey stops"],
    [{ drinkCategory: "whisky", drinkSubtype: "whisky-japanese", drinkBrand: "", topShelfOnly: true }, "Top shelf Japanese whisky plan", "top shelf Japanese whisky stops"],
    [{ drinkCategory: "whisky", drinkSubtype: "whisky-scotch", drinkBrand: "" }, "Scotch whisky plan", "Scotch whisky stops"],
    [{ drinkCategory: "whisky", drinkSubtype: "whisky-rye", drinkBrand: "" }, "Rye whiskey plan", "rye whiskey stops"],
    [{ drinkCategory: "soft-drink", drinkSubtype: "soft-drink-diet-coke", drinkBrand: "" }, "Diet Coke plan", "Diet Coke stops"],
    [{ drinkCategory: "soft-drink", drinkSubtype: "soft-drink-pepsi-max", drinkBrand: "", topShelfOnly: true }, "Top shelf Pepsi Max plan", "top shelf Pepsi Max stops"],
  ] as const)("keeps sentence case and brand names in %j", async (selection, title, stops) => {
    await render({ drinkSelection: selection, route: [duke, dove] });
    expect(container.querySelector("h2")?.textContent).toBe(title);
    expect(container.querySelector(".routeMetrics")?.textContent).toContain(`2${stops}`);
  });

  it.each(["ready", "partial", "degraded", "idle"] as const)(
    "does not claim a refined Guinness price is absent when the %s category index was never its evidence",
    async (status) => {
      await render({ drinkSelection: { drinkCategory: "beer", drinkSubtype: "", drinkBrand: "guinness" }, drinkPriceStatus: status });
      expect(container.querySelector(".routeList")?.textContent).toContain("Guinness price unknown here. Ask at the bar.");
      expect(container.querySelector(".venuePickerList")?.textContent).toContain("Guinness price unknown here. Ask at the bar.");
      expect(container.textContent).not.toMatch(/no Guinness price|Guinness price could not be read|Guinness price not read yet|Guinness prices/);
    },
  );

  it.each([
    { ...wineQuote, category: "gin" as const },
    { ...wineQuote, venueId: dove.id },
    { ...wineQuote, source: "sourced-anchor" as const },
    { ...wineQuote, submittedAt: undefined },
  ])("rejects a report without matching category, venue, source and day", async (quote) => {
    await render({ drinkSelection: wine, drinkPrices: new Map([[duke.id, quote]]), drinkPriceStatus: "ready" });
    expect(container.querySelector(".routeList")?.textContent).not.toContain("£5.50");
  });

  it("distinguishes a failed read from absent prices", async () => {
    await render({ drinkSelection: wine, drinkPriceStatus: "degraded" });
    expect(container.querySelector(".routeList")?.textContent).toContain("wine price could not be read");
    expect(container.textContent).not.toContain("no matching wine price");
  });

  it("still names the selected drink when a curated route has its own title", async () => {
    await render({ drinkSelection: wine, crawlName: "The riverside route" });
    expect(container.querySelector(".routeHeader")?.textContent).toContain("Wine stops");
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

  it("keeps Beer stories but withholds story entry when the reader would lose drink context and unknown totals", async () => {
    await render({ route: [duke, dove] });
    expect(button("Save as story")).toBeTruthy();
    await render({ drinkSelection: wine, route: [duke, dove] });
    expect(Array.from(container.querySelectorAll("button")).some((item) => item.textContent?.includes("Save as story"))).toBe(false);
    await render({ drinkSelection: { drinkCategory: "beer", drinkBrand: "guinness", drinkSubtype: "" }, route: [duke, dove] });
    expect(Array.from(container.querySelectorAll("button")).some((item) => item.textContent?.includes("Save as story"))).toBe(false);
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

  it("adds the held Wine and keeps the ordered stops", async () => {
    const link = await copied({ drinkSelection: wine, heldDrinkSelection: wine });
    expect(link.searchParams.get("drink")).toBe("wine");
    expect(link.searchParams.get("pubs")).toBe("venue-149rmv7,venue-dove");
    expect(link.searchParams.get("mode")).toBe("build");
  });

  it("keeps the held Soft drinks style", async () => {
    const coke = { drinkCategory: "soft-drink", drinkSubtype: "soft-drink-coke-zero", drinkBrand: "" };
    const link = await copied({ drinkSelection: coke, heldDrinkSelection: coke });
    expect(link.searchParams.get("drink")).toBe("soft-drink");
    expect(link.searchParams.get("sub")).toBe("soft-drink-coke-zero");
  });

  it("copies the page unchanged when no view holds a drink", async () => {
    expect((await copied({ drinkSelection: wine })).searchParams.has("drink")).toBe(false);
  });

  it("copies the page unchanged when the held drink is the pint default", async () => {
    const pint = { drinkCategory: "", drinkSubtype: "", drinkBrand: "" };
    expect((await copied({ drinkSelection: pint, heldDrinkSelection: pint })).searchParams.has("drink")).toBe(false);
  });
});
