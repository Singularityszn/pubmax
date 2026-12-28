// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PubHappyHour } from "@/components/offers/PubHappyHour";
import { UntimedBranchDeals } from "@/components/offers/UntimedBranchDeals";
import { useListingBoundaryClock } from "@/lib/useListingBoundaryClock";
import { publishedOffers } from "@/lib/publishedOffers";
import { offerPacks } from "@/lib/publishedOfferPacks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The sheet reads the packs the build publishes.
const packs = offerPacks();
vi.stubGlobal("fetch", async (url: string) => Response.json(packs[Number(/offers\/(\d+)\.json/.exec(url)?.[1])]));
it("presents restaurant offers without describing the restaurant as a pub", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-07T17:00:00Z"));
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<PubHappyHour venueId="venue-bhm-1cnswoa" />));
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(host.textContent).toContain("40% off selected wines");
    expect(host.textContent).toContain("Shots & Giggles for £45.50");
    expect(host.textContent).not.toContain("with the pub");
    expect(host.querySelector("button")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it("shows only branch-specific terms and never promises a time or a calendar event", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-26T16:00:00Z"));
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
    expect(host.textContent).toContain("Two bottled ciders for £6.50");
    expect(host.querySelector('a[href$="/crown-pub-sutton/offers/bottled-cider-offer"]')).not.toBeNull();
    await view("venue-18vf6ey");
    expect(host.textContent).not.toContain("bottled cider");
    expect(host.querySelector('a[href*="/crown-pub-sutton/"]')).toBeNull();
    await view("venue-mcr-1v8tw6a");
    expect(host.textContent).toContain("Two bottled ciders for £6.50");
    expect(host.textContent).not.toContain("Two bottled ciders for £7");
    expect(host.textContent).not.toContain("more");
    await view("The Crown");
    expect(host.textContent).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it("does not miss an offer expiry if midnight arrives while scheduling the first update", async () => {
  vi.useFakeTimers();
  const endsAt = "2027-01-01T00:00:00Z";
  const midnight = Date.parse(endsAt);
  const host = document.createElement("div");
  const root = createRoot(host);
  function Listing() {
    const now = useListingBoundaryClock([{ endsAt }], midnight - 1);
    return now < midnight ? "December menu" : "Closed";
  }
  const clock = vi.spyOn(Date, "now").mockReturnValueOnce(midnight - 1).mockReturnValue(midnight);
  try {
    await act(async () => root.render(<Listing />));
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(host.textContent).toBe("Closed");
  } finally {
    clock.mockRestore();
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it("retires a December menu at midnight without hiding the next deal or extending its review", async () => {
  vi.useFakeTimers();
  const host = document.createElement("div");
  const root = createRoot(host);
  const branch = {
    notice: "Check days and times with the pub",
    checkedAt: "2026-12-27T12:00:00Z",
    deals: [
      { title: "Tea and a mini pudding", terms: "December menu", endsAt: "2027-01-01T00:00:00Z" },
      { title: "Two spritzes", terms: "Choose two", endsAt: "2027-03-01T00:00:00Z" },
      { title: "Unclear end", terms: "Check", endsAt: "invalid" },
    ],
  };
  try {
    vi.setSystemTime(Date.parse("2026-12-29T12:00:00Z"));
    await act(async () => root.render(<UntimedBranchDeals branch={branch} />));
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(host.textContent).toContain("Tea and a mini pudding");
    expect(host.textContent).not.toContain("Unclear end");
    vi.setSystemTime(Date.parse("2027-01-01T00:00:00Z") - 1000);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await act(async () => { vi.advanceTimersByTime(999); });
    expect(host.textContent).toContain("Tea and a mini pudding");
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(host.textContent).not.toContain("Tea and a mini pudding");
    expect(host.textContent).toContain("Two spritzes");
    vi.setSystemTime(Date.parse(branch.checkedAt) + 30 * 86400000);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(host.textContent).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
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

it("retires a discount and a later menu offer on their own review dates", async () => {
  vi.useFakeTimers();
  const discountEnds = Date.parse("2027-01-25T07:17:32.167Z");
  const pairEnds = Date.parse("2027-01-26T02:05:08.902Z");
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    vi.setSystemTime(discountEnds - 1000);
    await act(async () => root.render(<PubHappyHour venueId="venue-uk-w294886276" />));
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(host.textContent).toContain("Blue Light Card");
    expect(host.textContent).toContain("Two bombs for £12");
    const discountLink = host.querySelector('a[aria-label*="Blue Light Card"]');
    expect(discountLink?.getAttribute("href")).toBe("https://www.northumberland-arms.com/");
    expect(discountLink?.closest("details")).toBeNull();
    expect(host.querySelector('details a[href$="/menus/Drinks.pdf"]')).not.toBeNull();
    await act(async () => { vi.advanceTimersByTime(999); });
    expect(host.textContent).not.toContain("Blue Light Card");
    expect(host.textContent).toContain("Two bombs for £12");
    expect(host.querySelector('a[href="https://www.northumberland-arms.com/"]')).toBeNull();
    expect(host.querySelector('a[href$="/menus/Drinks.pdf"]')).not.toBeNull();
    await act(async () => { vi.advanceTimersByTime(pairEnds - discountEnds); });
    expect(host.textContent).not.toContain("Two bombs for £12");
    expect(host.querySelector('a[href$="/menus/Drinks.pdf"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});
