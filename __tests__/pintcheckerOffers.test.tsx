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
  const checked = Date.parse("2026-12-28T13:13:17.964Z");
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

it("keeps new combinations at the checked branch and removes withdrawn offers", () => {
  const central = untimedBranchOffers("venue-uk-n383979033");
  expect(central?.source).toBe("https://pintchecker.co.uk/venue/2245");
  const pair = central?.deals.find((offer) => offer.title === "Any 2 for £6.60");
  expect(pair?.choices).toContain("Angry Orchard · 500ml");
  const shenstone = untimedBranchOffers("venue-uk-w235008006");
  const four = shenstone?.deals.find((offer) => offer.title === "Any 4 for £5");
  expect(four?.choices).toContain("SOURZ Cherry · Single");
  const blaize = untimedBranchOffers("venue-mcr-1i5dod4")?.deals.flatMap((offer) => offer.choices ?? []);
  expect(blaize).toContain("Fireballbomb · Single");
  expect(blaize).not.toContain("Fireball cinnamon whisky liqueur · Single");
  for (const id of ["venue-uk-n3841493266", "venue-uk-n1227482082", "venue-bhm-v9r2gz"]) {
    expect(untimedBranchOffers(id)?.deals.filter((offer) => offer.choices) ?? []).toEqual([]);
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
