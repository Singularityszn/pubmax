// @vitest-environment jsdom

import { trackEvent } from "@/lib/analytics";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beginAuthAttempt, cancelAuthAttempt, captureAuthCallback, releaseAuthAttempt } from "@/lib/authRedirect";
import { noteGuestTab } from "@/lib/guestPlanProof";
import { claimHeldPrices, heldPriceFor, heldPriceTicket, holdPrice, removeHeldPrice, startHeldPost } from "@/lib/heldPrice";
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

const auth = vi.hoisted(() => ({ current: { user: null, loading: false, configured: true, supabaseAuthState: "signed-out" } as { user: { id: string } | null } & Record<string, unknown> }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => auth.current }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/components/map/PriceContributionImpact", () => ({
  default: () => null,
}));

import { attachBill } from "./helpers/oneTapBill";

import HeldPriceCard from "@/components/map/HeldPriceCard";
import { useHeldPrice } from "@/components/map/useHeldPrice";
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
  const mine = (owner: string | null = "alice") => heldPriceFor("venue-1", "wine", owner)?.priceGbp ?? null;
  const save = () => holdPrice({ venueId: "venue-1", drinkCategory: "wine", priceGbp: 5.2 }, { owner: null })!;
  const signIn = (id: string) => { auth.current = { ...auth.current, user: { id } }; };
  const form = () => createElement(VenuePriceSubmit, { venueId: "venue-1", venueName: "The Test Arms", communityPrices, laneCategory: "wine" });
  const open = async (target = root) => {
    await act(async () => target.render(form()));
    await act(async () => { await new Promise(requestAnimationFrame); });
  };
  const log = (from: ParentNode = container) => from.querySelector<HTMLButtonElement>(".vpsubLog")!;
  const typed = () => container.querySelector<HTMLInputElement>(".vpsubInput")?.value;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    submit.mockReset();
    vi.mocked(trackEvent).mockClear();
    auth.current = { ...auth.current, user: null };
    noteGuestTab(sessionStorage, null, null);
  });

  function start() {
    const attempt = beginAuthAttempt("https://pubmaxxing.com/map", next, {
      persistentStorage: localStorage, tabStorage: sessionStorage, cryptoProvider: crypto, priceDraft: heldPriceTicket(),
    });
    if (!attempt.ok) throw new Error(attempt.message);
    expect(attempt.callbackUrl).not.toContain("5.20");
    return attempt.id;
  }

  async function complete(id: string) {
    const url = `https://pubmaxxing.com${next}&_authCallback=1&_authAttempt=${id}#access_token=a&refresh_token=r`;
    const captured = await captureAuthCallback(url, {
      persistentStorage: localStorage, tabStorage: sessionStorage,
      lockManager: { request: async (_name: string, run: () => void) => run() } as unknown as LockManager,
    });
    const ticket = releaseAuthAttempt(id, localStorage, sessionStorage);
    if (captured?.localAttemptOwned) claimHeldPrices(ticket, "alice");
    captured?.releaseCoordination();
  }

  it("gives the saved price to nobody when the sign-in is cancelled or fails", async () => {
    save();
    const cancelled = start();
    cancelAuthAttempt(localStorage, sessionStorage);
    await complete(cancelled);
    const failed = start();
    releaseAuthAttempt(failed, localStorage, sessionStorage);
    await complete(failed);
    expect([mine(), mine(null)]).toEqual([null, "5.20"]);
  });

  it("gives the saved price to the account whose emailed link opens in another tab", async () => {
    save();
    const id = start();
    window.sessionStorage.clear();
    await complete("a".repeat(32));
    expect(mine()).toBeNull();
    await complete(id);
    expect([mine(), mine(null), mine("bob")]).toEqual(["5.20", null, null]);
  });

  it("does not bring back a price that was removed while the link was on its way", async () => {
    const held = save();
    const id = start();
    removeHeldPrice(held.id);
    await complete(id);
    expect(mine()).toBeNull();
  });

  it("gives the price to nobody because a tab showed it, only when the person taps Sign in on its card", async () => {
    save();
    sessionStorage.clear();
    noteGuestTab(sessionStorage, null, null);
    const Card = () => {
      const held = useHeldPrice("venue-1", "wine");
      return held && createElement(HeldPriceCard, { held, returnTo: next, onRemove: vi.fn() });
    };
    await act(async () => root.render(createElement(Card)));
    expect(container.textContent).toContain("Saved here earlier: £5.20");
    expect(container.textContent).not.toContain("Your price");
    expect(heldPriceTicket()).toBeUndefined();
    const signInToPost = Array.from(container.querySelectorAll("a")).find((link) => link.textContent === "Sign in to post it")!;
    signInToPost.addEventListener("click", (event) => event.preventDefault());
    await act(async () => signInToPost.click());
    expect(heldPriceTicket()).toBeDefined();
    signIn("bob");
    await open();
    expect(typed()).toBe("");
    expect(submit).not.toHaveBeenCalled();
    expect(mine(null)).toBe("5.20");
  });

  it("posts the saved price once: a double tap, a second tab and a reload send nothing more", async () => {
    const held = save();
    claimHeldPrices(heldPriceTicket(), "alice");
    signIn("alice");
    let finish!: (value: unknown) => void;
    submit.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const other = document.body.appendChild(document.createElement("div"));
    const otherRoot = createRoot(other);
    try {
      await open();
      await open(otherRoot);
      expect(typed()).toBe("5.20");
      expect(submit).not.toHaveBeenCalled();
      await act(async () => { log().click(); log().click(); });
      await act(async () => log(other).click());
      expect(other.textContent).toContain("already going up");
      await act(async () => finish({ ok: true, attribution: { status: "credited", handle: "alice" }, price: null }));
      await act(async () => log(other).click());
      expect(other.textContent).toContain("already gone up");
    } finally {
      await act(async () => otherRoot.unmount());
      other.remove();
    }
    expect(submit).toHaveBeenCalledTimes(1);
    expect(startHeldPost(held.id, "alice")).toBe("gone");
    expect(vi.mocked(trackEvent).mock.calls.filter(([event]) => event === "pub_price_posted_after_sign_in")).toHaveLength(1);
    await act(async () => root.unmount());
    root = createRoot(container);
    await open();
    expect(typed()).toBe("");
  });

  it("keeps the price for another try when the post fails", async () => {
    save();
    claimHeldPrices(heldPriceTicket(), "alice");
    signIn("alice");
    submit.mockResolvedValue({ ok: false, error: "No signal.", reason: "offline", unconfirmed: true });
    await open();
    await act(async () => log().click());
    expect(container.querySelector(".heldPriceNote")?.textContent).toContain("may already be up");
    expect(container.querySelector(".heldPriceNote a")?.getAttribute("href")).toBe("/pubs/venue-1");
    expect([typed(), mine()]).toEqual(["5.20", "5.20"]);
    await act(async () => log().click());
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("never posts yesterday's price as today's, and forgets it after 24 hours", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-10T23:50:00Z"));
    try {
      const held = save();
      claimHeldPrices(heldPriceTicket(), "alice");
      vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-11T00:10:00Z"));
      expect(startHeldPost(held.id, "alice")).toBe("old");
      signIn("alice");
      await open();
      expect(typed()).toBe("");
      vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-11T23:50:00Z"));
      expect(mine()).toBeNull();
    } finally {
      vi.mocked(Date.now).mockRestore();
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
    ["receipt-photo", "blocked"], ["receipt-photo", "cancelled"],
    ["pint-photo", "blocked"], ["pint-photo", "cancelled"],
    ["receipt-photo", "failed"], ["pint-photo", "failed"],
  ])("handles %s returning %s without submitting", async (testId, outcome) => {
    shell.native = true;
    const message = outcome === "failed" ? "Selected photo unreadable." : "Enable the camera in Settings.";
    shell.pick.mockResolvedValue({ outcome, message });
    await act(async () => root.render(createElement(VenuePriceSubmit, {
      venueId: "venue-1", venueName: "The Test Arms", communityPrices,
    })));
    if (testId === "pint-photo") await attachBill(container);
    const before = container.querySelector('[role="alert"]')?.textContent ?? "";
    await act(async () => container.querySelector<HTMLButtonElement>(`[data-testid="${testId}"] button`)!.click());
    expect(shell.pick).toHaveBeenCalledWith("pint", "camera");
    expect(container.querySelector('[role="alert"]')?.textContent ?? "").toBe(outcome === "cancelled" ? before : message);
    expect(container.querySelectorAll(".photoChoiceReady")).toHaveLength(testId === "pint-photo" ? 1 : 0);
    expect(submit).not.toHaveBeenCalled();
  });
});
