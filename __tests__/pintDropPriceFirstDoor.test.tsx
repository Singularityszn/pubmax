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
import { readProviderAccountRevision, setProviderIdentity } from "@/lib/authProviderRevision";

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

// The draft hydration, viewport, dictation and Round hooks are lifecycle
// plumbing, not door policy — stub them so the composer renders synchronously.
vi.mock("@/components/map/composer/useVenueDraft", () => ({
  useVenueDraft: () => true,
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
import type { PintDropsState } from "@/components/map/usePintDrops";

vi.mock("@/components/map/inspector/PintDropsList", () => ({ default: () => null }));

const VENUE_ID = "venue-test1";

type StateOverrides = {
  handle?: string;
  accountHandle?: string | null;
  authConfigured?: boolean;
  signedIn?: boolean;
  identityReady?: boolean;
  dropForm?: Partial<{ price: string; drink: string; note: string; era: string; withWho: string }>;
  vibeTags?: string[];
  dropMsg?: PintDropsState["dropMsg"];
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
    pintPhoto: null,
    venuePhoto: null,
    pintInputRef: { current: null },
    venueInputRef: { current: null },
    pickPhoto: () => {},
    removePhoto: () => {},
    resetComposer: () => {},
    submitting: false,
    dropMsg: overrides.dropMsg ?? null,
    ageAsserted: vi.fn(),
    submitDrop: async () => {},
    venueSignals: new Map(),
    venueDropStatus: new Map(),
  } as unknown as PintDropsState;
}

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");
  setProviderIdentity("supabase", "composer-account");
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

async function render(state: PintDropsState): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(
      createElement(PintDropComposer, {
        venueId: VENUE_ID,
        state,
        venueName: "The Test Arms",
      }),
    );
  });
}

function extrasToggle(): HTMLButtonElement {
  const toggle = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent?.includes(SPILL_EXTRAS_TOGGLE_LABEL),
  );
  expect(toggle).toBeTruthy();
  return toggle as HTMLButtonElement;
}

describe("price-first Pint Drop door", () => {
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
  it("records the age assertion after the composer closes with Social disabled", async () => {
    const state = makeState({
      dropMsg: {
        ok: false, text: "Confirm you are 18 or over before contributing.",
        ageRecovery: { accountRevision: readProviderAccountRevision() },
      },
    });
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(VenuePintsTab, {
        venue: { id: VENUE_ID, name: "The Test Arms" } as never,
        tab: "pints", pintDrops: state, drops: [], lastTrainDecision: null,
      }));
    });
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent === "I'm 18 or over");
    expect(button).toBeDefined();
    expect(reveal).toHaveBeenCalledWith({ block: "nearest", behavior: "instant" });
    expect(reveal.mock.contexts).toContain(button);
    await act(async () => button!.click());
    expect(assertion).toHaveBeenCalledWith("/api/identity/adult-assertion", expect.objectContaining({ method: "POST" }), { requiresIdentity: true });
    expect(state.ageAsserted).toHaveBeenCalledOnce();
  });
  it("records the age assertion in the open composer with Social disabled", async () => {
    const state = makeState({
      dropMsg: {
        ok: false,
        text: "Confirm you are 18 or over before contributing.",
        ageRecovery: { accountRevision: readProviderAccountRevision() },
      },
    });
    await render(state);
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Confirm you are 18 or over");
    const button = alert?.querySelector("button");
    expect(button?.textContent).toBe("I'm 18 or over");
    expect(reveal).toHaveBeenCalledWith({ block: "nearest", behavior: "instant" });
    expect(reveal.mock.contexts).toContain(button);
    await act(async () => button!.click());
    expect(assertion).toHaveBeenCalledOnce();
    expect(state.ageAsserted).toHaveBeenCalledOnce();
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

  it("signed out shows the same door with the sign-in gate where submit would be", async () => {
    await render(makeState({ authConfigured: true, signedIn: false }));

    // The same price-first door.
    expect(container.querySelector('[data-testid="spill-price-step"]')).toBeTruthy();

    // No submit button; the gate is the sign-in link, above the extras toggle.
    expect(container.querySelector('button[type="submit"]')).toBeNull();
    const gate = container.querySelector("a.spillSubmitLink");
    expect(gate).toBeTruthy();
    expect(gate!.getAttribute("href")).toContain("/login?mode=signin");
    expect(gate!.getAttribute("href")).toContain(encodeURIComponent(VENUE_ID));
    expect(
      gate!.compareDocumentPosition(extrasToggle()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // And the door says so up front, in words that name the account rule.
    expect(container.textContent).toContain("Sign in to post it under your name.");
  });

  it("keeps the entered price and drink when the reader chooses the sign-in action", async () => {
    localStorage.clear();
    await render(makeState({ authConfigured: true, dropForm: { price: "5.20", drink: "Guinness" } }));
    const gate = container.querySelector<HTMLAnchorElement>("a.spillSubmitLink")!;
    gate.addEventListener("click", (event) => event.preventDefault());
    await act(async () => gate.click());
    const destination = new URL(new URL(gate.href).searchParams.get("from")!, window.location.origin);
    const token = destination.searchParams.get("pintDropReturn");
    expect(token).toBeTruthy();
    expect(takePintDropSignInHandoff(localStorage, VENUE_ID, token)?.form).toMatchObject({ price: "5.20", drink: "Guinness" });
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
});
