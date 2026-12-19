// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import { PriceEditorHandoff, PriceEditorScope } from "@/components/map/inspector/PriceEditorHandoff";
import VenuePriceEntryPanel from "@/components/map/inspector/VenuePriceEntryPanel";
import { claimPriceDraft } from "@/lib/priceDraftHandoff";
import { priceDraftForSignIn } from "@/lib/priceSignInDraft";
import { trackEvent } from "@/lib/analytics";
import { attachBill } from "./helpers/oneTapBill";

const account = vi.hoisted(() => ({ user: { id: "account-a" } as { id: string } | null, accountRevision: 7, storeRevision: 0 }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => account }));
vi.mock("@/lib/authProviderRevision", async (original) => ({ ...await original<typeof import("@/lib/authProviderRevision")>(), readProviderAccountRevision: () => account.storeRevision }));
const submit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/components/identity/ContributionGateDialog", () => ({
  useContributionGate: () => ({ requestContribution: async (action: (auth: object) => unknown) => action({}), contributionGateDialog: null }),
}));
vi.mock("@/components/map/PriceContributionImpact", () => ({ default: () => null }));
let prices = { byVenueId: new Map(), signalsByVenueId: new Map(), venuePriceStatus: new Map(), loadVenue: vi.fn(), submit, submitting: false } as unknown as CommunityPricesState;
let host: HTMLDivElement;
let root: Root;
let mobile = true;
let open = true;
let venueId = "venue-1";
let category: "beer" | "wine" | "gin" = "wine";
let onLogged = vi.fn();
function renderLayout() {
  const currentOnLogged = onLogged;
  return createElement(PriceEditorHandoff, null, createElement(PriceEditorScope, { venueId: open ? venueId : null, category }), createElement("div", { key: mobile ? "phone" : "desktop" }, createElement(VenuePriceEntryPanel, {
    venueId, venueName: "The Test Arms", communityPrices: prices,
    canSubmitPrice: true, showSignInGate: false, authLoading: false, includeSignals: false, open, laneCategory: category, onLogged: (id: string) => currentOnLogged(id),
  })));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mobile = true; open = true; onLogged = vi.fn(); venueId = "venue-1"; category = "wine"; account.user = { id: "account-a" }; account.accountRevision = 7; account.storeRevision = 0;
  vi.stubGlobal("matchMedia", () => ({ matches: mobile, addEventListener: () => {}, removeEventListener: () => {} }));
  prices = { ...prices, submitting: false, byVenueId: new Map() };
  submit.mockReset(); host = document.body.appendChild(document.createElement("div")); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
it("separates opening a pub from seeing its price editor", async () => {
  let notify: IntersectionObserverCallback | undefined;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) { notify = callback; }
    observe() {}
    disconnect() {}
  });
  vi.mocked(trackEvent).mockClear();
  open = false;
  await act(async () => root.render(renderLayout()));
  expect(trackEvent).toHaveBeenCalledWith("price_submit_viewed", expect.anything());
  expect(notify).toBeUndefined();
  open = true;
  await act(async () => root.render(renderLayout()));
  const visible = (ratio: number) => notify?.([
    { isIntersecting: ratio > 0, intersectionRatio: ratio } as IntersectionObserverEntry,
  ], {} as IntersectionObserver);
  const opens = () => vi.mocked(trackEvent).mock.calls.filter(([event]) => event === "price_submit_opened");
  visible(0);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  visible(1);
  expect(opens()).toHaveLength(0);
  hidden.mockRestore();
  document.dispatchEvent(new Event("visibilitychange"));
  visible(0.5);
  visible(1);
  expect(opens()).toEqual([["price_submit_opened", { category: "wine", source: "pub", step: "editor" }]]);
});

it("keeps the wine price and bill when the layout changes", async () => {
  await act(async () => root.render(renderLayout()));
  const chip = host.querySelector<HTMLButtonElement>(".vpsubQuickChip")!;
  await act(async () => chip.click());
  const price = host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const amount = price.value;
  expect(amount).not.toBe("");
  await attachBill(host);
  expect(host.textContent).toContain("Change the bill");
  mobile = false;
  await act(async () => root.render(renderLayout()));
  expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value).toBe(amount);
  expect(host.textContent).toContain("Change the bill");
  expect(submit).not.toHaveBeenCalled();
});

it("clears a restored beer price and its bill when another account opens the same pub", async () => {
  category = "beer";
  venueId = "venue-uk-n123";
  const next = `/map?sel=${venueId}&contribute=price`;
  claimPriceDraft(priceDraftForSignIn(venueId, category, "5.20", next), next, "account-a");
  const price = () => host.querySelector<HTMLInputElement>(".vpsubInput")?.value;
  await act(async () => root.render(renderLayout()));
  await act(async () => { await new Promise(requestAnimationFrame); });
  expect(price()).toBe("5.20");
  await attachBill(host);
  expect(host.textContent).toContain("Change the bill");

  account.user = { id: "account-a" };
  account.accountRevision++;
  await act(async () => root.render(renderLayout()));
  expect(price()).toBe("5.20");
  expect(host.textContent).toContain("Change the bill");

  account.user = { id: "account-b" };
  account.accountRevision++;
  account.storeRevision++;
  await act(async () => root.render(renderLayout()));
  expect(price()).toBe("");
  expect(host.textContent).not.toContain("Change the bill");
  expect(submit).not.toHaveBeenCalled();
});

it("clears the editor on account, venue, category and explicit exit", async () => {
  for (const boundary of ["account", "sign-out", "venue", "category", "exit"]) {
    await act(async () => root.render(renderLayout()));
    await act(async () => host.querySelector<HTMLButtonElement>(".vpsubQuickChip")!.click());
    expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value).not.toBe("");
    if (boundary === "account") { account.user = { id: "account-b" }; account.accountRevision++; account.storeRevision++; }
    if (boundary === "sign-out") { account.user = null; account.accountRevision++; account.storeRevision++; }
    if (boundary === "venue") venueId = "venue-2";
    if (boundary === "category") category = "gin";
    if (boundary === "exit") open = false;
    await act(async () => root.render(renderLayout()));
    if (boundary === "exit") { open = true; await act(async () => root.render(renderLayout())); }
    if (boundary === "sign-out") { account.user = { id: "account-c" }; account.accountRevision++; account.storeRevision++; await act(async () => root.render(renderLayout())); }
    expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value, boundary).toBe("");
    open = false; await act(async () => root.render(renderLayout())); open = true;
  }
  expect(submit).not.toHaveBeenCalled();
});

it("keeps one pending submission and its bill through resize", async () => {
  let finish!: (value: unknown) => void;
  submit.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(renderLayout()));
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubQuickChip")!.click());
  await attachBill(host);
  const input = host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const amount = input.value;
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubLog")!.click());
  expect(submit).toHaveBeenCalledTimes(1);
  const otherDrink = host.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="false"]')!;
  expect(otherDrink.disabled).toBe(true);
  expect(input.disabled).toBe(true);
  mobile = false; await act(async () => root.render(renderLayout()));
  expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')).toBe(input);
  expect(input.value).toBe(amount);
  expect(host.textContent).toContain("Change the bill");
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubLog")!.click());
  expect(submit).toHaveBeenCalledTimes(1);
  await act(async () => finish({ ok: true, attribution: { status: "credited", handle: "alice" }, price: null }));
  expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')).toBe(input);
  expect(input.value).toBe("");
  expect(host.textContent).not.toContain("Change the bill");
  mobile = true; await act(async () => root.render(renderLayout()));
  expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value ?? "").toBe("");
});

it("does not recover a closed editor when closing and resizing together", async () => {
  await act(async () => root.render(renderLayout()));
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubQuickChip")!.click());
  open = false; mobile = false;
  await act(async () => root.render(renderLayout()));
  open = true; await act(async () => root.render(renderLayout()));
  expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value).toBe("");
});

it("does not let an earlier submission retire a later editor", async () => {
  let finish!: (value: unknown) => void;
  submit.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(renderLayout()));
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubQuickChip")!.click());
  await attachBill(host);
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubLog")!.click());
  open = false; await act(async () => root.render(renderLayout()));
  open = true; await act(async () => root.render(renderLayout()));
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubQuickChip")!.click());
  const input = host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const amount = input.value;
  await act(async () => finish({ ok: true, attribution: { status: "credited", handle: "alice" }, price: null }));
  mobile = false; await act(async () => root.render(renderLayout()));
  expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')).toBe(input);
  expect(input.value).toBe(amount);
});

it("does not carry a wine amount or bill to another drink", async () => {
  await act(async () => root.render(renderLayout()));
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubQuickChip")!.click());
  await attachBill(host);
  const otherDrink = host.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="false"]');
  expect(otherDrink).not.toBeNull();
  await act(async () => otherDrink!.click());
  expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value).toBe("");
  expect(host.textContent).not.toContain("Change the bill");
  expect(submit).not.toHaveBeenCalled();
});


it("keeps a new amount entered after a successful submission", async () => {
  submit.mockResolvedValue({ ok: true, attribution: { status: "credited", handle: "alice" }, price: null });
  await act(async () => root.render(renderLayout()));
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubQuickChip")!.click());
  await attachBill(host);
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubLog")!.click());
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubQuickChip")!.click());
  const input = host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const amount = input.value;
  expect(amount).not.toBe("");
  mobile = false; await act(async () => root.render(renderLayout()));
  expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')).toBe(input);
  expect(input.value).toBe(amount);
});


it("uses the current callback after the parent renders again", async () => {
  submit.mockResolvedValue({ ok: true, attribution: { status: "credited", handle: "alice" }, price: null });
  const original = onLogged;
  await act(async () => root.render(renderLayout()));
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubQuickChip")!.click());
  await attachBill(host);
  const input = host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  onLogged = vi.fn();
  await act(async () => root.render(renderLayout()));
  expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')).toBe(input);
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubLog")!.click());
  expect(original).not.toHaveBeenCalled();
  expect(onLogged).toHaveBeenCalledWith("venue-1");
});


it("updates the mounted editor when submission state changes", async () => {
  await act(async () => root.render(renderLayout()));
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubQuickChip")!.click());
  const input = host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  prices = { ...prices, submitting: true };
  await act(async () => root.render(renderLayout()));
  expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')).toBe(input);
  expect(host.querySelector<HTMLButtonElement>(".vpsubLog")!.disabled).toBe(true);
  prices = { ...prices, submitting: false };
  await act(async () => root.render(renderLayout()));
  expect(host.querySelector<HTMLButtonElement>(".vpsubLog")!.disabled).toBe(false);
});

it("refreshes changed prices while keeping the editor mounted", async () => {
  const wine = { venueId: "venue-1", drinkCategory: "wine" as const, priceGbp: 4, submittedAt: 1, source: "community" as const };
  prices = { ...prices, byVenueId: new Map([["venue-1", [wine]]]) };
  await act(async () => root.render(renderLayout()));
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubQuickChip")!.click());
  const input = host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const amount = input.value;
  prices = { ...prices, byVenueId: new Map([["venue-1", [{ ...wine }]]]) };
  await act(async () => root.render(renderLayout()));
  expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')).toBe(input);
  expect(input.value).toBe(amount);
  prices = { ...prices, byVenueId: new Map([["venue-1", [{ ...wine, priceGbp: 20 }]]]) };
  await act(async () => root.render(renderLayout()));
  await act(async () => host.querySelector<HTMLButtonElement>(".vpsubLog")!.click());
  expect(host.querySelector(".vpsubFar")?.textContent).toContain("£20.00");
  expect(submit).not.toHaveBeenCalled();
});
