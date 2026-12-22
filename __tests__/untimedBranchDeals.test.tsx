// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PubHappyHour } from "@/components/offers/PubHappyHour";
import craftUnion from "@/data/craft_union_offers.json";
import { specialOfferEntries } from "@/lib/branchSpecialOffers";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { publishedOffers } from "@/lib/publishedOffers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("shows only branch-specific terms and never promises a time or a calendar event", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-19T16:00:00Z"));
  const host = document.createElement("div");
  const root = createRoot(host);
  async function view(venueId: string) {
    await act(async () => root.render(<PubHappyHour venueId={venueId} />));
    await act(async () => { vi.advanceTimersByTime(1); });
  }
  try {
    await view("venue-lds-4hm7zo");
    expect(host.textContent).toContain("Two bottled lagers for £7");
    expect(host.textContent).toContain("Check days and times with the pub");
    expect(host.textContent).not.toMatch(/on now|today|all day|pint|add to calendar/i);
    expect(host.querySelector("button")).toBeNull();
    expect(host.querySelector("details summary")?.textContent).toContain("5 more");
    expect(host.querySelector('a[href="https://www.craftunionpubs.com/pubs/thomas-osborne-roundhay/offers/bottled-lager-offer"]')).not.toBeNull();
    await view("venue-uk-w645071908");
    expect(host.textContent).toContain("Two bottled lagers for £6.50");
    expect(host.textContent).not.toContain("Two bottled lagers for £7");
    expect(host.textContent).toContain("£1.75 extra");
    expect(host.querySelector('a[href*="thomas-osborne"]')).toBeNull();
    await view("venue-12rqlci");
    expect(host.textContent).not.toContain("bottled cider");
    await view("venue-mcr-1v8tw6a");
    expect(host.textContent).toContain("Two bottled ciders for £7");
    expect(host.textContent).not.toContain("more");
    await view("The Crown");
    expect(host.textContent).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it.each([
  ["the deal list names the pub", () => Response.json(["venue-lds-4hm7zo"]), true],
  ["the deal list cannot be read", () => new Response(null, { status: 503 }), true],
  ["the deal list never answers", (limit?: AbortSignal | null) => limit ? Promise.reject(new DOMException("", "TimeoutError")) : new Promise<Response>(() => {}), true],
  ["the deal list is not a list", () => Response.json({ ok: true }), true],
  ["the deal list leaves the pub out", () => Response.json(["venue-other"]), false],
])("shows an untimed deal on the map by the deal list: %s", async (_case, answer, shown) => {
  const id = "venue-lds-4hm7zo";
  vi.resetModules();
  vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => Promise.resolve(answer(init?.signal))));
  const { PubHappyHour: MapPubHappyHour } = await import("@/components/offers/MapOfferIndex");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-19T16:00:00Z"));
  const host = document.createElement("div");
  const root = createRoot(host);
  async function open(enabled: boolean) {
    await act(async () => {
      root.render(<MapPubHappyHour venueId={id} enabled={enabled} />);
      await vi.dynamicImportSettled();
    });
    // The list has settled; now the schedules it asked for load.
    await act(async () => { await vi.dynamicImportSettled(); });
    await act(async () => { vi.advanceTimersByTime(1); });
  }
  try {
    await open(true);
    expect(host.textContent?.includes("Two bottled lagers for £7")).toBe(shown);
    await open(false);
    expect(host.textContent).not.toContain("Two bottled lagers");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("keeps unconfirmed times out of Tonight and expires a panel at the 30-day review boundary", async () => {
  const id = "venue-lds-4hm7zo";
  expect(publishedOffers.some((offer) => offer.venueId === id)).toBe(false);
  vi.useFakeTimers();
  const read = Date.parse("2026-12-19T12:39:13.988Z");
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    vi.setSystemTime(read - 1000);
    await act(async () => root.render(<PubHappyHour venueId={id} />));
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(host.textContent).toBe("");
    await act(async () => { vi.advanceTimersByTime(999); });
    expect(host.textContent).toContain("Two bottled lagers for £7");
    vi.setSystemTime(read + 30 * 86400000 - 1000);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(host.textContent).toContain("Two bottled lagers for £7");
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(host.textContent).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it("shows the football condition at Wick Lodge alongside its separate Monday deal", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-21T18:30:00Z"));
  const host = document.createElement("div");
  const root = createRoot(host);
  async function visit(venueId: string) {
    await act(async () => root.render(<PubHappyHour venueId={venueId} />));
    await act(async () => { vi.advanceTimersByTime(1); });
  }
  try {
    await visit("venue-uk-w57869026");
    const region = () => host.querySelector('section[aria-label="Special offers"]');
    expect(host.querySelector('section[aria-label="Drink deals"]')?.textContent).toContain("games night");
    expect(region()?.textContent).toContain("Two pints of Foster’s for £7");
    expect(region()?.textContent).toContain("kick-off to the final whistle");
    expect(region()?.querySelector("details, button")).toBeNull();
    expect(region()?.querySelector("a")?.href).toBe("https://mppubgroup.co.uk/");
    expect(region()?.textContent).not.toMatch(/on now|today|calendar|£3\.50/i);
    await visit("venue-mcr-11cjhjw");
    expect(region()?.querySelector("summary")?.textContent).toContain("5 more");
    expect(region()?.textContent).toContain("Two frozen cocktails for £6");
    expect(region()?.textContent).not.toContain("Foster");
    vi.setSystemTime(new Date("2027-01-21T18:30:00Z"));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(region()).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it("keeps each conditional card on its operator page, with no independent price or scheduled copy", () => {
  const branches = specialOfferEntries;
  expect(new Set(branches.map(([id]) => id)).size).toBe(branches.length);
  expect(branches).toHaveLength(289);
  const keys = new Set<string>();
  for (const [id, branch] of branches) {
    expect(Object.hasOwn(craftUnion.branches, id)).toBe(false);
    expect(isVerifiedClosedVenue(id)).toBe(false);
    const source = new URL(branch.source);
    expect(source.protocol).toBe("https:");
    expect(source.username + source.password).toBe("");
    expect(Number.isFinite(Date.parse(branch.checkedAt))).toBe(true);
    expect(branch.offers.length).toBeGreaterThan(0);
    for (const offer of branch.offers) {
      expect(Object.keys(offer).sort()).toEqual(["terms", "title"]);
      expect(offer.terms.trim()).not.toBe("");
      expect(offer.title.trim()).not.toBe("");
      expect(keys.has(id + "|" + offer.title)).toBe(false);
      keys.add(id + "|" + offer.title);
      const schedule = publishedOffers.find(pub => pub.venueId === id);
      if (schedule) expect(JSON.stringify(schedule)).not.toContain(JSON.stringify(offer.title));
    }
  }
  expect(keys.size).toBe(679);
});
