import type { Route } from "next";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

import LandingHero from "@/components/landing/LandingHero";
import type { LandingPubCardData } from "@/lib/landingPubCard";

// The one real pub above the fold prints its price and nothing that reads as
// a claim it cannot back: no source, no read date and no earlier price.

const card: LandingPubCardData = {
  id: "venue-test",
  name: "The Blackfriar",
  area: "City of London",
  primaryBorough: "City of London",
  station: { name: "Blackfriars", zone: 1 },
  priceGbp: 6.5,
  pintName: "a pint of Pravha",
  drinkHref: "/drink/pravha" as Route,
  publisher: { label: "pint-prices.com", url: "https://www.pint-prices.com/pub/x" },
  observedOn: "2026-07-03",
  standing: "listed",
  then: {
    priceGbp: 3.6,
    observedOn: "2013-07-14",
    source: { label: "beerintheevening.com", url: "https://www.beerintheevening.com/pubs/x" },
  },
  movementLine: "Up £2.90 in 13 years.",
  mapHref: "/map?sel=venue-test",
};

function render(overrides: Partial<LandingPubCardData> = {}): string {
  return renderToStaticMarkup(
    createElement(LandingHero, { card: { ...card, ...overrides }, rail: [] }),
  );
}

describe("landing answer card copy", () => {
  const html = render();

  it("prints the price and drink without attribution", () => {
    expect(html).toContain("£6.50");
    expect(html).toContain("a pint of Pravha");
    expect(html).not.toMatch(/Listed by <a href="https:\/\/www\.pint-prices\.com\/pub\/x"[^>]*>pint-prices\.com<\/a>, source read 3 July 2026\./);
    expect(html).toContain('href="/map?sel=venue-test"');
  });

  it("omits standing badges from the price summary", () => {
    expect(html).not.toMatch(/<span class="lpStanding" data-standing="listed" title="[^"]+"><span class="lpStandingDot" aria-hidden="true"><\/span>Listed<\/span>/);
    expect(html).not.toMatch(/lpStanding-(green|amber|grey|modelled)/);
    expect(html).not.toContain("Confirmed");
    const none = render({ standing: "none" });
    expect(none).toContain("£6.50");
    expect(none).not.toMatch(/<span class="lpStanding" data-standing="none"[^>]*>[\s\S]*?No price yet<\/span>/);
  });

  it("paints the figure with its price band, red for a £6.50 London pint", () => {
    expect(html).toMatch(/class="priceBadge priceBadge--current priceBand-expensive[^"]*"[^>]*>£6\.50</);
    const cheap = render({ priceGbp: 4.2 });
    expect(cheap).toMatch(/priceBand-cheap[^"]*"[^>]*>£4\.20</);
  });

  it("shows no earlier price even when the card carries one", () => {
    expect(html).not.toContain("Earlier prices");
    expect(html).not.toContain("£3.60");
    expect(html).not.toContain("July 2013");
    expect(html).not.toContain("Up £2.90");
    expect(html).not.toContain("the same pint");
  });

  it("claims nothing it cannot back", () => {
    const hero = html.match(/<section class="screen lpHero"[\s\S]*?<\/section>/)?.[0] ?? html;
    expect(hero).not.toMatch(/data-band=/);
    // The visible words, not the markup: `aria-live` is a polite region, not a claim.
    const words = hero.replace(/<[^>]+>/g, " ");
    expect(words).not.toMatch(/\blive\b|verified/i);
    expect(words).not.toContain("!");
  });

  it("omits missing-publisher and missing-date text", () => {
    const bare = render({ publisher: null, observedOn: null });
    expect(bare).not.toContain("Publisher not recorded, read day not recorded.");
    expect(bare).not.toMatch(/source read \d/);
  });

  it("omits the listing observation date", () => {
    const unread = render({ observedOn: "2026-08-21" });
    expect(unread).not.toContain("source read 21 August 2026.");
  });

});
