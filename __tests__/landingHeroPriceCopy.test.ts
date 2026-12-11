import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

import LandingHero from "@/components/landing/LandingHero";

describe("the landing hero leaves the pint choice to the visitor", () => {
  const document = new JSDOM(renderToStaticMarkup(
    createElement(LandingHero, { socialFriendsLaunchEnabled: true }),
  )).window.document;
  const hero = document.querySelector(".lpHero");

  it("shows no automatic pub or pint price", () => {
    expect(hero).not.toBeNull();
    expect(hero?.textContent).not.toMatch(/£\d/);
  });

  it("renders the desktop hero in server markup for CSS to select before hydration", () => {
    expect(document.querySelector(".dpHero")).not.toBeNull();
  });

  it("keeps the Plan and map doors in the hero", () => {
    expect(hero?.querySelector(".screenPrimary a")?.getAttribute("href")).toBe("/plan");
    expect(hero?.querySelector('.screenSecondary a[href="/map"]')?.textContent).toBe("Open the map");
    expect(hero?.querySelector('.screenSecondary a[href="/near?locate=1"]')?.textContent)
      .toBe("Cheapest pints near me");
  });
});
