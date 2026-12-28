// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-nonce": "homepage-identity-nonce" }),
}));
vi.mock("next/font/google", () => ({
  Bricolage_Grotesque: () => ({
    variable: "display",
    style: { fontFamily: "Display, Display Fallback" },
  }),
  Plus_Jakarta_Sans: () => ({
    variable: "body",
    style: { fontFamily: "Body, Body Fallback" },
  }),
  Space_Grotesk: () => ({
    variable: "display",
    style: { fontFamily: "Display, Display Fallback" },
  }),
  Inter: () => ({
    variable: "body",
    style: { fontFamily: "Body, Body Fallback" },
  }),
}));
vi.mock("next/font/local", () => ({ default: () => ({ variable: "mono" }) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ prefetch: () => Promise.resolve() }),
}));
vi.mock("@/components/nav/SiteNav", () => ({
  default: () => null,
  SiteNavActions: () => null,
}));
vi.mock("@/components/landing/DesktopPourHero", () => ({
  default: () => null,
}));
vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");

import Home from "@/app/page";
import { SITE_PRODUCT_DESCRIPTION } from "@/lib/siteProductCopy";

describe("homepage identity", () => {
  it("describes the free web app on its homepage and connects its publisher", async () => {
    const document = new DOMParser().parseFromString(
      renderToStaticMarkup(await Home()),
      "text/html",
    );
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    expect(scripts).toHaveLength(2);
    const graph = Array.from(scripts, (script) => JSON.parse(script.textContent ?? ""));
    for (const node of graph) expect(node["@context"]).toBe("https://schema.org");
    const application = graph.find((node: Record<string, unknown>) => node["@type"] === "WebApplication");
    const page = graph.find((node: Record<string, unknown>) => node["@type"] === "WebPage");
    expect(application).toMatchObject({
      "@id": "https://pubmaxxing.com/#app",
      name: "PUBMAXX",
      url: "https://pubmaxxing.com",
      applicationCategory: "LifestyleApplication",
      isAccessibleForFree: true,
      inLanguage: "en-GB",
      publisher: { "@id": "https://pubmaxxing.com/#organization" },
      offers: { "@type": "Offer", price: 0, priceCurrency: "GBP" },
    });
    expect(application.description).toBe(SITE_PRODUCT_DESCRIPTION);
    expect(application.alternateName).toContain("PubMaxxing");
    expect(application).not.toHaveProperty("aggregateRating");
    expect(application).not.toHaveProperty("review");
    expect(page).toMatchObject({
      "@id": "https://pubmaxxing.com/#webpage",
      isPartOf: { "@id": "https://pubmaxxing.com/#website" },
      mainEntity: { "@id": application["@id"] },
    });
    expect(document.body.textContent).toContain("Free to use.");
  });
});
