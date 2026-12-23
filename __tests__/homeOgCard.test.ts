import { createElement, type ReactNode } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/homeCardFigures.server", () => ({ loadHomeCardFigures: vi.fn() }));
vi.mock("next/og", () => ({
  ImageResponse: class {
    constructor(element: ReactNode, options?: { headers?: HeadersInit }) {
      return new Response(renderToStaticMarkup(element), { headers: options?.headers });
    }
  },
}));

import { MARK_GEOMETRY } from "@/components/brand/PubmaxxMark";
import { metadata as homeMetadata } from "@/app/page";
import { HISTORIC_PUB_COUNT } from "@/lib/historicPubCount";
import { GET as referralGet } from "@/app/r/[code]/route";
import LandingHero from "@/components/landing/LandingHero";
import { loadHomeCardFigures, type HomeCardFigures } from "@/lib/homeCardFigures.server";
import {
  HOME_CARD_EYEBROW,
  HOME_CARD_HERO_ACCENT,
  HOME_CARD_HERO_LEAD,
  HOME_CARD_HERO_TAIL,
  HOME_CARD_SUPPORT,
  HomeOgCard,
  homeCardCoverage,
  renderHomeOgCard,
} from "@/lib/homeOgCard";
import { MARK_POLYGONS, OG_CACHE_HEADERS, Wordmark } from "@/lib/ogBrand";

// A referral link (/r/<code>) 307s to /#referral=…, whose head is the homepage's,
// so an invite preview IS this image. One derived source for the numbers, and the
// header's own wordmark.

const FIGURES: HomeCardFigures = { londonPubs: 1789, ukDrinkPrices: 571797, cities: 12 };

function renderCard(figures: HomeCardFigures | null = FIGURES): string {
  return renderToStaticMarkup(HomeOgCard({ figures }));
}

describe("home card figures are derived, never typed in", () => {
  it.each([
    [FIGURES, ["1,789 London pubs with a pint price", "571,797 UK drink prices", "12 cities"]],
    [{ londonPubs: 20, ukDrinkPrices: 80, cities: 3 }, ["20 London pubs with a pint price", "80 UK drink prices", "3 cities"]],
  ])("prints the figures it loads", async (figures, expected) => {
    vi.mocked(loadHomeCardFigures).mockResolvedValueOnce(figures);
    const response = await renderHomeOgCard();
    const markup = await response.text();
    for (const figure of expected) expect(markup).toContain(figure);
    expect(response.headers.get("cache-control")).toBe(OG_CACHE_HEADERS["cache-control"]);
  });

  it.each([
    ["is incomplete", async () => null],
    ["fails", async () => { throw new Error("EIO: price read failed"); }],
  ])("draws no counts when the read %s, and the card is not held", async (_, read) => {
    vi.mocked(loadHomeCardFigures).mockImplementationOnce(read);
    const response = await renderHomeOgCard();
    const markup = await response.text();
    expect(markup).not.toMatch(/pint price|UK drink prices|cities/);
    expect(markup).toContain(HOME_CARD_HERO_ACCENT);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("home card copy", () => {
  it("keeps the price-aware share card and the Pal-first landing distinct", () => {
    const landing = renderToStaticMarkup(createElement(LandingHero, { socialFriendsLaunchEnabled: true }));
    const hero = `${HOME_CARD_HERO_LEAD} ${HOME_CARD_HERO_TAIL} ${HOME_CARD_HERO_ACCENT}`;
    expect(hero).toBe("What a pint costs, pub by pub.");
    expect(landing).toMatch(/<h1[^>]*>Find cheap pints in London pubs<\/h1>/u);

    expect(HOME_CARD_SUPPORT).toContain("listed prices for pints, coffee, tea and soft drinks");
    expect(HOME_CARD_SUPPORT).toContain(`${HISTORIC_PUB_COUNT} historic pubs`);
    expect(HOME_CARD_SUPPORT).toContain("Plan a crawl and share the route with your mates");
    expect(homeMetadata.description).toBe(HOME_CARD_SUPPORT);
    expect(renderCard()).toContain(HOME_CARD_SUPPORT);
  });

  it("keeps the retired night-OS lines off the card", () => {
    const markup = renderCard();
    expect(markup).not.toContain("worth remembering");
    expect(markup).not.toContain("worth keeping");
    expect(markup).not.toContain("Last train home");
  });

  it("carries no em dash, no exclamation and no banned word", () => {
    // docs/VOICE.md house law, checked on the strings this module owns rather
    // than waiting for the tree-wide sweep to reach a card nobody reads in the
    // app.
    const lines = [
      HOME_CARD_EYEBROW,
      HOME_CARD_HERO_LEAD,
      HOME_CARD_HERO_TAIL,
      HOME_CARD_HERO_ACCENT,
      HOME_CARD_SUPPORT,
      ...homeCardCoverage(FIGURES),
    ];
    for (const line of lines) {
      expect(line).not.toMatch(/[—]|&mdash;|\s–\s/);
      expect(line).not.toContain("!");
      expect(line.toLowerCase()).not.toMatch(
        /\b(experience|discover|elevate|seamless|curated|unleash|empower|vibrant|effortless|robust|leverage|unlock|journey)\b/,
      );
    }
  });
});

describe("home card brand", () => {
  it("draws the site header's wordmark, not a boxed mark", () => {
    const markup = renderToStaticMarkup(Wordmark({}));
    // PUBMA + the doubled hero: the card reads PUBMAXX, the one product
    // name, and never PUBMAXXING.
    expect(markup).toContain("PUBMA");
    expect(markup).not.toContain("ING");
    // Two glyphs, the second tinted coral, and no ember: these are letterforms.
    expect(markup.match(/<svg/g)).toHaveLength(2);
    expect(markup).toContain("#ff5a5f");
    expect(markup).not.toContain("<circle");
    // The retired lockup: a coral rounded square holding an ink-deep X.
    expect(markup).not.toContain("borderRadius");
    expect(markup).not.toContain("border-radius");
    expect(markup).not.toContain("#060607");
  });

  it("cuts every card mark from the master geometry", () => {
    // lib/ogBrand re-declares the polygons because satori cannot import the
    // client component. Re-declared is fine; drifted is not.
    expect(MARK_POLYGONS.thick).toBe(MARK_GEOMETRY.thick);
    expect(MARK_POLYGONS.thinA).toBe(MARK_GEOMETRY.thinA);
    expect(MARK_POLYGONS.thinB).toBe(MARK_GEOMETRY.thinB);
  });

  it("puts the wordmark on the card", () => {
    const markup = renderCard();
    expect(markup).toContain("PUBMA");
    expect(markup).toContain("pubmaxxing.com");
  });
});

describe("the invite path needs no card of its own", () => {
  it.each(["friday-pints", "code with & = # ?"])(
    "lands referral %s on the homepage, whose head names this card",
    async (code) => {
      const response = await referralGet(new Request("https://pubmaxxing.com/r/invite"), {
        params: Promise.resolve({ code }),
      });
      expect(response.status).toBe(307);
      const destination = new URL(response.headers.get("location")!);
      expect(destination.origin).toBe("https://pubmaxxing.com");
      expect(destination.pathname).toBe("/");
      expect(destination.search).toBe("");
      expect(new URLSearchParams(destination.hash.slice(1)).get("referral")).toBe(code);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(homeMetadata.openGraph?.images).toEqual([
        expect.objectContaining({ url: "/api/home-card?v=prices-20261223", width: 1200, height: 630 }),
      ]);
      expect(homeMetadata.twitter?.images).toEqual(["/api/home-card?v=prices-20261223"]);
    },
  );
});
