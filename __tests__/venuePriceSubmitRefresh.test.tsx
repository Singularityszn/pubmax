// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { claimPriceDraft } from "@/lib/priceDraftHandoff";
import { beginAuthAttempt, captureAuthCallback, releaseAuthAttempt } from "@/lib/authRedirect";
import { priceDraftForSignIn, takePriceAfterSignIn } from "@/lib/priceSignInDraft";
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
  const next = "/map?sel=venue-1&drink=wine&contribute=price";
  const read = (userId = "alice") => takePriceAfterSignIn("venue-1", "wine", userId);
  function start() {
    const attempt = beginAuthAttempt("https://pubmaxxing.com/map", next, {
      persistentStorage: localStorage, tabStorage: sessionStorage, cryptoProvider: crypto,
      priceDraft: priceDraftForSignIn("venue-1", "wine", "5.20", next),
    });
    if (!attempt.ok) throw new Error(attempt.message);
    expect(attempt.callbackUrl).not.toContain("5.20");
    return attempt.id;
  }

  async function complete(id: string, target = next) {
    const url = `https://pubmaxxing.com${target}&_authCallback=1&_authAttempt=${id}#access_token=a&refresh_token=r`;
    const captured = await captureAuthCallback(url, {
      persistentStorage: localStorage, tabStorage: sessionStorage,
      lockManager: { request: async (_name: string, run: () => void) => run() } as unknown as LockManager,
    });
    const draft = releaseAuthAttempt(id, localStorage, sessionStorage);
    if (captured?.localAttemptOwned) claimPriceDraft(draft, captured.cleanUrl, "alice");
    captured?.releaseCoordination();
  }

  it("restores a signed-out draft once for review, without submitting it", async () => {
    await complete(start());
    await act(async () => root.render(createElement(VenuePriceSubmit, {
      venueId: "venue-1", venueName: "The Test Arms", communityPrices,
      laneCategory: "wine", restoreSignInPrice: "alice",
    })));
    await act(async () => { await new Promise(requestAnimationFrame); });
    expect(container.querySelector<HTMLInputElement>(".vpsubInput")?.value).toBe("5.20");
    expect(submit).not.toHaveBeenCalled();
    expect(read()).toBeNull();
  });

  it("discards drafts for another account, destination, drink or venue and expired drafts", async () => {
    await complete(start());
    expect(read("bob")).toBeNull();
    await complete(start(), next.replace("venue-1", "venue-2"));
    expect(read()).toBeNull();
    await complete(start());
    expect(takePriceAfterSignIn("venue-1", "beer", "alice")).toBeNull();
    await complete(start());
    expect(takePriceAfterSignIn("venue-2", "wine", "alice")).toBeNull();
    await complete(start());
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 15 * 60_000);
    try {
      expect(read()).toBeNull();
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
});
