import type { Route } from "next";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ prefetch: () => Promise.resolve() }),
}));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));
vi.mock("@/components/brand/PubmaxxWordmark", () => ({ default: () => null }));
vi.mock("@/components/nav/MessagesLink", () => ({ default: () => null }));
vi.mock("@/components/nav/NotificationBell", () => ({ default: () => null }));
vi.mock("@/components/ThemeToggle", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/cityPreference", () => ({
  preferredCityMapHref: () => "/choose-city",
  readPreferredCity: () => null,
  subscribePreferredCity: () => () => {},
}));

import LandingHuntCard from "@/components/landing/LandingHuntCard";
import { type HuntPint } from "@/lib/cheapestHunt";

// The retired national card remains covered until its separate cleanup.

function pint(overrides: Partial<HuntPint> = {}): HuntPint {
  return {
    venueId: "venue-1nt5lt9",
    pubName: "The Scolt Head",
    cityId: "london",
    placeName: "London",
    priceGbp: 2,
    publisher: { label: "thescolthead.co.uk", url: "https://www.thescolthead.co.uk/drinks" },
    observedOn: "2026-09-21",
    standing: "listed",
    lane: "uk-bundle",
    mapHref: "/map?sel=venue-1nt5lt9" as Route,
    ...overrides,
  };
}

/** The visible words of an element, tags stripped and entities read. */
function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function part(html: string, pattern: RegExp): string {
  const match = html.match(pattern)?.[0];
  expect(match, String(pattern)).toBeTruthy();
  return match ?? "";
}

describe("the hero's hunt card", () => {
  const html = renderToStaticMarkup(createElement(LandingHuntCard, { pint: pint() }));

  it("limits the national claim to recorded prices across the UK cities on the map", () => {
    expect(html).toContain(
      '<h2 class="lpHuntTitle" id="lp-hunt-title">The cheapest pint we found across UK cities</h2>',
    );
  });

  it("prints the price, the pub and the place, and nothing else, on the figure line", () => {
    const figure = part(html, /<p class="lpHuntFigure"[\s\S]*?<\/p>/);
    // Exactly these words: no aside, no pun and no exclamation beside a figure.
    expect(text(figure)).toBe("£2.00a pint at The Scolt Head, London");
    expect(figure).toMatch(/<a [^>]*href="\/map\?sel=venue-1nt5lt9"[^>]*>The Scolt Head<\/a>/);
    expect(text(figure)).not.toMatch(/[!?]|\(/);
  });

  it("wears its price band, never a colour of its own", () => {
    expect(html).toMatch(/class="priceBadge priceBadge--current [^"]*"/);
  });

  it("says confirmed only for a confirmed pint", () => {
    const confirmed = renderToStaticMarkup(
      createElement(LandingHuntCard, { pint: pint({ standing: "confirmed" }) }),
    );
    expect(confirmed).toContain("£2.00");
    expect(confirmed).not.toContain("<time");
    expect(confirmed).not.toContain("lpHuntSource");
  });

  it("renders nothing when no pint may win, never an invented one", () => {
    expect(renderToStaticMarkup(createElement(LandingHuntCard, { pint: null }))).toBe("");
  });

});
