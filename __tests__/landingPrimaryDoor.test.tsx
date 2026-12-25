// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }));
const shell = vi.hoisted(() => ({ native: false, handoff: false }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));
vi.mock("@/components/landing/DesktopPourHero", () => ({
  default: () => null,
}));
vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    const rest = { ...props };
    delete rest.fill;
    delete rest.priority;
    delete rest.sizes;
    return createElement("img", rest);
  },
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/nativePlatform", () => ({ isNativeApp: () => shell.native }));
vi.mock("@/lib/nativeFirstRun", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/nativeFirstRun")>(),
  consumeNativeFirstRunHandoff: () => shell.handoff,
}));

import LandingHero from "@/components/landing/LandingHero";
import FirstRunOnboardingGate from "@/components/onboarding/FirstRunOnboardingGate";
import { hasSeenTour } from "@/lib/firstRunTour";

// The primary opens the map. The quiet links are the deliberate nearby request
// and Plan.

let container: HTMLDivElement;
let root: Root | null = null;

async function render(element: ReturnType<typeof createElement>) {
  await act(async () => {
    root?.render(element);
  });
}

function nearHref(): string | null {
  const link = [...container.querySelectorAll("a")].find(
    (anchor) => anchor.textContent === "Cheapest pints near me",
  );
  return link?.getAttribute("href") ?? null;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  window.sessionStorage.clear();
  shell.native = false;
  shell.handoff = false;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("the landing hero's planning and discovery doors", () => {
  it("offers Plan, map and nearby doors without asking for location before a tap", async () => {
    const query = vi.fn().mockResolvedValue({ state: "granted" });
    const getCurrentPosition = vi.fn();
    vi.stubGlobal("navigator", Object.create(navigator, {
      permissions: { value: { query } },
      geolocation: { value: { getCurrentPosition } },
    }));
    await render(createElement(LandingHero, { socialFriendsLaunchEnabled: true }));

    expect(container.querySelector(".screenPrimary a")?.getAttribute("href")).toBe("/map");
    expect(container.querySelector('.screenSecondary a[href="/plan"]')?.textContent).toBe("Plan a night");
    expect(nearHref()).toBe("/near?locate=1");
    expect(query).not.toHaveBeenCalled();
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });
});

describe("the first-run gate", () => {
  async function renderGate() {
    await render(createElement(FirstRunOnboardingGate, { pub: null }));
    await act(async () => {
      await Promise.resolve();
    });
  }

  function tapSkip() {
    const skip = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Skip",
    );
    if (!skip) throw new Error("Skip not found");
    act(() => skip.click());
  }

  it("lets the hero's start mark in, and a web Skip lands where the hero was going", async () => {
    window.history.replaceState(null, "", "/onboarding?start=web");
    await renderGate();

    expect(container.querySelector("h1")?.textContent).toBe("Fancy a\u00a0pint?");
    tapSkip();

    expect(hasSeenTour()).toBe(true);
    expect(router.replace).toHaveBeenCalledWith("/near?locate=1");
  });

  it("keeps the shell's Skip on Tonight", async () => {
    shell.native = true;
    shell.handoff = true;
    window.history.replaceState(null, "", "/onboarding");
    await renderGate();

    expect(container.querySelector("h1")?.textContent).toBe("Fancy a\u00a0pint?");
    tapSkip();

    expect(router.replace).toHaveBeenCalledWith("/tonight");
  });
});
