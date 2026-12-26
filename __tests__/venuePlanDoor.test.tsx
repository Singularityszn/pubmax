// @vitest-environment jsdom

import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: null, handle: null, loading: false, configured: false }),
}));

import VenueActionCard from "@/components/map/inspector/VenueActionCard";
import VenueActionSummary from "@/components/map/inspector/VenueActionSummary";
import VenuePeekPlanDoor from "@/components/map/inspector/VenuePeekPlanDoor";
import { SheetFooterContext } from "@/components/mobile/sheetFooterContext";
import type { CrawlMode, Venue } from "@/lib/venues";
import {
  phoneVenuePlanDoor, linkedPlanPubId,
} from "@/lib/venuePlanDoor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const VENUE_ID = "venue-plan-door";
const OTHER_ID = "venue-other-stop";
const NOW = Date.parse("2026-11-11T20:00:00.000Z");

function venue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: VENUE_ID,
    name: "The Plan Door",
    address: "1 Test Street, London",
    latitude: 51.5,
    longitude: -0.1,
    pintPrice: null,
    ...overrides,
  } as Venue;
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("phoneVenuePlanDoor: the mapping, exactly", () => {
  const base = { isPub: true, venueId: VENUE_ID, canAcceptStop1: true };

  it.each([
    { mode: "suggest" as CrawlMode, builtIds: [] as string[], expected: { kind: "stop-1", label: "Add to plan" } },
    // A suggest-mode leftover is no crawl: the built list is read only in build mode.
    { mode: "suggest" as CrawlMode, builtIds: [OTHER_ID], expected: { kind: "stop-1", label: "Add to plan" } },
    // Build mode with nothing picked is no crawl either.
    { mode: "build" as CrawlMode, builtIds: [], expected: { kind: "stop-1", label: "Add to plan" } },
    { mode: "build" as CrawlMode, builtIds: [OTHER_ID], expected: { kind: "crawl", label: "Add to plan", inCrawl: false } },
    { mode: "build" as CrawlMode, builtIds: [VENUE_ID], expected: { kind: "crawl", label: "In plan", inCrawl: true } },
    { mode: "build" as CrawlMode, builtIds: [OTHER_ID, VENUE_ID], expected: { kind: "crawl", label: "In plan", inCrawl: true } },
  ])("$mode with $builtIds.length built stop(s) -> $expected.label", ({ mode, builtIds, expected }) => {
    expect(phoneVenuePlanDoor({ ...base, mode, builtIds })).toEqual(expected);
  });
});

/**
 * The sheet as PubMap composes it: the action card, its first row built from
 * the one plan door, portalled into the phone sheet's footer (or rendered in
 * place with no footer, as on desktop), over the same mode and built list. The
 * toggle is PubMap's own shape (components/PubMap.tsx, `toggleBuiltStop`): a
 * picked stop puts the map in build mode.
 */
function PhoneSheet({
  initialMode,
  initialBuiltIds,
  onAcceptStop1,
  onToggle,
  onLog = () => {},
  phone = true,
}: {
  initialMode: CrawlMode;
  initialBuiltIds: string[];
  onAcceptStop1: () => boolean;
  onToggle?: (id: string) => void;
  onLog?: () => void;
  phone?: boolean;
}) {
  const [mode, setMode] = useState<CrawlMode>(initialMode);
  const [builtIds, setBuiltIds] = useState<string[]>(initialBuiltIds);
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const toggle = (id: string) => {
    onToggle?.(id);
    setBuiltIds((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]));
    setMode("build");
  };
  const pub = venue();
  const card = createElement(VenueActionCard, {
    venue: pub,
    onLogPrice: onLog,
    summary: createElement(VenueActionSummary, {
      label: "The Plan Door summary",
      price: createElement("span", null, "£4.80"),
      walkMinutes: null,
      planDoor: createElement(VenuePeekPlanDoor, {
        door: phoneVenuePlanDoor({ isPub: true, venueId: pub.id, canAcceptStop1: true, mode, builtIds }),
        venueId: pub.id,
        venueName: pub.name,
        onAcceptStop1,
        onToggleStop: toggle,
      }),
    }),
    currentShareFeedback: null,
  });
  if (!phone) return createElement("div", { className: "mapDrawer right" }, card);
  return createElement(
    "div",
    null,
    createElement("div", { className: "mobileSharedSheetBody" }),
    createElement("div", { className: "mobileSharedSheetFooter", ref: setFooter }),
    footer ? createElement(SheetFooterContext.Provider, { value: footer }, card) : null,
  );
}

function buttons(): HTMLButtonElement[] {
  return Array.from(host.querySelectorAll("button"));
}

function planControls(): HTMLButtonElement[] {
  return buttons().filter((button) =>
    /stop 1|plan stop|add to plan|in plan|crawl|remove/i.test(
      `${button.getAttribute("aria-label") ?? ""} ${button.textContent ?? ""}`,
    ),
  );
}

function peekDoor(): HTMLButtonElement {
  const door = host.querySelector<HTMLButtonElement>(".mobileVenuePeekSummary button");
  if (!door) throw new Error("the peek carries no plan door");
  return door;
}

describe("the phone sheet shows one plan door that follows state", () => {
  it("a crawl in progress: Add to plan adds the pub, In plan takes it off, and the last stop ends the crawl", () => {
    const accept = vi.fn();
    const toggle = vi.fn();
    act(() => root.render(createElement(PhoneSheet, {
      initialMode: "build", initialBuiltIds: [OTHER_ID], onAcceptStop1: accept, onToggle: toggle,
    })));

    // Build mode: ONE plan door on the whole phone sheet, not two or three
    // controls calling the same toggle.
    expect(planControls()).toHaveLength(1);
    expect(peekDoor().textContent).toBe("Add to plan");
    expect(peekDoor().getAttribute("aria-pressed")).toBe("false");

    act(() => peekDoor().click());
    expect(toggle).toHaveBeenLastCalledWith(VENUE_ID);
    expect(peekDoor().textContent).toBe("In plan");
    expect(peekDoor().getAttribute("aria-pressed")).toBe("true");
    expect(planControls()).toHaveLength(1);

    act(() => peekDoor().click());
    expect(peekDoor().textContent).toBe("Add to plan");
    expect(accept).not.toHaveBeenCalled();
  });
});

describe("a UK map pub with a city listing", () => {
  it("offers an unlinked public pub on the map without looking it up as a city listing", async () => {
    const { default: MapPlanAction } = await import("@/components/map/MapPlanAction");
    const pub = { id: "venue-ie-w294962764", name: "The Temple Bar", kind: "pub" as const, lat: 53.34, lng: -6.26, address: "Dublin", curatedVenueId: "" };
    const linkedId = linkedPlanPubId(pub);
    expect(linkedId).toBe(pub.id);
    expect(linkedPlanPubId({ ...pub, unnamed: true })).toBeUndefined();
    expect(linkedPlanPubId({ ...pub, kind: "bar" })).toBeUndefined();
    await act(async () => root.render(createElement(MapPlanAction, { linkedId, onPlan: () => true, pin: true })));
    expect(host.textContent).toContain("Plan a night");
  });

  it("uses the agreed listing and never offers the last pub while a new one loads", async () => {
    const { default: MapPlanAction } = await import("@/components/map/MapPlanAction");
    const detail = await import("@/lib/warmVenueDetail");
    const next = Promise.withResolvers<Awaited<ReturnType<typeof detail.warmVenueDetail>>>();
    const id = "venue-mcr-1i5dod4";
    vi.spyOn(detail, "warmVenueDetail")
      .mockResolvedValueOnce({ status: "found", venue: venue({ id }) })
      .mockReturnValueOnce(next.promise);
    const onPlan = vi.fn(() => true);
    const draw = (linkedId: string) => act(async () => {
      root.render(createElement(MapPlanAction, { linkedId, onPlan }));
    });
    await draw(id);
    expect(host.textContent).toContain("Plan a night");
    act(() => host.querySelector("button")!.click());
    expect(onPlan).toHaveBeenCalledOnce();
    await draw(OTHER_ID);
    expect(host.querySelector("button")).toBeNull();
    await act(async () => {
      next.resolve({ status: "found", venue: venue({ id: OTHER_ID, kind: "bar" }) });
    });
    expect(host.querySelector("button")).toBeNull();
  });
});
