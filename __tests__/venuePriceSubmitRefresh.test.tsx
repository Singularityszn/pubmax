// @vitest-environment jsdom

import { trackEvent } from "@/lib/analytics";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { claimEmailPriceDraft, stageEmailPriceDraft } from "@/lib/priceDraftHandoff";
import { keepPriceForSignIn, takePriceAfterSignIn } from "@/lib/priceSignInDraft";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const submit = vi.hoisted(() => vi.fn());
const shell = vi.hoisted(() => ({ native: false, pick: vi.fn() }));
vi.mock("@/lib/nativePlatform", () => ({
  isNativeApp: () => shell.native,
  nativePlatform: () => shell.native ? "android" : null,
}));
vi.mock("@/lib/nativeCamera", () => ({ pickNativePhoto: shell.pick }));

vi.mock("@/components/identity/ContributionGateDialog", () => ({
  useContributionGate: () => ({
    requestContribution: async (action: (auth: { accessToken: string }) => unknown) => {
      await action({ accessToken: "test-access-token" });
    },
    contributionGateDialog: null,
  }),
}));

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/components/map/PriceContributionImpact", () => ({
  default: () => null,
}));

import { attachBill } from "./helpers/oneTapBill";

import VenuePriceSubmit from "@/components/map/VenuePriceSubmit";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";

const communityPrices = {
  byVenueId: new Map(),
  signalsByVenueId: new Map(),
  freshestByVenueId: new Map(),
  venuePriceStatus: new Map(),
  loadVenue: vi.fn(),
  submit,
  submitVenueSignal: vi.fn(),
  submitting: false,
  reportPrice: vi.fn(),
  reportedIds: new Set<string>(),
} as unknown as CommunityPricesState;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true;
  shell.native = false;
  shell.pick.mockReset();
  submit.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("Pint Drop sheet refresh", () => {
  it("restores a signed-out draft once for review, without submitting it", async () => {
    keepPriceForSignIn("venue-1", "wine", "5.20");
    await act(async () => root.render(createElement(VenuePriceSubmit, {
      venueId: "venue-1", venueName: "The Test Arms", communityPrices,
      laneCategory: "wine", restoreSignInPrice: true,
    })));
    await act(async () => { await new Promise(requestAnimationFrame); });
    expect(container.querySelector<HTMLInputElement>(".vpsubInput")?.value).toBe("5.20");
    expect(submit).not.toHaveBeenCalled();
    expect(takePriceAfterSignIn("venue-1", "wine")).toBeNull();
  });

  it("restores a price when the email opens in a separate tab", () => {
    keepPriceForSignIn("venue-1", "wine", "5.20");
    stageEmailPriceDraft("email", "/map?sel=venue-1&drink=wine&contribute=price");
    expect(takePriceAfterSignIn("venue-1", "wine")).toBeNull();
    window.sessionStorage.clear();
    claimEmailPriceDraft("unrelated");
    expect(takePriceAfterSignIn("venue-1", "wine")).toBeNull();
    claimEmailPriceDraft("email");
    expect(takePriceAfterSignIn("venue-1", "wine")).toBe("5.20");
    claimEmailPriceDraft("email");
    expect(takePriceAfterSignIn("venue-1", "wine")).toBeNull();
  });

  it("discards drafts for another drink or venue and expired drafts", () => {
    keepPriceForSignIn("venue-1", "wine", "5.20");
    expect(takePriceAfterSignIn("venue-1", "beer")).toBeNull();
    keepPriceForSignIn("venue-1", "wine", "5.20");
    expect(takePriceAfterSignIn("venue-2", "wine")).toBeNull();
    keepPriceForSignIn("venue-1", "wine", "5.20");
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 15 * 60_000);
    try {
      expect(takePriceAfterSignIn("venue-1", "wine")).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it("only offers the recorded pint for beer, never for another drink or an estimate", async () => {
    const render = (replaceEstimate = false) => act(async () => {
      root.render(createElement(VenuePriceSubmit, {
        venueId: "venue-1", venueName: "The Test Arms", communityPrices,
        laneCategory: "alcohol-free", baselinePriceGbp: 6.90, replaceEstimate,
      }));
    });
    await render();
    const chips = () => container.querySelector(".vpsubQuick")?.textContent;
    expect(chips()).not.toContain("6.90");
    expect(chips()).not.toContain("on record");
    const beer = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
      .find((button) => button.textContent === "Beer");
    await act(async () => beer!.click());
    expect(chips()).toContain("£6.90on record");
    await render(true);
    expect(chips()).not.toContain("on record");
  });

  it("notifies the open venue after the price write succeeds", async () => {
    submit.mockResolvedValue({
      ok: true,
      attribution: { status: "credited", handle: "alice" },
      price: null,
    });
    const onLogged = vi.fn();

    await act(async () => {
      root.render(
        createElement(VenuePriceSubmit, {
          venueId: "venue-1",
          venueName: "The Test Arms",
          communityPrices,
          onLogged,
        }),
      );
    });

    expect(container.textContent).not.toContain("Your price is saved");
    expect(container.querySelector(".vpsubStampBlock")).toBeNull();
    expect(submit).not.toHaveBeenCalled();

    const quickPrice = container.querySelector<HTMLButtonElement>(".vpsubQuickChip");
    if (!quickPrice) throw new Error("quick price button did not render");
    await act(async () => {
      quickPrice.click();
    });

    expect(trackEvent).toHaveBeenCalledWith("pub_price_selected");
    expect(trackEvent).not.toHaveBeenCalledWith("pub_price_attempted");
    await attachBill(container);
    const logButton = container.querySelector<HTMLButtonElement>(".vpsubLog");
    if (!logButton) throw new Error("Log it button did not render");
    await act(async () => {
      logButton.click();
      await Promise.resolve();
    });

    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "venue-1" }),
      { accessToken: "test-access-token" },
    );
    expect(trackEvent).toHaveBeenCalledWith("pub_price_attempted");
    expect(onLogged).toHaveBeenCalledTimes(1);
    expect(onLogged).toHaveBeenCalledWith("venue-1");
  });
});

describe("Pint Drop native picker recovery", () => {
  it.each([
    ["receipt-photo-btn", "blocked"], ["receipt-photo-btn", "cancelled"],
    ["pint-photo-btn", "blocked"], ["pint-photo-btn", "cancelled"],
    ["receipt-photo-btn", "failed"], ["pint-photo-btn", "failed"],
  ])("handles %s returning %s without submitting", async (testId, outcome) => {
    shell.native = true;
    const message = outcome === "failed" ? "Selected photo unreadable." : "Enable the camera in Settings.";
    shell.pick.mockResolvedValue({ outcome, message });
    await act(async () => root.render(createElement(VenuePriceSubmit, {
      venueId: "venue-1", venueName: "The Test Arms", communityPrices,
    })));
    if (testId === "pint-photo-btn") await attachBill(container);
    const before = container.querySelector('[role="alert"]')?.textContent ?? "";
    await act(async () => container.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!.click());
    expect(shell.pick).toHaveBeenCalledWith("pint");
    expect(container.querySelector('[role="alert"]')?.textContent ?? "").toBe(outcome === "cancelled" ? before : message);
    expect(container.querySelectorAll(".vpsubPhotoClear")).toHaveLength(testId === "pint-photo-btn" ? 1 : 0);
    expect(submit).not.toHaveBeenCalled();
  });
});
