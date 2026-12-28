// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PubOffers } from "@/components/offers/OfferWindow";
import { untimedBranchOffers, untimedDealVenueIds } from "@/lib/branchSpecialOffers";
import { publishedOffers } from "@/lib/publishedOffers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("keeps the quantity price with the participating drinks and closes it at the review boundary", async () => {
  const id = "venue-1dyrfr0";
  const checked = Date.parse("2026-12-27T00:23:58.869Z");
  vi.useFakeTimers();
  vi.setSystemTime(checked + 30 * 86_400_000 - 1000);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    const pub = publishedOffers.find(offer => offer.venueId === id);
    await act(async () => root.render(<PubOffers pub={pub} branch={untimedBranchOffers(id)} />));
    await act(async () => { vi.advanceTimersByTime(1); });
    const list = [...host.querySelectorAll("details")].find((d) =>
      d.querySelector("summary")?.textContent?.startsWith("Any 2 for £6.60"));
    expect(list?.open).toBe(false);
    expect(list?.textContent).toContain("Thatchers Katy");
    expect(list?.textContent).not.toContain("Hooch");
    expect(host.textContent).toContain("Hooch");
    expect(host.textContent).toMatch(/mix/i);
    expect(host.textContent).not.toMatch(/all day|today|on now|add to calendar/i);
    expect(host.querySelector('a[href="https://pintchecker.co.uk/venue/3"]')).not.toBeNull();
    expect(pub).toBeUndefined();
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(host.textContent).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it("uses the current pub after a map move and keeps conflicting Northern Irish prices out", () => {
  expect(untimedDealVenueIds.filter(id => id === "venue-uk-w1565661751")).toEqual(["venue-uk-w1565661751"]);
  expect(untimedBranchOffers("venue-uk-n344675034")).toBeUndefined();
  expect(untimedBranchOffers("venue-uk-w1565661751")?.source).toBe("https://pintchecker.co.uk/venue/1739");
  const belfast = untimedBranchOffers("venue-uk-w475034730");
  expect(JSON.stringify(belfast)).toContain("El Sueño MODA Pineapple Tequila");
  expect(JSON.stringify(belfast)).not.toMatch(/Fireball cinnamon whisky liqueur/i);
  expect(JSON.stringify(untimedBranchOffers("venue-uk-n2964369609"))).not.toMatch(/Fireball cinnamon whisky liqueur/i);
});
