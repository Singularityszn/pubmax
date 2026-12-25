// @vitest-environment jsdom

// The price-first Pint Drop door (activation report D2). The first Pint Drop
// used to sit behind the whole Stories composer — camera step, handle, story,
// era, vibes, visibility — before a price could be entered. The door now opens
// on the price: chips, drink, one Log it action. Everything else waits behind
// one disclosure. Signed out, the SAME door renders and the gate is the
// sign-in link where submit would be. These tests pin the step order and the
// gate; the trust rules (account-bound author, no anonymous authority) are
// pinned by __tests__/pintDropUserFlow.test.ts and are untouched here.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { comparisonDrinkKey } from "@/lib/pubComparison";
import { slimVenueToPin } from "@/lib/slimPins";

const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics", () => ({ trackEvent: track }));
const assertion = vi.hoisted(() => vi.fn());
const reveal = vi.fn();
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: assertion }));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => createElement("a", { href, ...rest }, children),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/map",
  useSearchParams: () => new URLSearchParams(),
}));

// The draft hydration, viewport, dictation and Round hooks are lifecycle
// plumbing, not door policy — stub them so the composer renders synchronously.
vi.mock("@/components/map/composer/useVenueDraft", () => ({
  useVenueDraft: () => ({ draftReady: true, beerReport: false }),
}));
vi.mock("@/components/map/composer/useIsMobileComposer", () => ({
  useIsMobileComposer: () => true,
}));
vi.mock("@/components/map/composer/useSpeechDictation", () => ({
  useSpeechDictation: () => ({
    speechSupported: false,
    listening: false,
    error: "",
    toggleListening: () => {},
  }),
}));
vi.mock("@/components/map/composer/useActiveRound", () => ({
  useActiveRound: () => false,
}));

import PintDropComposer from "@/components/map/PintDropComposer";
import VenuePintsTab from "@/components/map/inspector/VenuePintsTab";
import { SPILL_EXTRAS_TOGGLE_LABEL, SPILL_LOG_ACTION_LABEL } from "@/lib/spill";
import { DROP_READ_UNAVAILABLE_LINE } from "@/lib/firstDropNudge";
import { PRICE_PENDING_LINE } from "@/lib/venuePriceLane";
import { takePintDropSignInHandoff } from "@/lib/pintDropDraft";
import { accountClaimReturnToFromUrl } from "@/lib/accountClaimReturnTo";
import { heldPriceFor } from "@/lib/heldPrice";
import type { PintDropsState } from "@/components/map/usePintDrops";

vi.mock("@/components/auth/authContext", () => ({ useAuth: () => ({ user: null, loading: false, configured: true, supabaseAuthState: "signed-out" }) }));
vi.mock("@/components/map/inspector/PintDropsList", () => ({ default: () => null }));

const VENUE_ID = "venue-test1";

type StateOverrides = {
  handle?: string;
  accountHandle?: string | null;
  authConfigured?: boolean;
  signedIn?: boolean;
  identityReady?: boolean;
  dropForm?: Partial<{ price: string; drink: string; note: string; era: string; withWho: string; measure: string; measureLabel: string }>;
  vibeTags?: string[];
  dropMsg?: PintDropsState["dropMsg"];
  submitDrop?: PintDropsState["submitDrop"];
  venueSignals?: PintDropsState["venueSignals"];
};

function makeState(overrides: StateOverrides = {}): PintDropsState {
  return {
    handle: overrides.handle ?? "",
    setHandle: () => {},
    accountHandle: overrides.accountHandle ?? null,
    authConfigured: overrides.authConfigured ?? false,
    signedIn: overrides.signedIn ?? false,
    identityReady: overrides.identityReady ?? true,
    dropForm: {
      price: "",
      drink: "",
      note: "",
      era: "",
      withWho: "",
      ...overrides.dropForm,
    },
    setDropForm: () => {},
    vibeTags: overrides.vibeTags ?? [],
    setVibeTags: () => {},
    toggleVibeTag: () => {},
    visibility: "public",
    setVisibility: () => {},
    setDropMsg: () => {},
    pintPhoto: null,
    venuePhoto: null,
    pintInputRef: { current: null },
    venueInputRef: { current: null },
    pickPhoto: () => {},
    removePhoto: () => {},
    resetComposer: () => {},
    submitting: false,
    dropMsg: overrides.dropMsg ?? null,
    resendOf: () => null,
    submitDrop: overrides.submitDrop ?? (async () => {}),
    venueSignals: overrides.venueSignals ?? new Map(),
    venueDropStatus: new Map(),
  } as unknown as PintDropsState;
}

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");
  setProviderIdentity("supabase", "composer-account");
  track.mockClear();
  assertion.mockReset();
  assertion.mockResolvedValue(new Response("{}", { status: 200 }));
  reveal.mockReset();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: reveal });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container.remove();
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function render(state: PintDropsState, recordedPintGbp: number | null = null): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(
      createElement(PintDropComposer, {
        venueId: VENUE_ID,
        state,
        venueName: "The Test Arms",
        recordedPintGbp,
      }),
    );
  });
}

function extrasToggle(label = SPILL_EXTRAS_TOGGLE_LABEL): HTMLButtonElement {
  const toggle = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent?.includes(label),
  );
  expect(toggle).toBeTruthy();
  return toggle as HTMLButtonElement;
}

describe("price-first Pint Drop door", () => {
  it("reads the selected Leeds pub's catalogue on demand even on the default map", async () => {
    const venue = slimVenueToPin({
      id: "venue-lds-102of38", name: "The Midnight Bell", lat: 53.7917, lng: -1.5518,
      borough: "Leeds", cheapestPrice: 6.9, cheapestPint: "Guinness",
    });
    const pint = { category: "beer", drinkLabel: "Guinness", serving: "pint" } as const;
    const read = vi.fn(async () => Response.json({
      status: "ready", coverage: "ready", venues: [{ id: venue.id }],
      drinks: [{ ...pint, key: comparisonDrinkKey(pint) }],
    }));
    vi.stubGlobal("fetch", read);
    root = createRoot(container);
    await act(async () => root!.render(createElement(VenuePintsTab, {
      venue, isLondon: true, tab: "pints", pintDrops: makeState(), drops: [], lastTrainDecision: null,
    })));
    expect(read).not.toHaveBeenCalled();
    const comparison = container.querySelector<HTMLDetailsElement>("details.nearbyPints");
    expect(comparison).not.toBeNull();
    await act(async () => {
      comparison!.open = true;
      comparison!.dispatchEvent(new Event("toggle"));
    });
    expect(read).toHaveBeenCalledWith(`/api/pub-comparison?venues=${venue.id}`, expect.anything());
    expect(comparison!.querySelector('option[value="Guinness"]')).not.toBeNull();
  });

  it("waits for the pub's own reports before showing the empty state", async () => {
    const state = makeState();
    root = createRoot(container);
    for (const status of ["idle", "unavailable", "ready"] as const) {
      state.venueDropStatus.set(VENUE_ID, status);
      await act(async () => root!.render(createElement(VenuePintsTab, {
        venue: { id: VENUE_ID, name: "The Test Arms", cheapestPrice: null } as never,
        tab: "pints", pintDrops: state, drops: [], lastTrainDecision: null,
      })));
      const reports = container.querySelector(".pintDrops")!;
      const history = container.querySelector(".venuePriceStory")!;
      if (status === "ready") {
        expect(reports.textContent).toMatch(/no (?:prices logged|pint drops)/i);
        expect(history.textContent).toMatch(/no prices on record/i);
      } else {
        for (const panel of [history, reports]) {
          expect(panel.querySelector('[role="status"]')?.textContent).toBe(
            status === "idle" ? PRICE_PENDING_LINE : DROP_READ_UNAVAILABLE_LINE,
          );
        }
        expect(container.textContent).not.toMatch(/no (?:prices on record|prices logged|pint drops)/i);
      }
      expect(reports.querySelector("button")).not.toBeNull();
    }
  });
  it.each(["listed", "reported"] as const)("keeps a known %s price during unfinished reads", async (kind) => {
    const state = makeState();
    root = createRoot(container);
    for (const status of ["idle", "unavailable", "ready"] as const) {
      state.venueDropStatus.set(VENUE_ID, status);
      await act(async () => root!.render(createElement(VenuePintsTab, {
        venue: {
          id: VENUE_ID, name: "The Test Arms", cheapestPrice: kind === "listed" ? 4.5 : null,
          hasRecordedPrice: kind === "listed",
          cheapestPint: "Guinness", curation: {},
        } as never,
        tab: "pints", pintDrops: state,
        drops: kind === "listed" ? [] : [{
          id: "saved-price", venueId: VENUE_ID, priceGbp: 4.5, drink: "Guinness",
          createdAt: "2026-10-14T12:00:00Z", provenance: "contributor",
        } as never],
        lastTrainDecision: null,
      })));
      const history = container.querySelector(".venuePriceStory")!;
      expect(history.textContent).toContain("£4.50");
      expect(history.querySelector('[role="status"]')).toBeNull();
      expect(container.textContent).not.toMatch(/no (?:prices on record|prices logged)/i);
    }
  });
  it.each(["idle", "unavailable"] as const)("does not infer price absence from unpriced reports while %s", async (status) => {
    const state = makeState();
    state.venueDropStatus.set(VENUE_ID, status);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(VenuePintsTab, {
        venue: { id: VENUE_ID, name: "The Test Arms", cheapestPrice: null } as never,
        tab: "pints", pintDrops: state,
        drops: [{ id: "story", venueId: VENUE_ID, priceGbp: null, provenance: "contributor" } as never],
        lastTrainDecision: null,
      }));
    });
    expect(container.querySelector('.venuePriceStory [role="status"]')?.textContent).toBe(
      status === "idle" ? PRICE_PENDING_LINE : DROP_READ_UNAVAILABLE_LINE,
    );
    expect(container.textContent).not.toMatch(/no prices on record/i);
  });
  it("opens on the price step, with the photo and story behind the disclosure", async () => {
    await render(makeState());

    const priceStep = container.querySelector('[data-testid="spill-price-step"]');
    expect(priceStep).toBeTruthy();
    expect(container.querySelector('[aria-label="Quick-add price"]')).toBeTruthy();

    // The measure IS part of the price question, so it rides the price step
    // (battle test D04): a half that cannot be said is a half that ends up in
    // the pint lane. Asserted by name here rather than by role, because the
    // control below is also a radiogroup and the two mean opposite things.
    expect(container.querySelector(".measureChips")).toBeTruthy();

    // Nothing optional renders before the first tap — no camera step, no
    // story, no vibes, no visibility control.
    expect(container.querySelector('[data-testid="spill-camera-step"]')).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.querySelector('[aria-label="Visibility"]')).toBeNull();

    // The price step sits before the extras toggle in document order.
    const toggle = extrasToggle();
    expect(
      priceStep!.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("reveals the camera step, story and visibility only after the disclosure", async () => {
    await render(makeState());

    await act(async () => {
      extrasToggle().click();
    });

    expect(extrasToggle().getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector('[data-testid="spill-camera-step"]')).toBeTruthy();
    expect(container.querySelector("textarea")).toBeTruthy();
    expect(container.querySelector('[role="radiogroup"]')).toBeTruthy();
  });

  it("signed out logs the price on this device first, then offers sign-in once", async () => {
    localStorage.clear();
    const submitDrop = vi.fn();
    await render(makeState({ authConfigured: true, submitDrop, dropForm: { price: "4.80", drink: "Guinness", measure: "pint", measureLabel: "" } }));
    expect(container.querySelector("a.spillSubmitLink")).toBeNull();
    const button = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(button.textContent).toContain(SPILL_LOG_ACTION_LABEL);
    await act(async () => button.click());
    expect(submitDrop).not.toHaveBeenCalled();
    expect(heldPriceFor(VENUE_ID, "beer", null)).toMatchObject({ priceGbp: "4.80", serving: { drink: "Guinness" } });
    const card = container.querySelector(".heldPriceCard")!;
    expect(card.textContent).toContain("It isn’t on this pub’s page yet.");
    expect(document.activeElement?.textContent).toContain("Your price £4.80");
    const press = (name: string) => act(async () => Array.from(container.querySelectorAll("button")).find((item) => item.textContent === name)!.click());
    await press("Not now");
    expect(container.querySelector(".heldPriceCard")?.textContent).not.toContain("Not now");
    expect(document.activeElement?.className).toBe("heldPriceCardPrice");
    await press("Remove");
    expect(container.querySelector(".heldPriceCard")).toBeNull();
    expect(heldPriceFor(VENUE_ID, "beer", null)).toBeNull();
  });

  it("counts one deliberate price edit and ignores the seed", async () => {
    await render(makeState({ authConfigured: true, dropForm: { price: "5.20" } }));
    expect(track).not.toHaveBeenCalledWith("pint_drop_price_selected");
    const chip = container.querySelector<HTMLButtonElement>(".priceChip")!;
    await act(async () => { chip.click(); chip.click(); });
    expect(track.mock.calls.filter(([event]) => event === "pint_drop_price_selected")).toEqual([["pint_drop_price_selected"]]);
  });

  it("keeps the entered price and drink when the reader chooses the sign-in action", async () => {
    localStorage.clear();
    await render(makeState({ authConfigured: true, dropForm: { price: "5.20", drink: "Guinness", measure: "pint", measureLabel: "" } }));
    expect(container.textContent).toContain("Add a bill or photo after you sign in.");
    await act(async () => extrasToggle("Add a story").click());
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(container.querySelector("textarea")).toBeTruthy();
    await act(async () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    const gate = Array.from(container.querySelectorAll("a")).find((link) => link.textContent === "Sign in")!;
    gate.addEventListener("click", (event) => event.preventDefault());
    await act(async () => gate.click());
    expect(track).toHaveBeenCalledWith("pint_drop_price_sign_in_clicked");
    const destination = new URL(new URL(gate.href).searchParams.get("from")!, window.location.origin);
    const token = destination.searchParams.get("pintDropReturn");
    expect(token).toBeTruthy();
    expect(takePintDropSignInHandoff(localStorage, VENUE_ID, token)?.form).toMatchObject({ price: "5.20", drink: "Guinness" });
  });

  it("offers handle setup after a signed-in reader enters a price", async () => {
    await render(makeState({ authConfigured: true, signedIn: true, dropForm: { price: "5.20" } }));
    expect(container.querySelector('[data-testid="spill-price-step"]')).toBeTruthy();
    const link = container.querySelector<HTMLAnchorElement>("a.spillSubmitLink");
    expect(link?.textContent).toBe("Choose a handle to post");
    expect(accountClaimReturnToFromUrl(new URL(link!.getAttribute("href")!, window.location.origin).href))
      .toBe(`/map?sel=${VENUE_ID}&log=1&price=5.20`);
  });

  it("signed in posts under the account handle with one Log it action and no handle input", async () => {
    await render(
      makeState({
        authConfigured: true,
        signedIn: true,
        identityReady: true,
        accountHandle: "karan",
        dropForm: { price: "4.50" },
      }),
    );

    const submit = container.querySelector('button[type="submit"]');
    expect(submit).toBeTruthy();
    expect(submit!.textContent).toContain(SPILL_LOG_ACTION_LABEL);
    expect(submit!.hasAttribute("disabled")).toBe(false);

    // The account handle is shown, never edited: no handle input anywhere.
    expect(container.textContent).toContain("@karan");
    const handleInput = Array.from(container.querySelectorAll("input")).find(
      (input) => input.placeholder === "@thirsty_ted",
    );
    expect(handleInput).toBeUndefined();
  });

  it("disables Log it until the Pint Drop has a price or story", async () => {
    await render(
      makeState({
        authConfigured: true,
        signedIn: true,
        identityReady: true,
        accountHandle: "karan",
      }),
    );

    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  });

  it("keyless demo keeps the typed handle reachable in the compact door", async () => {
    await render(makeState({ authConfigured: false }));

    const handleInput = Array.from(container.querySelectorAll("input")).find(
      (input) => input.placeholder === "@thirsty_ted",
    );
    expect(handleInput).toBeTruthy();
    // Reachable without opening the extras: it precedes the toggle.
    expect(
      handleInput!.compareDocumentPosition(extrasToggle()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("re-opens the extras when a recovered draft already carries a story", async () => {
    await render(makeState({ dropForm: { note: "Best pour in Zone 3" } }));

    expect(extrasToggle().getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("textarea")).toBeTruthy();
  });

  it.each([
    ["the pub's recorded pint", 5, new Map()],
    ["one drinker's report", null, new Map([[VENUE_ID, { provisionalContributorPrice: 5 }]])],
  ])("asks before a pint far from %s posts, and posts once after Yes", async (_label, recordedPintGbp, venueSignals) => {
    const submitDrop = vi.fn((event: Event) => event.preventDefault());
    await render(makeState({
      authConfigured: true,
      signedIn: true,
      accountHandle: "karan",
      dropForm: { price: "8.00", measure: "pint" },
      submitDrop: submitDrop as unknown as PintDropsState["submitDrop"],
      venueSignals: venueSignals as unknown as PintDropsState["venueSignals"],
    }), recordedPintGbp);
    const press = async (name: string) => act(async () => {
      Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.trim() === name)!.click();
    });

    await press(SPILL_LOG_ACTION_LABEL);
    expect(submitDrop).not.toHaveBeenCalled();
    expect(container.querySelector("[role=alert]")?.textContent).toBe("Last price here was £5.00. Is £8.00 right?Yes, log itFix it");
    expect(document.activeElement?.textContent).toBe("Fix it");

    await press("Yes, log it");
    expect(submitDrop).toHaveBeenCalledOnce();
  });
});
