// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ session: null, loading: false }) }));
vi.mock("@/components/map/VenuePriceThen", () => ({
  VenuePriceHistory: ({ currentPriceGbp }: { currentPriceGbp?: number | null }) => <span data-current-price={currentPriceGbp ?? "none"} />,
}));
import { LedgerLiveProvider, LedgerPriceRecord } from "@/components/ledger/LedgerLive";
import { ledgerPublishedPrice } from "@/lib/ledgerPublishedPrice";
import type { LedgerPintPrice } from "@/lib/ledger";
import type { VenueListedPint } from "@/lib/venueListedPint";
import type { VenuePrice } from "@/lib/venues";
import { venuePriceLane, venuePriceLaneObservedGbp, type VenueBundlePrices } from "@/lib/venuePriceLane";
import { defined } from "@/__tests__/helpers/defined";

type LedgerPriceVenue = Parameters<typeof ledgerPublishedPrice>[0];

const seedRow = defined((JSON.parse(readFileSync("public/data/pint_prices_app_dataset.json", "utf8")) as VenuePrice[])[0]);

let container: HTMLDivElement;
let root: Root;
const report: LedgerPintPrice = {
  dropId: "hatton-report", drink: "Lager", measure: "pint", priceGbp: 4.7,
  createdAt: "2026-09-06T01:22:18.585Z", handle: "a PUBMAXXER", state: "logged-once", split: null,
};
function priceVenue(listedPint: VenueListedPint | null, venueId: string): LedgerPriceVenue {
  return {
    id: venueId, cheapestPrice: listedPint?.priceGbp ?? null, cheapestPint: listedPint?.pintName ?? "", sourcedPrice: null,
    prices: listedPint ? [{ ...seedRow, pint_name: listedPint.pintName ?? "", price_gbp: listedPint.priceGbp,
      pub_url: listedPint.publisher?.url ?? "", scraped_at_values: listedPint.observedOn ?? "" }] : [],
  };
}
function view(listedPint: VenueListedPint | null = null, venueId = "venue-1vle947", bundle: VenueBundlePrices = {}, sourcedPrice: LedgerPriceVenue["sourcedPrice"] = null) {
  const venue = { ...priceVenue(listedPint, venueId), sourcedPrice };
  return (
    <LedgerLiveProvider venueId={venueId}>
      <LedgerPriceRecord
        venueId={venueId}
        sourcedPrice={sourcedPrice}
        bundle={bundle}
        publishedPrice={ledgerPublishedPrice(venue, bundle)}
        history={[]}
      />
    </LedgerLiveProvider>
  );
}
async function render() { await act(async () => root.render(view())); }
function answer(pintPrice: LedgerPintPrice | null, publicPricePresence = pintPrice ? "present" : "absent") {
  return new Response(JSON.stringify({ pintPrice, publicPricePresence, claims: [], entries: [], familyEntries: [] }));
}
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("Ledger price record", () => {
  it("shows Hatton's public price and serving without attribution after the live read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(report, "absent")));
    await render();
    expect(container.textContent).toContain("£4.70");
    expect(container.textContent).toContain("Lager · Pint");
    expect(container.textContent).not.toContain("a PUBMAXXER");
    expect(container.querySelector("time")).toBeNull();
    expect(container.textContent).not.toContain("6 September 2026");
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/p/hatton-report");
    expect(container.textContent).not.toContain("Over 30 days old");
    expect(container.textContent).not.toContain("No pint price");
  });
  it("keeps the estimate that the map shows, with an unconfirmed report below it", async () => {
    const estimate = { priceGbp: 6.5, basis: "regional_baseline", sampleSize: 120, computedAt: "2026-10-01T12:00:00Z" };
    vi.stubGlobal("fetch", vi.fn(async () => answer(report, "absent")));
    await act(async () => root.render(view(null, "venue-1vle947", { estimate })));
    expect(container.textContent).toMatch(/£6\.50.*A drinker logged £4\.70\./);
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/p/hatton-report");
  });
  it.each([
    ["unknown", /did not answer just now\. Try again.*A drinker logged £4\.70\./],
    ["present", /A public price is on record\..*A drinker logged £4\.70\./],
  ])("does not give an unconfirmed report the price's place while another price is %s", async (presence, shown) => {
    const estimate = { priceGbp: 6.5, basis: "regional_baseline", sampleSize: 120, computedAt: "2026-10-01T12:00:00Z" };
    vi.stubGlobal("fetch", vi.fn(async () => answer(report, presence)));
    await act(async () => root.render(view(null, "venue-1vle947", { estimate })));
    expect(container.textContent).toMatch(shown);
    expect(container.querySelector(".priceBadge")).toBeNull();
    expect(container.querySelector("[data-current-price]")?.getAttribute("data-current-price")).toBe("none");
  });
  it("shows a confirmed report and no estimate", async () => {
    const estimate = { priceGbp: 6.5, basis: "regional_baseline", sampleSize: 120, computedAt: "2026-10-01T12:00:00Z" };
    vi.stubGlobal("fetch", vi.fn(async () => answer({ ...report, state: "confirmed" })));
    await act(async () => root.render(view(null, "venue-1vle947", { estimate })));
    expect(container.textContent).toContain("£4.70");
    expect(container.textContent).not.toContain("£6.50");
  });
  it("keeps the cached server document neutral until public reports are read", () => {
    const html = renderToStaticMarkup(view(null, "venue-1vle947", { estimate: {
      priceGbp: 6.5, basis: "regional_baseline", sampleSize: 120, computedAt: "2026-10-01T12:00:00Z",
    } }));
    const document = new DOMParser().parseFromString(html, "text/html");
    expect(document.body.textContent).toContain("Loading…");
    expect(document.body.textContent).not.toContain("£6.50");
    expect(document.body.textContent).not.toContain("Nobody has published");
  });
  it("waits for a delayed public report without flashing the estimate", async () => {
    let resolveRead: (response: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { resolveRead = resolve; })));
    await act(async () => root.render(view(null, "venue-1vle947", { estimate: {
      priceGbp: 6.5, basis: "regional_baseline", sampleSize: 120, computedAt: "2026-10-01T12:00:00Z",
    } })));
    expect(container.textContent).toContain("Loading…");
    expect(container.textContent).not.toContain("£6.50");
    await act(async () => resolveRead(answer(report)));
    expect(container.textContent).toContain("£4.70");
    expect(container.textContent).not.toContain("Over 30 days old");
    expect(container.textContent).not.toContain("£6.50");
  });
  it("offers retry after a failed public read and estimates only after a successful empty read", async () => {
    let rejectRead: (error: Error) => void = () => {};
    let resolveRetry: (response: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((_resolve, reject) => { rejectRead = reject; }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveRetry = resolve; })));
    await act(async () => root.render(view(null, "venue-1vle947", { estimate: {
      priceGbp: 6.5, basis: "regional_baseline", sampleSize: 120, computedAt: "2026-10-01T12:00:00Z",
    } })));
    await act(async () => rejectRead(new Error("unavailable")));
    expect(container.textContent).toContain("did not answer");
    expect(container.textContent).not.toContain("£6.50");
    expect(container.textContent).not.toContain("Nobody has published");
    await act(async () => container.querySelector("button")?.click());
    expect(container.textContent).toContain("Loading…");
    expect(container.textContent).not.toContain("£6.50");
    await act(async () => resolveRetry(answer(null)));
    expect(container.textContent).not.toContain("Estimated pint price");
    expect(container.textContent).toContain("£6.50");
    expect(container.textContent).not.toContain("did not answer");
  });
  it.each([undefined, "unknown", "present"])("withholds an estimate when shared price presence is %s", async (publicPricePresence) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ pintPrice: null, publicPricePresence, claims: [], entries: [], familyEntries: [] })));
    await act(async () => root.render(view(null, "venue-1vle947", { estimate: {
      priceGbp: 6.5, basis: "regional_baseline", sampleSize: 120, computedAt: "2026-10-01T12:00:00Z",
    } })));
    expect(container.textContent).not.toContain("£6.50");
    expect(container.textContent).not.toContain("No pint price is on record");
  });
  it("explains a modelled pint price when there is no report", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(null)));
    await act(async () => root.render(view(null, "venue-1vle947", { estimate: {
      priceGbp: 6.5, basis: "regional_baseline", sampleSize: 120, computedAt: "2026-10-01T12:00:00Z",
    } })));
    expect(container.textContent).not.toContain("Estimated pint price");
    expect(container.textContent).toContain("£6.50");
    expect(container.textContent).not.toContain("120 published prices");
    expect(container.textContent).not.toContain("regional baseline");
    expect(container.textContent).not.toContain("not a quote");
    expect(container.querySelector('a[href="/how-we-estimate"]')).toBeNull();
    expect(container.querySelector("time")).toBeNull();
  });
  it("does not claim absence while loading or when the store fails", async () => {
    let rejectRead: (error: Error) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((_resolve, reject) => { rejectRead = reject; })));
    await render();
    expect(container.textContent).toContain("Loading…");
    await act(async () => rejectRead(new Error("unavailable")));
    expect(container.textContent).toContain("did not answer");
    expect(container.textContent).not.toContain("No pint price");
  });
  it("states absence only after a successful empty read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(null)));
    await render();
    expect(container.textContent).toContain("No pint price is on record yet");
  });
  it.each(["logged-once", "corroborated", "confirmed"] as const)("uses the %s report before the baseline, unless nobody confirmed it", async (state) => {
    const fresh = { ...report, priceGbp: 6, createdAt: "2026-10-23T16:00:00Z", state };
    vi.stubGlobal("fetch", vi.fn(async () => answer(fresh)));
    await act(async () => root.render(view({ priceGbp: 5, pintName: "Lager", publisher: { label: "example.com", url: "https://example.com/menu" }, observedOn: "2026-10-02" })));
    expect(container.textContent).toContain("£6.00");
    expect(container.textContent).toContain("£5.00");
    expect(container.querySelector("time")).toBeNull();
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/p/hatton-report");
    expect(container.querySelector("[data-current-price]")?.getAttribute("data-current-price")).toBe(state === "logged-once" ? "5" : "6");
  });
  it.each(["logged-once", "disputed"] as const)("keeps Small Beer's published listing above a %s report and labels both facts", async (state) => {
    const fresh: LedgerPintPrice = { ...report, dropId: "small-beer-report", priceGbp: state === "disputed" ? null : 6,
      createdAt: "2026-10-23T16:00:00Z", state, split: state === "disputed" ? { prices: [6, 6.5], reporters: 2 } : null };
    const bundle = { listed: { priceGbp: 5, sourceUrl: "https://www.smallbeern8.co.uk/drinks", publisher: "smallbeern8.co.uk", observedAt: "2026-09-21T18:58:02.492Z" } };
    vi.stubGlobal("fetch", vi.fn(async () => answer(fresh)));
    await act(async () => root.render(view(null, "venue-19mn6ss", bundle)));
    const mapLane = venuePriceLane({ cheapestPrice: null }, null, null, bundle,
      state === "logged-once" ? { priceGbp: 6, observedAt: fresh.createdAt } : null,
      fresh.split ? { split: fresh.split, observedAt: fresh.createdAt } : null);
    if (!mapLane) throw new Error("Small Beer must have a listed lane");
    expect(mapLane.lane).toBe("listed");
    expect(container.querySelector("[data-current-price]")?.getAttribute("data-current-price")).toBe(String(venuePriceLaneObservedGbp(mapLane)));
    expect(container.querySelector(".priceBadge")?.textContent).toBe("£5.00");
    expect(container.textContent).toContain("£6.00");
    expect(container.textContent).not.toContain("Published price");
    expect(container.textContent).not.toMatch(/smallbeern8\.co\.uk, source read \d/);
    expect(container.textContent).not.toContain("Public pint report");
    expect(container.querySelector('a[href="https://www.smallbeern8.co.uk/drinks"]')).toBeNull();
    expect(container.querySelector('a[href="/p/small-beer-report"]')?.textContent).toBe("View Pint Drop");
    expect(container.querySelectorAll("time")).toHaveLength(0);
  });
  it.each([undefined, null, "", "   "])("omits missing-publisher text (%s)", async (publisher) => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(null)));
    await act(async () => root.render(view(null, "venue-19mn6ss", { listed: {
      priceGbp: 5, sourceUrl: "https://www.smallbeern8.co.uk/drinks", publisher, observedAt: "2026-09-21T18:58:02.492Z",
    } })));
    expect(container.textContent).not.toContain("Publisher not recorded");
    expect(container.querySelector('a[href="https://www.smallbeern8.co.uk/drinks"]')).toBeNull();
    expect(container.textContent).toContain("£5.00");
  });
  it("omits the publisher and unsafe link", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(null)));
    await act(async () => root.render(view(null, "venue-19mn6ss", { listed: {
      priceGbp: 5, sourceUrl: "javascript:alert(1)", publisher: "Small Beer", observedAt: "2026-09-21T18:58:02.492Z",
    } })));
    expect(container.textContent).not.toContain("Listed by Small Beer");
    expect(container.textContent).not.toContain("Link unavailable.");
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(container.textContent).not.toContain("Publisher not recorded");
  });
  it.each(["corroborated", "confirmed"] as const)("keeps the %s report above a published listing", async (state) => {
    vi.stubGlobal("fetch", vi.fn(async () => answer({ ...report, priceGbp: 6, createdAt: "2026-10-23T16:00:00Z", state })));
    const bundle = { listed: { priceGbp: 5, sourceUrl: "https://www.smallbeern8.co.uk/drinks", publisher: "smallbeern8.co.uk", observedAt: "2026-09-21T18:58:02.492Z" } };
    await act(async () => root.render(view(null, "venue-19mn6ss", bundle)));
    expect(container.querySelector(".priceBadge")?.textContent).toBe("£6.00");
    expect(container.querySelector("[data-current-price]")?.getAttribute("data-current-price")).toBe("6");
    expect(container.textContent).toContain("£5.00");
    expect(container.querySelector('a[href="https://www.smallbeern8.co.uk/drinks"]')).toBeNull();
  });
  it("keeps the published price while the public read is pending or fails", async () => {
    let rejectRead: (error: Error) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((_resolve, reject) => { rejectRead = reject; })));
    const bundle = { listed: { priceGbp: 5, sourceUrl: "https://www.smallbeern8.co.uk/drinks", publisher: "smallbeern8.co.uk", observedAt: "2026-09-21T18:58:02.492Z" } };
    await act(async () => root.render(view(null, "venue-19mn6ss", bundle)));
    expect(container.querySelector(".priceBadge")?.textContent).toBe("£5.00");
    expect(container.textContent).not.toContain("Public pint report");
    await act(async () => rejectRead(new Error("unavailable")));
    expect(container.querySelector("[data-current-price]")?.getAttribute("data-current-price")).toBe("5");
    expect(container.textContent).not.toContain("No pint price");
  });
  it("shows an old listed price when it is the pub's only price", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(null)));
    const bundle = { listed: { priceGbp: 4.2, sourceUrl: "https://example.com/drinks", publisher: "example.com", observedAt: "2024-01-01" } };
    await act(async () => root.render(view(null, "venue-19mn6ss", bundle)));
    expect(container.querySelector(".priceBadge")?.textContent).toBe("£4.20");
    expect(container.textContent).not.toContain("No pint price");
  });
  it("provides the old listed price for the pub headline", () => {
    const bundle = { listed: { priceGbp: 4.2, drinkLabel: "Lager", sourceUrl: "https://example.com/drinks", publisher: "example.com", observedAt: "2024-01-01" } };
    expect(ledgerPublishedPrice(priceVenue(null, "venue-19mn6ss"), bundle).publishedPint).toMatchObject({ priceGbp: 4.2, pintName: "Lager" });
  });
  it.each(["", "not-a-date"])("keeps listed and sourced prices with an invalid date %s", (observedAt) => {
    const bundle = { listed: { priceGbp: 4.2, drinkLabel: "Lager", sourceUrl: "https://example.com/drinks", observedAt } };
    expect(ledgerPublishedPrice(priceVenue(null, "venue-19mn6ss"), bundle).publishedPint)
      .toMatchObject({ priceGbp: 4.2, observedOn: null });
    const venue = { ...priceVenue(null, "venue-1vle947"), cheapestPrice: 5.85, sourcedPrice: {
      provenance: "sourced" as const, sourceLabel: "Pub menu", sourceUrl: "https://example.com/drinks", observedAt,
    } };
    expect(ledgerPublishedPrice(venue, {}).publishedPint).toMatchObject({ priceGbp: 5.85, observedOn: null });
  });
  it("uses an unrecorded beer serving for the pub headline", () => {
    const bundle = { listed: { priceGbp: 6, drinkLabel: "Amstel", servingSize: "unknown", sourceUrl: "https://example.com/drinks", observedAt: "2024-01-01" } };
    expect(ledgerPublishedPrice(priceVenue(null, "venue-1137z1c"), bundle).publishedPint).toMatchObject({ priceGbp: 6, pintName: "Amstel" });
  });
  it("does not use an old half-pint price for the pub headline", () => {
    const bundle = { listed: { priceGbp: 3, drinkLabel: "Lager", servingSize: "half pint", sourceUrl: "https://example.com/drinks", observedAt: "2024-01-01" } };
    expect(ledgerPublishedPrice(priceVenue(null, "venue-19mn6ss"), bundle).publishedPint).toBeNull();
  });
  it("provides an expired sourced update for the pub headline", () => {
    const venue = { ...priceVenue(null, "venue-1vle947"), cheapestPrice: 5.85, sourcedPrice: {
      provenance: "sourced" as const, sourceLabel: "Pub menu", sourceUrl: "https://example.com/drinks", observedAt: "2024-01-01",
    } };
    expect(ledgerPublishedPrice(venue, {}).publishedPint).toMatchObject({ priceGbp: 5.85, pintName: null });
  });
  it("keeps a sourced listing above a lone report and the bundle", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer({ ...report, priceGbp: 6, state: "logged-once" })));
    const listing = { priceGbp: 5.5, pintName: "Lager", publisher: null, observedOn: "2026-10-02" };
    const sourcedPrice = { provenance: "sourced" as const, sourceLabel: "Pub menu", sourceUrl: "https://example.com/drinks", observedAt: "2026-10-20T12:00:00Z" };
    await act(async () => root.render(view(listing, "venue-1vle947", { listed: { priceGbp: 5, sourceUrl: "https://example.com/older", observedAt: "2026-10-01" } }, sourcedPrice)));
    expect(container.querySelector(".priceBadge")?.textContent).toBe("£5.50");
    expect(container.querySelector("[data-current-price]")?.getAttribute("data-current-price")).toBe("5.5");
    expect(container.querySelector('a[href="https://example.com/drinks"]')).toBeNull();
    expect(container.textContent).toContain("£6.00");
    expect(container.querySelector("time")).toBeNull();
  });
  it("removes the previous pub's price immediately when the next pub read is pending", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => url.endsWith("venue-1vle947")
      ? Promise.resolve(answer(report)) : new Promise<Response>(() => {})));
    await render();
    expect(container.textContent).toContain("£4.70");
    await act(async () => root.render(view(null, "venue-xjf3n0")));
    expect(container.textContent).not.toContain("£4.70");
    expect(container.textContent).toContain("Loading…");
  });
  it.each([null, { priceGbp: 5, pintName: "Lager", publisher: { label: "example.com", url: "https://example.com/menu" }, observedOn: "2026-10-02" }])("does not choose a price when reports disagree, baseline: %j", async (baseline) => {
    vi.stubGlobal("fetch", vi.fn(async () => answer({ ...report, state: "disputed", priceGbp: null, split: { prices: [4.5, 4.7], reporters: 2 } })));
    await act(async () => root.render(view(baseline)));
    expect(container.textContent).toContain("£4.50 and £4.70");
    expect(container.querySelectorAll(".priceBadge")).toHaveLength(baseline ? 1 : 0);
    expect(container.querySelector("[data-current-price]")?.getAttribute("data-current-price")).toBe(baseline ? "5" : "none");
  });
});
