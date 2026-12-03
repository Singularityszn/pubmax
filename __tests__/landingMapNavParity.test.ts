// @vitest-environment jsdom

import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const preferredCityState = vi.hoisted(() => ({
  current: null as string | null,
  listeners: new Set<() => void>(),
}));

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: false }),
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) =>
    createElement("a", { href, ...props }, children),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ prefetch: () => Promise.resolve(), push: () => undefined }),
  usePathname: () => "/",
}));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));
vi.mock("@/components/auth/useViewerHandle", () => ({ useViewerHandle: () => null }));
vi.mock("@/components/brand/PubmaxxWordmark", () => ({ default: () => "PUBMAXXING" }));
vi.mock("@/components/nav/MessagesLink", () => ({ default: () => null }));
vi.mock("@/components/nav/NotificationBell", () => ({ default: () => null }));
vi.mock("@/components/pal/PubPalMascot", () => ({ PubPalMascot: () => null }));
vi.mock("@/components/ThemeToggle", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/cityPreference", () => ({
  preferredCityMapHref: () =>
    preferredCityState.current ? `/map/${preferredCityState.current}` : "/map",
  readPreferredCity: () => preferredCityState.current,
  subscribePreferredCity: (listener: () => void) => {
    preferredCityState.listeners.add(listener);
    return () => preferredCityState.listeners.delete(listener);
  },
}));
vi.mock("@/lib/mapWarmup", () => ({
  shouldWarmMapIntent: () => false,
  warmMapRoute: () => undefined,
  warmNavRoute: () => undefined,
}));
vi.mock("@/lib/mobileShell", () => ({ requestMobileSheetDismiss: () => undefined }));
vi.mock("@/lib/softKeyboard", () => ({
  readSoftKeyboardOpen: () => false,
  serverSoftKeyboardOpen: () => false,
  subscribeSoftKeyboard: () => () => {},
}));
vi.mock("@/lib/useFocusTrap", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/useFocusTrap")>(),
  readStrictModalFocusTrap: () => false,
  serverStrictModalFocusTrap: () => false,
  subscribeStrictModalFocusTrap: () => () => {},
}));
vi.mock("@/lib/useSocialFriendsLaunch", () => ({
  useSocialFriendsLaunch: () => true,
  useSocialSurfaceName: () => "Social",
}));

import LandingPage from "@/components/landing/LandingPage";
import MobileTabBar from "@/components/nav/MobileTabBar";
import { defined } from "@/__tests__/helpers/defined";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  preferredCityState.current = null;
  preferredCityState.listeners.clear();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({
      matches: false,
      media: "",
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function renderNavigation(): Promise<void> {
  await act(async () => {
    root.render(
      createElement(
        Fragment,
        null,
        createElement(LandingPage),
        createElement(MobileTabBar),
      ),
    );
  });
}

function serverNavigation(): HTMLDivElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    createElement(
      Fragment,
      null,
      createElement(LandingPage),
      createElement(MobileTabBar),
    ),
  );
  return host;
}

function href(selector: string): string | null {
  return container.querySelector<HTMLAnchorElement>(selector)?.getAttribute("href") ?? null;
}

function linksContaining(text: string): HTMLAnchorElement[] {
  return Array.from(container.querySelectorAll<HTMLAnchorElement>("a")).filter((link) =>
    link.textContent?.includes(text),
  );
}

describe("landing and mobile Map navigation", () => {
  it("starts on London and opens the chosen city in both navigation bars", async () => {
    const server = serverNavigation();
    expect(server.querySelector<HTMLAnchorElement>(".siteNavLinks a[href^='/map']")?.getAttribute("href")).toBe(
      "/map",
    );
    expect(
      server.querySelector<HTMLAnchorElement>(".mobileTabBar [aria-label='Explore']")?.getAttribute("href"),
    ).toBe("/map#explore");

    preferredCityState.current = "glasgow";
    await renderNavigation();

    expect(href(".siteNavLinks a[href^='/map']")).toBe("/map/glasgow");
    expect(href(".mobileTabBar [aria-label='Explore']")).toBe("/map/glasgow#explore");
    expect(href(".lpFooterNav a")).toBe("/map/glasgow");
  });

  it("updates both Map links when the city resolves", async () => {
    await renderNavigation();

    expect(href(".siteNavLinks a[href^='/map']")).toBe("/map");
    expect(href(".mobileTabBar [aria-label='Explore']")).toBe("/map#explore");

    preferredCityState.current = "glasgow";
    await act(async () => {
      for (const listener of [...preferredCityState.listeners]) listener();
    });

    expect(href(".siteNavLinks a[href^='/map']")).toBe("/map/glasgow");
    expect(href(".mobileTabBar [aria-label='Explore']")).toBe("/map/glasgow#explore");
  });

  it("keeps the city chooser reachable from the footer", async () => {
    await renderNavigation();

    const chooser = linksContaining("Pick your city");
    expect(chooser).toHaveLength(1);
    expect(defined(chooser[0]).getAttribute("href")).toBe("/places");
  });
});
