// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import UnverifiedPubSheet from "@/components/map/UnverifiedPubSheet";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import { placesEnrichmentRecord } from "@/lib/placesEnrichment";
import type { UkBasePub } from "@/lib/ukBasePubs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = vi.hoisted(() => ({ user: { id: "signed-in-drinker" } as { id: string } | null }));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: auth.user, handle: "night_owl", identityResolved: true, loading: false, configured: true }),
}));

const shareNightObject = vi.hoisted(() => vi.fn<(input: unknown) => Promise<"shared">>(async () => "shared"));
vi.mock("@/lib/shareSheet", () => ({ shareNightObject }));

const pub: UkBasePub = { id: "venue-osm-n1", name: "The Test Arms", address: "1 Test Street", lat: 51.5, lng: -0.1, curatedVenueId: "", kind: "pub" };

const communityPrices = {
  byVenueId: new Map([[pub.id, []]]),
  signalsByVenueId: new Map(),
  freshestByVenueId: new Map(),
  noAlcoholIndexStatus: "idle",
  provisionalBaseVenueIds: new Set(),
  loadProvisionalBaseVenues: () => {},
  loadVenue: () => {},
  venuePriceStatus: new Map([[pub.id, "ready"]]),
  loadNoAlcoholIndex: () => {},
  loadDrinkCategoryIndex: () => {},
  drinkCategoryIndexStatus: new Map(),
  submit: async () => ({ ok: true, attribution: { status: "anonymous" }, price: null, pintTrust: null, confirmationOutcome: null }),
  submitVenueSignal: async () => ({ ok: true }),
  submitting: false,
  reportPrice: () => {},
  reportedIds: new Set<string>(),
} as unknown as CommunityPricesState;

afterEach(() => vi.unstubAllGlobals());

it("shows a timed price without claiming the pub has no prices", async () => {
  const deal = { id: "fixture", venueId: pub.id, drinkCategory: "beer", drink: "Lager", measure: "pint", measureLabel: "", priceGbp: 4.5, schedule: { days: [5], start: "16:00", end: "19:00" }, endDate: null, conditions: "With a meal", reportedAt: new Date().toISOString() };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.startsWith("/api/deal-prices?")
    ? { deals: [deal] } : { overlay: null, listedPriceStatus: "empty" }))));
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub, communityPrices })));
    const deals = container.querySelector('[aria-label="Deals"]');
    expect(deals?.textContent).toContain("£4.50");
    expect(deals?.textContent).toContain("With a meal");
    expect(container.querySelector(".unverifiedPubTag")?.textContent).toContain("regular");
    expect(container.textContent).not.toContain("No price yet");
    for (const lens of [
      { experienceLens: "no-alcohol" as const },
      { experienceLens: "food" as const },
      { drinkLensCategory: "coffee" as const },
    ]) {
      await act(async () => root.render(createElement(UnverifiedPubSheet, { pub, communityPrices, ...lens })));
      expect(container.querySelector('[aria-label="Deals"]')).toBeNull();
    }
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub, communityPrices })));
    expect(container.querySelector('[aria-label="Deals"]')?.textContent).toContain("£4.50");
  } finally {
    await act(async () => root.unmount());
  }
});

it("counts a soft drink with no ABV and totals only drinks in the no-alcohol menu", async () => {
  const cola = { id: "cola", category: "soft-drink", name: "Coca-Cola", alcoholType: "unknown", servingSize: "330ml", priceGbp: 3.5, provenance: { source: "The Test Arms menu", licence: "publisher", observedAt: new Date().toISOString(), lane: "drink-price-update" } };
  const lager = { ...cola, id: "lager", category: "beer", name: "Example Lager", alcoholType: "alcoholic" };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.startsWith("/api/harvest-overlay?")
    ? { overlay: null, listedPriceStatus: "ready", drinkMenu: [cola, lager] } : {}))));
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub, communityPrices, experienceLens: "no-alcohol" })));
    const toggle = [...container.querySelectorAll("button")].find((button) => button.textContent === "Drinks menu");
    expect(toggle).toBeDefined();
    expect(container.querySelector(".unverifiedPubTag")?.textContent).toBe("Menu prices");
    expect(container.querySelector(".unverifiedPubLead")).toBeNull();
    expect(container.textContent).not.toContain("alcohol-free or soft drink price");
    expect(container.querySelector(".menuBasket")).toBeNull();
    await act(async () => { toggle!.click(); await vi.dynamicImportSettled(); });
    const basket = container.querySelector(".menuBasket");
    expect(basket?.querySelector("summary")?.textContent).toBe("Add up drinks");
    const add = basket?.querySelector("select");
    expect(add?.querySelector("option")?.textContent).toBe("Choose a drink");
    expect(add?.textContent).toContain("Coca-Cola");
    expect(add?.textContent).not.toContain("Example Lager");
    await act(async () => {
      add!.value = "drink:cola";
      add!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(basket?.querySelector('[role="status"]')?.textContent).toContain("£3.50");
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub: { ...pub, id: "venue-osm-n2" }, communityPrices })));
    expect(container.querySelector(".menuBasket")).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

async function lead(placesContent: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ overlay: null, placesContent, listedPriceStatus: "empty" }), { status: 200 })));
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(createElement(UnverifiedPubSheet, { pub, communityPrices })));
  const text = container.querySelector(".unverifiedPubLead")?.textContent;
  act(() => root.unmount());
  return text;
}

it("drops the all-we-know clause only once Google Places content has arrived", async () => {
  const record = placesEnrichmentRecord(pub.id, "ChIJVerified123", { formattedAddress: "1 High Street, London" }, new Date().toISOString());
  expect(await lead(record)).toBe("We know this pub is here. No regular drink price has been logged here yet.");
  expect(await lead(undefined)).toBe("We know this pub is here, and that is all we know. No regular drink price has been logged here yet.");
});

it.each(["empty", "unavailable", "http-error", "network-error"])("waits for the listed read before absence: %s", async (result) => {
  let finish!: (response: Response) => void;
  let fail!: (error: Error) => void;
  const pending = new Promise<Response>((resolve, reject) => { finish = resolve; fail = reject; });
  vi.stubGlobal("fetch", vi.fn((url: string) => url.startsWith("/api/harvest-overlay?")
    ? pending : Promise.resolve(new Response("{}"))));
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub, communityPrices })));
    expect(container.querySelector(".unverifiedPubTag")).toBeNull();
    expect(container.querySelector(".unverifiedPubLead")).toBeNull();
    await act(async () => {
      if (result === "network-error") fail(new Error("offline"));
      else finish(new Response(JSON.stringify({ overlay: null, listedPriceStatus: result }), { status: result === "http-error" ? 503 : 200 }));
    });
    expect(container.querySelector(".unverifiedPubTag")?.textContent).toContain(result === "empty" ? "No regular price yet" : "Prices unread");
    expect(container.querySelector(".unverifiedPubLead")?.textContent).toContain(result === "empty" ? "No regular drink price" : "could not read");
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([new Date().toISOString(), "2020-01-01T00:00:00.000Z"])("keeps a listed price despite degraded metadata and clears it for another pub: %s", async (observedAt) => {
  const listedPrice = { priceGbp: 6.5, publisher: "Guinndex", sourceUrl: "https://guinndex.co.uk/pub/the-pub-london", observedAt };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ status: "degraded", overlay: null, listedPriceStatus: "ready", listedPrice }))));
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub, communityPrices })));
    expect(container.textContent).toContain("£6.50");
    expect(container.textContent).not.toMatch(/Guinndex|recorded|may have changed/i);
    expect(container.querySelector('a[href*="guinndex.co.uk"]')).toBeNull();
    expect(container.querySelector(".unverifiedPubTag")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    const nextPub = { ...pub, id: "venue-osm-n2" };
    const nextPrices = { ...communityPrices, venuePriceStatus: new Map([[nextPub.id, "ready" as const]]) };
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub: nextPub, communityPrices: nextPrices })));
    expect(container.textContent).not.toContain("£6.50");
    expect(container.querySelector(".unverifiedPubTag")).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it("keeps known identity, directions and sharing available without an account or price", async () => {
  auth.user = null;
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ overlay: null, listedPriceStatus: "empty" }))));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub, communityPrices })));
    await act(async () => { await new Promise(requestAnimationFrame); });
    const gate = container.querySelector(".venuePriceSignInGate");
    expect(gate).not.toBeNull();
    expect(gate!.contains(document.activeElement)).toBe(false);
    expect(container.querySelector("h2")?.textContent).toBe(pub.name);
    const directions = container.querySelector<HTMLAnchorElement>('a[aria-label="Directions to The Test Arms"]');
    expect(new URL(directions!.href).searchParams.get("destination")).toBe("51.5,-0.1");
    const share = container.querySelector<HTMLButtonElement>('button[aria-label="Share The Test Arms"]');
    expect(share).not.toBeNull();
    await act(async () => share!.click());
    const payload = shareNightObject.mock.calls.at(-1)![0] as { title: string; url: string; text: string };
    expect(payload.title).toBe(pub.name);
    expect(new URL(payload.url).searchParams.get("sel")).toBe(pub.id);
    expect(new URL(payload.url).searchParams.get("at")).toBe("51.5000,-0.1000");
    expect(payload.text).not.toContain("£");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    auth.user = { id: "signed-in-drinker" };
  }
});


it("shares the UK map for national pubs and opens one fresh time field", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ overlay: null, listedPriceStatus: "empty" }))));
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    const national = { ...pub, id: "venue-uk-n1" };
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub: national, communityPrices })));
    const share = container.querySelector<HTMLButtonElement>(`button[aria-label="Share ${national.name}"]`)!;
    await act(async () => share.click());
    const { url } = shareNightObject.mock.calls.at(-1)![0] as { url: string };
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
      uk: "1", sel: national.id, at: "51.5000,-0.1000",
    });
    const toggle = [...container.querySelectorAll("button")].find((button) => button.textContent === "Meet here")!;
    const fields = () => container.querySelectorAll('input[type="datetime-local"]');
    await act(async () => toggle.click());
    await act(async () => vi.dynamicImportSettled());
    expect(fields()).toHaveLength(1);
    await act(async () => toggle.click());
    expect(fields()).toHaveLength(0);
    await act(async () => toggle.click());
    expect(fields()).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
  }
});

it.each(["empty", "failure"])("clears the previous menu and price when revisiting a pub after %s", async (result) => {
  const cola = { id: "cola", category: "soft-drink", name: "Coca-Cola", alcoholType: "unknown", servingSize: "330ml", priceGbp: 3.5 };
  const listedPrice = { priceGbp: 6.5, publisher: "Menu", sourceUrl: "https://example.com", observedAt: new Date().toISOString() };
  let visits = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (!url.startsWith("/api/harvest-overlay?")) return new Response("{}");
    if (url.includes(encodeURIComponent(pub.id)) && ++visits === 1) return new Response(JSON.stringify({ listedPriceStatus: "ready", listedPrice, drinkMenu: [cola] }));
    if (url.includes(encodeURIComponent(pub.id)) && result === "failure") return new Response("{}", { status: 503 });
    return new Response(JSON.stringify({ listedPriceStatus: "empty" }));
  }));
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub, communityPrices })));
    expect(container.textContent).toContain("£6.50");
    expect(container.textContent).toContain("Drinks menu");
    const other = { ...pub, id: "venue-osm-n2" };
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub: other, communityPrices })));
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub, communityPrices })));
    expect(container.textContent).not.toContain("£6.50");
    expect(container.textContent).not.toContain("Drinks menu");
    expect(container.textContent).toContain(result === "empty" ? "No regular price yet" : "Prices unread");
  } finally {
    await act(async () => root.unmount());
  }
});

it("reuses the map's confirmed absence when an estimated pub opens with no reports", async () => {
  const { useBasePricePresence } = await import("@/components/map/pubmap/useBasePricePresence");
  function MapRead() {
    const presence = useBasePricePresence([pub.id], new Map());
    return createElement("output", null, presence.get(pub.id));
  }
  const fetcher = vi.fn(async (url: string) => Response.json(url.includes("base-price-presence")
    ? { presence: { [pub.id]: "absent" } }
    : { listedPriceStatus: "empty" }));
  vi.stubGlobal("fetch", fetcher);
  const container = document.createElement("div");
  const root = createRoot(container);
  const estimate = { basis: "locality" as const, detail: "Test Street", sampleSize: 12, priceGbp: 5.2, computedAt: "2026-12-16T12:00:00Z" };
  try {
    await act(async () => root.render(createElement(MapRead)));
    expect(container.textContent).toBe("absent");
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub: { ...pub, estimate }, communityPrices })));
    expect(container.querySelector(".contributorPrice")?.textContent).toContain("£5.20");
    expect(fetcher.mock.calls.filter(([url]) => url.includes("base-price-presence"))).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([
  ["keeps the estimate above a report that nobody confirmed", {}, "absent", /^£5\.20.*A drinker logged £4\.10\./],
  ["names the drink when the report is not a pint", { drinkCategory: "wine" as const }, "absent", /^£5\.20.*A drinker logged £4\.10 for wine\./],
  ["gives the place to a signed-in drinker's report", { accountVerified: true as const }, "present", /^£4\.10/],
  ["gives the place to that report before the held map read knows it", { accountVerified: true as const }, "absent", /^£4\.10/],
])("%s", async (_name, fields, presence, shown) => {
  const row = { id: "row", venueId: pub.id, drinkCategory: "beer" as const, priceGbp: 4.1, submittedAt: Date.now() - 60_000, source: "community" as const, ...fields };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.includes("base-price-presence")
    ? { presence: { [pub.id]: presence } } : { listedPriceStatus: "empty" })));
  const container = document.createElement("div");
  const root = createRoot(container);
  const estimate = { basis: "locality" as const, detail: "Test Street", sampleSize: 12, priceGbp: 5.2, computedAt: "2026-12-16T12:00:00Z" };
  try {
    await act(async () => root.render(createElement(UnverifiedPubSheet, {
      pub: { ...pub, estimate }, communityPrices: { ...communityPrices, byVenueId: new Map([[pub.id, [row]]]) },
    })));
    const block = container.querySelector(".contributorPrice");
    expect(block?.textContent).toMatch(shown);
    expect(block?.querySelector(".reportBtn")).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([
  ["puts a confirmed Pint Drop above a report that nobody confirmed", { dropPrice: { latestContributorPrice: 3.93, latestContributorAt: Date.now() } }, "empty", /^£3\.93.*A drinker logged £4\.10\./],
  ["waits for the Pint Drops before a report can lead", { dropReadStatus: "idle" as const }, "empty", /^Loading prices….*A drinker logged £4\.10\./],
  ["keeps the report below when the Pint Drops did not answer", { dropReadStatus: "unavailable" as const }, "empty", /^A drinker logged £4\.10\./],
  ["keeps the report below when the listed price did not answer", {}, "unavailable", /^A drinker logged £4\.10\./],
  ["shows the report as the price when every read says that there is no other", {}, "empty", /^£4\.10/],
])("%s", async (_name, props, listedPriceStatus, shown) => {
  const row = { id: "row", venueId: pub.id, drinkCategory: "beer" as const, priceGbp: 4.1, submittedAt: Date.now() - 60_000, source: "community" as const };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ listedPriceStatus })));
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(UnverifiedPubSheet, {
      pub, communityPrices: { ...communityPrices, byVenueId: new Map([[pub.id, [row]]]) }, ...props,
    })));
    expect(container.querySelector(".contributorPrice")?.textContent).toMatch(shown);
    expect(container.querySelector(".unverifiedPubLead")?.textContent ?? "").not.toContain("No regular drink price");
  } finally {
    await act(async () => root.unmount());
  }
});

it("points to the menu at a wine-only bar and clears the tag on an empty neighbour", async () => {
  const bar = { ...pub, kind: "bar" as const };
  const wine = {
    id: "house-red", name: "House Red", category: "wine", alcoholType: "alcoholic", servingSize: "125ml", priceGbp: 7,
    provenance: { source: "House menu", licence: "publisher", observedAt: new Date().toISOString(), lane: "drink-price-update" },
  };
  const state = { overlay: null, listedPriceStatus: "ready", drinkMenu: [wine] };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    url.startsWith("/api/harvest-overlay?") ? state : {},
  ))));
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub: bar, communityPrices })));
    expect(container.querySelector(".unverifiedPubTag")?.textContent).toBe("Menu prices");
    expect(container.querySelector(".contributorPrice")).toBeNull();
    const toggle = [...container.querySelectorAll("button")].find((button) => button.textContent === "Drinks menu");
    await act(async () => toggle!.click());
    expect(container.querySelector("#base-pub-drinks")?.textContent).toContain("125ml");
    expect(container.querySelector("#base-pub-drinks")?.textContent).toContain("£7.00");
    const next = { ...pub, id: "venue-osm-n2" };
    const empty = { ...communityPrices, venuePriceStatus: new Map([[next.id, "ready" as const]]) };
    state.drinkMenu = [];
    state.listedPriceStatus = "empty";
    await act(async () => root.render(createElement(UnverifiedPubSheet, { pub: next, communityPrices: empty })));
    expect(container.querySelector(".unverifiedPubTag")?.textContent).toBe("No regular price yet");
    expect(container.textContent).not.toContain("House Red");
  } finally {
    act(() => root.unmount());
  }
});
