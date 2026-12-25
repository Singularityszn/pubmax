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

import { metadata as homeMetadata } from "@/app/page";
import { HISTORIC_PUB_COUNT } from "@/lib/historicPubCount";
import { GET as referralGet } from "@/app/r/[code]/route";
import LandingHero from "@/components/landing/LandingHero";
import { loadHomeCardFigures, type HomeCardFigures } from "@/lib/homeCardFigures.server";
import {
  HOME_CARD_HERO_ACCENT,
  HOME_CARD_HERO_LEAD,
  HOME_CARD_HERO_TAIL,
  HOME_CARD_SUPPORT,
  HomeOgCard,
  renderHomeOgCard,
} from "@/lib/homeOgCard";

// A referral link (/r/<code>) 307s to /#referral=…, whose head is the homepage's,
// so an invite preview IS this image. One derived source for the numbers, and the
// header's own wordmark.

const FIGURES: HomeCardFigures = { londonPubs: 1789, ukDrinkPrices: 571797, cities: 12 };

function renderCard(figures: HomeCardFigures | null = FIGURES): string {
  return renderToStaticMarkup(HomeOgCard({ figures }));
}

describe("home card figures are derived, never typed in", () => {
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
