// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const submit = vi.hoisted(() => vi.fn());

vi.mock("@/components/identity/ContributionGateDialog", () => ({
  useContributionGate: () => ({
    requestContribution: async (action: (auth: { accessToken: string }) => unknown) => {
      await action({ accessToken: "test-access-token" });
    },
    contributionGateDialog: null,
  }),
}));

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/components/map/PriceContributionImpact", () => ({ default: () => null }));

import { attachBill } from "./helpers/oneTapBill";

import VenuePriceSubmit from "@/components/map/VenuePriceSubmit";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";

const lastBeer = { venueId: "venue-1", drinkCategory: "beer", priceGbp: 5, submittedAt: Date.now() - 60_000, provenance: "community" };

function prices(rows: unknown[]): CommunityPricesState {
  return {
    byVenueId: new Map([["venue-1", rows]]),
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
}

let container: HTMLDivElement;
let root: Root;

async function renderDoor(props: Record<string, unknown> = {}) {
  await act(async () => {
    root.render(createElement(VenuePriceSubmit, {
      venueId: "venue-1",
      venueName: "The Test Arms",
      communityPrices: prices([lastBeer]),
      ...props,
    } as never));
  });
  await attachBill(container);
}

function input(): HTMLInputElement {
  const field = container.querySelector<HTMLInputElement>(".vpsubInput");
  if (!field) throw new Error("price input did not render");
  return field;
}

async function typePrice(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(name: string) {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === name);
  if (!button) throw new Error(`no ${name} button`);
  await act(async () => {
    button.click();
    await Promise.resolve();
  });
}

function farAsk(): HTMLElement | null {
  return Array.from(container.querySelectorAll<HTMLElement>("[role=alert]")).find((el) => /Last price here/.test(el.textContent ?? "")) ?? null;
}

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  submit.mockReset();
  submit.mockResolvedValue({ ok: true, attribution: { status: "credited", handle: "alice" }, price: null });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("a price far from the last price here asks before it saves", () => {
  it.each(["8.00", "2.50"])("asks about £%s against a last price of £5.00 and saves nothing", async (typed) => {
    await renderDoor();
    await typePrice(typed);
    await press("Log it");
    expect(submit).not.toHaveBeenCalled();
    expect(farAsk()?.textContent).toBe(`Last price here was £5.00. Is £${typed} right?Yes, log itFix it`);
  });

  it("does not turn a pasted pound price into euros when logging in Dublin", async () => {
    await renderDoor({ venueId: "venue-ie-w294962764", currency: "EUR" });
    await typePrice("£5.14");
    await press("Log it");
    expect(submit).not.toHaveBeenCalled();
    expect(input().getAttribute("aria-invalid")).toBe("true");
    await typePrice("€5,14");
    await press("Log it");
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.calls[0]![0]).toMatchObject({ priceGbp: "5,14" });
  });

  it("asks on Enter too", async () => {
    await renderDoor();
    await typePrice("8.00");
    await act(async () => {
      input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await Promise.resolve();
    });
    expect(submit).not.toHaveBeenCalled();
    expect(farAsk()).not.toBeNull();
  });

  it("saves the price once after Yes, log it", async () => {
    await renderDoor();
    await typePrice("8.00");
    await press("Log it");
    await press("Yes, log it");
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.calls[0]![0]).toMatchObject({ venueId: "venue-1", drinkCategory: "beer", priceGbp: "8.00" });
  });

  it("frees Log it when the reader switches to a half", async () => {
    await renderDoor();
    await typePrice("8.00");
    await press("Log it");
    await press("Half");
    expect(farAsk()).toBeNull();
    await press("Log it");
    expect(submit).toHaveBeenCalledOnce();
  });

  it("drops the question when the reader types a new price", async () => {
    await renderDoor();
    await typePrice("8.00");
    await press("Log it");
    await typePrice("8.0");
    expect(farAsk()).toBeNull();
  });

  it.each([
    ["a price within 40% of the last one", [lastBeer], "6.50"],
    ["a pub with no last price for the drink", [{ ...lastBeer, drinkCategory: "wine" }], "8.00"],
  ])("saves %s straight away", async (_label, rows, typed) => {
    await renderDoor({ communityPrices: prices(rows) });
    await typePrice(typed);
    await press("Log it");
    expect(farAsk()).toBeNull();
    expect(submit).toHaveBeenCalledOnce();
  });
});
