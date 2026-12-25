// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});

import VenueMenuTab from "@/components/map/inspector/VenueMenuTab";
import { GET as getVenue } from "@/app/api/venue/[id]/route";
import { stableVenueIdFromKey, venueFromDetailPayload } from "@/lib/venues";
import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import type { FoodPriceUpdate } from "@/lib/foodPriceUpdates";
import type { VenueDetailStatus } from "@/lib/pubMap";
import type { TabKey } from "@/lib/venueInspectorTabs";
import type { VenuePriceUpdates, VenueWithPriceUpdates } from "@/lib/venuePriceUpdates";

/**
 * THE DRINKS TAB DRAWS THE ROWS ITS VENUE DETAIL CARRIES, AND FETCHES NO PACK.
 *
 * GET /api/venue/[id] scopes both observed price-update packs to one pub
 * (__tests__/venuePriceUpdatesPerVenue.test.ts). The tab reads that answer off
 * the venue it is given. Every venue tab is mounted and hidden on every sheet
 * open, so a read of its own would be a read for a tab nobody opened.
 */

const SOURCED: DrinkPriceUpdate = {
  venueKey: "venue-test",
  drinkName: "Hazy Test IPA",
  category: "beer",
  priceGbp: 6.75,
  source: {
    label: "Test Arms menu",
    url: "https://example.com/test-arms/menu",
    licence: "publisher page",
  },
  observedAt: "2026-09-01T12:00:00.000Z",
  lane: "publisher",
};

const SOURCED_FOOD: FoodPriceUpdate = {
  venueKey: "venue-test",
  itemName: "Vegetable curry",
  category: "mains",
  priceGbp: 12.5,
  dietary: ["vegan"],
  source: SOURCED.source,
  observedAt: SOURCED.observedAt,
};

function venue(priceUpdates: VenuePriceUpdates | null): VenueWithPriceUpdates {
  return {
    id: "venue-test",
    name: "The Test Arms",
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.12,
    primaryBorough: "Camden",
    visibleBoroughs: ["Camden"],
    prices: [],
    cheapestPrice: null,
    cheapestPint: "",
    averagePrice: null,
    hasStory: false,
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {
      food: false,
      cocktails: false,
      beerGarden: false,
      liveSports: false,
      liveMusic: false,
      pubQuiz: false,
      darts: false,
      pool: false,
      happyHour: false,
      karaoke: false,
      nonAlcoholic: false,
    },
    website: "",
    bookingLink: "",
    imageUrl: "",
    description: "",
    dataQualityNotes: [],
    sourceDatasets: [],
    curation: {},
    priceUpdates,
  };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fetchSpy = vi.fn(async () =>
    new Response(JSON.stringify({ summaries: {} }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  host?.remove();
  host = null;
  vi.unstubAllGlobals();
});

async function render(props: {
  venue: VenueWithPriceUpdates;
  tab: TabKey;
}): Promise<HTMLDivElement> {
  const element = document.createElement("div");
  document.body.appendChild(element);
  host = element;
  await act(async () => {
    root = createRoot(element);
    root.render(createElement(VenueMenuTab, props));
  });
  return element;
}

async function openDrinks(element: HTMLDivElement): Promise<void> {
  const button = Array.from(element.querySelectorAll("button")).find((candidate) =>
    candidate.textContent?.includes("Drinks"),
  );
  expect(button, "the hub's Drinks tile").toBeDefined();
  await act(async () => {
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

function packReads(): string[] {
  return fetchSpy.mock.calls
    .map(([input]) => String(input))
    .filter((url) => url.includes("price_updates"));
}

describe("VenueMenuTab draws its venue's own price updates", () => {
  it.each([
    ["Pint", true], ["Half pint", false], ["Bottle", false], [null, false],
  ] as const)("offers an exact comparison for a named listed pint only (%s)", async (servingSize, showPint) => {
    const pub = {
      ...venue(null),
      bundlePrices: {
        estimate: { priceGbp: 5.88, basis: "nearby:0.8", sampleSize: 8, computedAt: "2026-12-06T18:11:07Z" },
        listed: servingSize ? { drinkLabel: "Guinness", priceGbp: 6.9, servingSize,
          sourceUrl: "https://example.org/menu", observedAt: "2026-12-05T22:13:59Z" } : null,
      },
    };
    const element = await render({ venue: pub, tab: "menu" });
    expect(element.textContent).not.toContain("£5.88");
    expect(element.textContent?.includes("£6.90")).toBe(showPint);
    expect(Boolean(element.querySelector("a[href='/plan#compare-pubs']"))).toBe(showPint);
    if (showPint) expect(element.textContent).toContain("Guinness");
    expect(packReads()).toEqual([]);
  });

  it("keeps Sherlock Holmes published wine available through the venue API and rendered Menu", async () => {
    const id = stableVenueIdFromKey("sherlock holmes|10 northumberland street, wc2n 5db|51.50730|-0.12534");
    const response = await getVenue(new Request(`http://localhost/api/venue/${id}`), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(200);
    const detail = await response.json();
    const element = await render({ venue: venueFromDetailPayload(detail.venue), tab: "menu" });
    await openDrinks(element);
    const rows = Array.from(element.querySelectorAll(".drinkRow")).filter((row) =>
      row.querySelector(".drinkName")?.textContent === "Organic Pinot Grigio, Riff, Italy",
    );
    // The glass price and the published bottle price are two menu lines.
    expect(rows).toHaveLength(2);
    const row = rows.find((candidate) => candidate.querySelector(".drinkServing") === null)!;
    expect(row.querySelector(".drinkPrice")?.textContent).toBe("£7.20");
    expect(row.querySelector("a.drinkProvChip")).toBeNull();
    expect(row.querySelector("time")).toBeNull();
    const bottle = rows.find((candidate) => candidate !== row)!;
    expect(bottle.querySelector(".drinkPrice")?.textContent).toBe("£34.00");
    expect(bottle.querySelector(".drinkServing")).not.toBeNull();
    expect(new Set(rows.map((candidate) => candidate.querySelector("[id^='drink-detail-']")?.id ?? candidate.innerHTML)).size).toBe(2);
    expect(packReads()).toEqual([]);
  });

  it("clears a food drill-in when another venue replaces the current venue", async () => {
    const current = venue({ drink: [], food: [SOURCED_FOOD] });
    const element = await render({ venue: current, tab: "menu" });
    const food = element.querySelector<HTMLButtonElement>('[data-menu-door="food"]');
    expect(food).not.toBeNull();
    await act(async () => { food?.click(); });
    expect(element.textContent).toContain("Vegetable curry");
    await act(async () => {
      root?.render(createElement(VenueMenuTab, { venue: { ...venue({ drink: [{ ...SOURCED, venueKey: "venue-next" }], food: [] }), id: "venue-next" }, tab: "menu" }));
    });
    expect(element.textContent).not.toContain("Vegetable curry");
    expect(element.querySelector(".menuHub")).not.toBeNull();
    expect(packReads()).toEqual([]);
  });

  it("draws a sourced row and its source off the venue detail, reading no pack", async () => {
    const element = await render({
      venue: venue({ drink: [SOURCED], food: [] }),
      tab: "menu",
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    await openDrinks(element);

    const row = Array.from(element.querySelectorAll(".drinkRow")).find((candidate) =>
      candidate.textContent?.includes("Hazy Test IPA"),
    );
    expect(row, "the sourced drink row").toBeDefined();
    expect(row?.textContent).toContain("£6.75");
    const chip = row?.querySelector<HTMLAnchorElement>("a.drinkProvChip");
    expect(chip).toBeNull();
    expect(packReads()).toEqual([]);
  });

  it.each([
    ["an unread pack", null],
    ["a pub with no row", { drink: [], food: [] }],
  ])("draws no sourced row for %s and reads no pack", async (_label, priceUpdates) => {
    const element = await render({ venue: venue(priceUpdates), tab: "menu" });

    expect(element.textContent).not.toContain("Hazy Test IPA");
    expect(element.textContent).not.toContain("£6.75");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("the Menu tab only says that we have no drinks after a finished read", () => {
  const NO_DRINKS = "We don’t have this pub’s drinks yet.";
  const draw = (detailStatus: VenueDetailStatus, retryDetail = () => {}) => act(async () => {
    root?.render(createElement(VenueMenuTab, { venue: venue(null), tab: "menu", detailStatus, retryDetail }));
  });

  it("says that it is loading, that it failed, or that we have none", async () => {
    const element = await render({ venue: venue(null), tab: "menu" });
    await draw("loading");
    expect(element.textContent).not.toContain(NO_DRINKS);
    expect(element.textContent).toContain("Loading this pub’s drinks…");

    const retryDetail = vi.fn(() => void draw("loading"));
    await draw("unavailable", retryDetail);
    expect(element.textContent).not.toContain(NO_DRINKS);
    expect(element.querySelector("[role=alert]")?.textContent).toContain("We couldn't check this pub's drinks.");
    const retry = element.querySelector<HTMLButtonElement>("[role=alert] button")!;
    retry.focus();
    await act(async () => retry.click());
    expect(retryDetail).toHaveBeenCalledOnce();
    expect(element.contains(document.activeElement)).toBe(true);

    await draw("ready");
    expect(element.querySelector("[role=alert]")).toBeNull();
    expect(element.textContent).toContain(NO_DRINKS);
  });
});
