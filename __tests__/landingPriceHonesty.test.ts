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

import LandingPage from "@/components/landing/LandingPage";

const landing = new JSDOM(renderToStaticMarkup(createElement(LandingPage))).window.document;
const copy = landing.body.textContent ?? "";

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

});
