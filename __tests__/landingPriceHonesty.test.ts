import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ prefetch: () => Promise.resolve() }),
}));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));
vi.mock("@/components/nav/MessagesLink", () => ({ default: () => null }));
vi.mock("@/components/nav/NotificationBell", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

import LandingFaq from "@/components/landing/LandingFaq";
import LandingPage from "@/components/landing/LandingPage";

const landing = new JSDOM(renderToStaticMarkup(createElement(LandingPage))).window.document;
const copy = landing.body.textContent ?? "";
const faqText = renderToStaticMarkup(createElement(LandingFaq))
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;/g, "'");

describe("landing price honesty", () => {
  it("never says every price is dated or sourced", () => {
    for (const banned of [
      "cheap pints near you, live",
      "no endless listings. just",
      "each dated",
      "dated prices",
      "every one dated",
      "every price has a date",
      "a source and a date",
      "a source and the date",
      "every price names where it came from",
      "each sourced",
      "sourced prices",
    ]) {
      expect(copy.toLowerCase(), banned).not.toContain(banned);
    }
  });

  it("omits promises of visible attribution from the FAQ", () => {
    expect(faqText).not.toContain("Each price names its publisher when recorded, or says one is missing");
    expect(faqText).not.toContain("drinker reports show their date");
    expect(faqText).not.toContain("publisher when recorded");
    expect(landing.querySelector("footer")?.textContent).toContain("Free to use. No pub can pay to rank higher.");
  });

  it("stays out of the marketing register", () => {
    expect(copy.toLowerCase()).not.toMatch(/\b(journey|unlock|seamless|curated|elevate|empower|discover)\b/u);
    expect(copy).not.toContain("!");
    expect(copy.toLowerCase()).not.toMatch(/thousands of|discord|co-founder/u);
  });

  it("keeps selected pubs and their prices out of the landing hero", () => {
    const hero = landing.querySelector(".lpHero");
    expect(hero?.querySelector(".lpPubCard, .lpAnswerCard")).toBeNull();
    expect(hero?.textContent).not.toMatch(/£\d/);
    expect(hero?.querySelector(".screenPrimary a")?.getAttribute("href")).toBe("/plan");
  });
});
