// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }));
const shell = vi.hoisted(() => ({ native: false, handoff: false }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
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
import NearOnboardingChip, { NEAR_ONBOARDING_CHIP_LABEL } from "@/components/nearme/NearOnboardingChip";
import FirstRunOnboardingGate from "@/components/onboarding/FirstRunOnboardingGate";
import { hasSeenTour, markTourSeen } from "@/lib/firstRunTour";

// THE FRONT DOOR (docs/rules/components-design-system-and-launch-primitives.md):
// the landing's primary answers in one tap for EVERY visitor (owner decision
// 16 Oct 2026). A first-time visitor is no longer sent through the first-run
// setup first; /near offers it as a chip under the answer, and the setup's
// Skip still lands on the near-me answer.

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

describe("the landing hero's public price door", () => {
  it("offers the sourced pub and nearby link without asking the browser for location", async () => {
    const query = vi.fn().mockResolvedValue({ state: "granted" });
    const getCurrentPosition = vi.fn();
    vi.stubGlobal("navigator", Object.create(navigator, {
      permissions: { value: { query } },
      geolocation: { value: { getCurrentPosition } },
    }));
    await render(createElement(LandingHero, {
      card: {
        id: "venue-anchor", name: "The Anchor", area: "City of London", primaryBorough: "City of London",
        station: { name: "Blackfriars", zone: 1 }, priceGbp: 5, pintName: "a pint of Pravha",
        drinkHref: null, publisher: null, observedOn: null, standing: "none",
        then: { priceGbp: 3, observedOn: "2013-07-14", source: { label: "Archive", url: "https://example.com" } },
        movementLine: null, mapHref: "/map?sel=venue-anchor",
      },
      archive: {},
      rail: [
        { id: "venue-masque-haunt", name: "The Masque Haunt", area: "Islington", primaryBorough: "Islington", priceGbp: 2.99, hasThen: false },
        { id: "venue-next", name: "The Next Pub", area: "City of London", primaryBorough: "City of London", priceGbp: 3.49, hasThen: false },
      ],
    }));

    expect(container.querySelector(".lpPubName a")?.getAttribute("href")).toBe("/map?sel=venue-anchor");
    expect(nearHref()).toBe("/near?locate=1");
    expect(query).not.toHaveBeenCalled();
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  it("answers a first-time visitor in one tap, with no first-run gate in front", async () => {
    await render(createElement(LandingHero, { card: null, archive: {}, rail: [] }));

    expect(nearHref()).toBe("/near?locate=1");
  });

  it("keeps /near for a returning visitor with the seen mark", async () => {
    markTourSeen();
    await render(createElement(LandingHero, { card: null, archive: {}, rail: [] }));

    expect(nearHref()).toBe("/near?locate=1");
  });

  it("does not move when the seen mark is recorded", async () => {
    await render(createElement(LandingHero, { card: null, archive: {}, rail: [] }));
    expect(nearHref()).toBe("/near?locate=1");

    await act(async () => {
      markTourSeen();
    });

    expect(nearHref()).toBe("/near?locate=1");
  });
});

describe("the first-run chip on /near", () => {
  function chipHref(): string | null {
    const link = [...container.querySelectorAll("a")].find(
      (anchor) => anchor.textContent === NEAR_ONBOARDING_CHIP_LABEL,
    );
    return link?.getAttribute("href") ?? null;
  }

  it("offers the first-run setup to a first-time visitor", async () => {
    await render(createElement(NearOnboardingChip));

    expect(chipHref()).toBe("/onboarding?start=web");
  });

  it("is not offered inside the native shell, where the web setup cannot start", async () => {
    shell.native = true;
    await render(createElement(NearOnboardingChip));

    expect(chipHref()).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("is absent for a visitor who already has the seen mark", async () => {
    markTourSeen();
    await render(createElement(NearOnboardingChip));

    expect(chipHref()).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("goes away as soon as the mark is recorded", async () => {
    await render(createElement(NearOnboardingChip));
    expect(chipHref()).toBe("/onboarding?start=web");

    await act(async () => {
      markTourSeen();
    });

    expect(chipHref()).toBeNull();
  });
});

describe("the first-run gate", () => {
  async function renderGate() {
    await render(createElement(FirstRunOnboardingGate, { reviewedAreas: [] }));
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

    expect(container.querySelector("h1")?.textContent).toBe("London is ready.");
    tapSkip();

    expect(hasSeenTour()).toBe(true);
    expect(router.replace).toHaveBeenCalledWith("/near?locate=1");
  });

  it("sends a start-marked visit that already holds the seen mark to the hero's door", async () => {
    markTourSeen();
    window.history.replaceState(null, "", "/onboarding?start=web");
    await renderGate();

    expect(container.querySelector("h1")).toBeNull();
    expect(router.replace).toHaveBeenCalledWith("/near?locate=1");
  });

  it("does not replay the journey on Back after the visitor finished it", async () => {
    window.history.replaceState(null, "", "/onboarding?start=web");
    await renderGate();
    expect(container.querySelector("h1")?.textContent).toBe("London is ready.");
    tapSkip();
    await act(async () => {
      root?.unmount();
    });
    vi.clearAllMocks();
    root = createRoot(container);
    await renderGate();

    expect(container.querySelector("h1")).toBeNull();
    expect(router.replace).toHaveBeenCalledWith("/near?locate=1");
  });

  it("returns a web visit without the start mark home", async () => {
    window.history.replaceState(null, "", "/onboarding");
    await renderGate();

    expect(container.querySelector("h1")).toBeNull();
    expect(router.replace).toHaveBeenCalledWith("/");
    expect(hasSeenTour()).toBe(false);
  });

  it("keeps the shell's Skip on Tonight", async () => {
    shell.native = true;
    shell.handoff = true;
    window.history.replaceState(null, "", "/onboarding");
    await renderGate();

    expect(container.querySelector("h1")?.textContent).toBe("London is ready.");
    tapSkip();

    expect(router.replace).toHaveBeenCalledWith("/tonight");
  });
});
