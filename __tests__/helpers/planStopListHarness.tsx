import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, vi } from "vitest";

import type { DraftStop } from "@/components/plan/PlanComposer";
import PlanStopListView, { type PlanStopListProps as ViewProps } from "@/components/plan/PlanStopList";
import { usePlanPriceAbsence } from "@/components/plan/usePlanPriceAbsence";

export type PlanStopListProps = Omit<ViewProps, "publicPriceAbsent">;

export function PlanStopList(props: PlanStopListProps) {
  const { priceStops, publicPriceAbsent } = usePlanPriceAbsence(props.stops, props.venues, props.zoneIndex ?? null, props.refreshKey);
  return createElement(PlanStopListView, { ...props, stops: priceStops, publicPriceAbsent });
}

/** Mutable mount state; tests may clear it the way the old module lets did. */
export const dom: { host: HTMLDivElement | null; root: Root | null } = { host: null, root: null };

/** Register the fetch stub and the DOM cleanup every suite here shares. */
export function planStopListHooks(): void {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => ({
      ok: true,
      json: async () => ({ presence: Object.fromEntries(new URL(String(input), "http://localhost").searchParams.getAll("venueId").map((id) => [id, "absent"])) }),
    } as Response)));
  });
  afterEach(async () => {
    if (dom.root) await act(async () => dom.root!.unmount());
    dom.root = null;
    dom.host?.remove();
    dom.host = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
}

export const generated: DraftStop = {
  key: 1,
  venueId: "venue-one",
  venueName: "The Windmill",
  reason: "Close to the heart of the area.",
  estimatedPintPricePence: 620,
  priceKind: "listed",
  alternatives: [],
};
export const picked: DraftStop = { key: 2, venueId: "venue-two", venueName: "Holborn Arms", alternatives: [] };
export const third: DraftStop = {
  ...generated,
  key: 3,
  venueId: "venue-three",
  venueName: "The Bread and Roses",
  walkingMinutesFromPrevious: 6,
  walkFromVenueId: "venue-two",
};

export async function mount(overrides: Partial<PlanStopListProps> = {}) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  dom.host = document.createElement("div");
  document.body.append(dom.host);
  dom.root = createRoot(dom.host);
  const props: PlanStopListProps = {
    stops: [generated, picked, third],
    areaName: "Clapham",
    heldVenueId: null,
    measured: new Map(),
    venues: [],
    allowPintPrices: true,
    canAdd: true,
    refreshKey: 0,
    removable: true,
    swapLabel: (_stop, index) => `Swap stop ${index + 1}`,
    swapDisabled: () => true,
    removeLabel: (_stop, index) => `Remove stop ${index + 1}`,
    removeDisabled: () => false,
    onSwap: vi.fn(),
    onRemove: vi.fn(),
    onPick: vi.fn(),
    onReorder: vi.fn(),
    onAdd: vi.fn(),
    ...overrides,
  };
  await act(async () => {
    dom.root!.render(createElement(PlanStopList, props));
  });
  return props;
}

export function cards(): HTMLLIElement[] {
  return [...dom.host!.querySelectorAll<HTMLLIElement>("li.planStop")];
}
