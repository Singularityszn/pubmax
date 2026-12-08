// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch: vi.fn() }) }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/components/landing/DesktopPourHero", () => ({
  default: ({ socialFriendsLaunchEnabled }: { socialFriendsLaunchEnabled: boolean }) =>
    createElement("div", { "data-testid": "desktop-pour", "data-social": String(socialFriendsLaunchEnabled) }),
}));

import LandingPage from "@/components/landing/LandingPage";

it("passes the Social launch gate through the landing page to the desktop hero", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(LandingPage, { socialFriendsLaunchEnabled: false })));
    expect(container.querySelector('[data-testid="desktop-pour"]')?.getAttribute("data-social")).toBe("false");
    await act(async () => root.render(createElement(LandingPage, { socialFriendsLaunchEnabled: true })));
    expect(container.querySelector('[data-testid="desktop-pour"]')?.getAttribute("data-social")).toBe("true");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
