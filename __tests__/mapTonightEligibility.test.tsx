// @vitest-environment jsdom

import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TonightLane from "@/components/map/TonightLane";
import { tonightPubListingCount } from "@/lib/tonightOutListings";
import type { WhatsOnRow } from "@/lib/whatsOn";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const NOW = Date.parse("2026-10-24T12:00:00.000Z");
let container: HTMLDivElement;
let root: Root;

function listing(id: string, changes: Partial<WhatsOnRow> = {}): WhatsOnRow {
  return {
    id, venueId: "venue-test-arms", placeName: "The Test Arms", kind: "quiz",
    title: "Fresh quiz", startsAt: "2026-10-24T19:00:00.000Z",
    observedAt: "2026-10-24T08:00:00.000Z", confidence: "listed",
    source: { label: "The Test Arms", url: "https://example.com/quiz" }, ...changes,
  };
}

function rawRows(): WhatsOnRow[] {
  return [
    ...Array.from({ length: 37 }, (_, index) => listing(`theatre-${index}`, { venueId: undefined, title: `Theatre ${index}` })),
    listing("old-quiz", { title: "Old quiz", observedAt: "2026-10-07T08:00:00.000Z" }),
    listing("old-music", { title: "Old music", kind: "music", observedAt: "2026-10-07T08:00:00.000Z" }),
  ];
}

function render(rows: WhatsOnRow[], pins = 0, open?: boolean, options: Partial<ComponentProps<typeof TonightLane>> = {}) {
  act(() => root.render(createElement(TonightLane, {
    rows, status: "ready", onRetry: vi.fn(), onSelectVenue: vi.fn(),
    overlayCount: pins, onToggleOverlay: vi.fn(), open, ...options,
  })));
}

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("map Tonight pub eligibility", () => {
  it("moves a started event below upcoming events at its start time", () => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T16:59:30Z"));
    const common = { kind: "music" as const, observedAt: "2026-12-12T12:00:00Z" };
    const first = listing("first", { ...common, title: "First", startsAt: "2026-12-12T17:00:00Z", endsAt: "2026-12-12T20:00:00Z" });
    const second = listing("second", { ...common, title: "Second", startsAt: "2026-12-12T18:00:00Z", endsAt: "2026-12-12T21:00:00Z" });
    render([first, second], 0, true);
    const titles = () => [...container.querySelectorAll(".tonightLaneCard")].map((card) => card.textContent);
    expect(titles()).toEqual([expect.stringContaining("First"), expect.stringContaining("Second")]);
    act(() => vi.advanceTimersByTime(30_000));
    expect(titles()).toEqual([expect.stringContaining("Second"), expect.stringContaining("First")]);

    // Listings that land just after a start do not wait for the next minute.
    render([], 0, true);
    act(() => vi.setSystemTime(new Date("2026-12-12T18:00:01Z")));
    const third = listing("third", { ...common, title: "Third", startsAt: "2026-12-12T19:00:00Z", endsAt: "2026-12-12T22:00:00Z" });
    render([second, third], 0, true);
    act(() => vi.advanceTimersByTime(1));
    expect(titles()).toEqual([expect.stringContaining("Third"), expect.stringContaining("Second")]);
  });
  it.each([0, 7])("offers a retry for failed listings with %i overlay pins", (pins) => {
    const retry = vi.fn();
    render([], pins, true, { status: "error", onRetry: retry });
    expect(container.textContent).toContain("We couldn't check tonight’s list.");
    expect(container.textContent).not.toContain("Nothing listed");
    const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Retry");
    expect(button).toBeDefined();
    act(() => button!.click());
    expect(retry).toHaveBeenCalledOnce();
    if (pins) expect(container.textContent).toContain("Pins");
  });

  it("hides 39 raw rows when no pub listing is eligible", () => {
    const rows = rawRows();
    expect(rows).toHaveLength(39);
    expect(tonightPubListingCount(rows, NOW)).toBe(0);
    render(rows);
    expect(container.textContent).toBe("");
  });

  it("keeps seven Pins separate from zero eligible pub listings", () => {
    render(rawRows(), 7);
    expect(container.querySelector('[data-testid="tonight-lane-chip"]')).toBeNull();
    expect(container.textContent).toContain("Pins");
    expect(container.textContent).toContain("7");
    expect(container.textContent).not.toContain("39");
  });

  it("explains an empty open lane while keeping the Pins action", () => {
    render(rawRows(), 7, true);
    expect(container.querySelector('[role="status"]')?.textContent)
      .toContain("Nothing listed on tonight near you right now.");
    expect(container.querySelectorAll(".tonightLaneCard")).toHaveLength(0);
    expect(container.textContent).toContain("Pins");
    expect(container.textContent).toContain("7");
  });

  it("counts fresh pub listings once and opens only eligible cards and facets", () => {
    const fresh = listing("fresh", { source: { label: "Quiz Listings Weekly", url: "https://example.com/quiz" } });
    const rows = [...rawRows(), fresh, { ...fresh, id: "duplicate" }];
    expect(tonightPubListingCount(rows, NOW)).toBe(1);
    render(rows);
    const chip = container.querySelector<HTMLButtonElement>('[data-testid="tonight-lane-chip"]');
    expect(chip?.textContent).toContain("Pub listings tonight · 1");
    expect(chip?.textContent).not.toMatch(/via What's-on|Checked/);
    act(() => chip!.click());
    expect(container.querySelectorAll(".tonightLaneCard")).toHaveLength(1);
    expect(container.textContent).toContain("Fresh quiz");
    expect(container.textContent).not.toMatch(/Quiz Listings Weekly|via What's-on|Checked/);
    expect(container.textContent).not.toContain("Old quiz");
    expect(container.textContent).not.toContain("Old music");
    expect(container.textContent).not.toContain("Theatre");
    expect(container.querySelector('[data-kind="music"]')).toBeNull();
  });

  it("credits a pub-matched Ticketmaster gig outside the card's tap target", () => {
    const gig = listing("gig", {
      kind: "music", title: "Late gig",
      source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/late-gig/event/1" },
    });
    render([gig], 0, true);
    const card = container.querySelector(".tonightLaneCard");
    const credit = card?.querySelector<HTMLAnchorElement>("a.outSourceCredit");
    expect(credit?.textContent).toBe("via Ticketmaster");
    expect(credit?.href).toBe("https://www.ticketmaster.co.uk/late-gig/event/1");
    expect(card?.querySelector(".tonightLaneCardTap a")).toBeNull();
  });

  describe.each(["map", "sheet"] as const)("%s category recovery", (variant) => {
    it.each([0, 7])("keeps retry uncertainty with %i overlay pins", (pins) => {
      const retry = () => render([], pins, true, { variant, status: "idle", initialKind: "music" });
      render([], pins, true, { variant, status: "error", onRetry: retry, initialKind: "music" });
      const button = Array.from(container.querySelectorAll("button"))
        .find((item) => item.textContent === "Retry");
      act(() => button!.click());
      expect(container.textContent).toContain("Checking tonight");
      expect(container.textContent).not.toContain("Nothing listed");
      if (pins) expect(container.textContent).toContain("Pins");
      render([listing("fresh")], pins, true, { variant, status: "ready" });
      clearCategory();
      expect(container.textContent).toContain("Fresh quiz");
    });

    it("confirms an empty sheet only after the read answers", () => {
      render([], 0, true, { variant, status: "idle" });
      expect(container.textContent).toContain("Checking tonight");
      expect(container.textContent).not.toContain("Nothing listed");
      render([], 0, true, { variant, status: "empty" });
      if (variant === "sheet") expect(container.textContent).toContain("Nothing listed");
      else expect(container.textContent).toBe("");
    });

    function clearCategory() {
      const all = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
        .find((button) => button.textContent === "All");
      expect(all).toBeDefined();
      expect(all?.getAttribute("aria-pressed")).toBe("false");
      act(() => all!.click());
      expect(container.querySelector('button[data-kind][aria-pressed="true"]')).toBeNull();
    }

    function expectEmptyCategory() {
      expect(container.querySelectorAll(".tonightLaneCard")).toHaveLength(0);
      expect(container.querySelector('[role="status"]')?.textContent)
        .toContain("Nothing listed in this category tonight.");
      expect(container.textContent).not.toContain("Nothing listed on tonight near you right now.");
    }

    it("lets a music link clear stale music and reveal the fresh quiz", () => {
      render([...rawRows(), listing("fresh")], 7, true, { variant, initialKind: "music" });
      expectEmptyCategory();
      expect(container.textContent).toContain("Pins");
      expect(container.textContent).toContain("7");
      expect(container.textContent).not.toMatch(/via What's-on|Checked/);
      clearCategory();
      expect(container.querySelector('[role="status"]')).toBeNull();
      expect(container.querySelectorAll(".tonightLaneCard")).toHaveLength(1);
      expect(container.textContent).toContain("Fresh quiz");
      expect(container.textContent).not.toContain("Old music");
      expect(container.textContent).not.toContain("Theatre");
      expect(container.querySelector('[data-kind="music"]')).toBeNull();
    });

    it("preserves a chosen category and offers All when refresh removes it", () => {
      const music = listing("fresh-music", { kind: "music", title: "Fresh music" });
      const quiz = listing("fresh-quiz");
      render([music, quiz], 0, true, { variant });
      const musicFilter = container.querySelector<HTMLButtonElement>('button[data-kind="music"]');
      expect(musicFilter).not.toBeNull();
      act(() => musicFilter!.click());
      expect(musicFilter?.getAttribute("aria-pressed")).toBe("true");
      expect(container.querySelectorAll(".tonightLaneCard")).toHaveLength(1);
      expect(container.textContent).toContain("Fresh music");
      expect(container.textContent).not.toContain("Fresh quiz");
      render([quiz], 0, true, { variant });
      expectEmptyCategory();
      clearCategory();
      expect(container.querySelectorAll(".tonightLaneCard")).toHaveLength(1);
      expect(container.textContent).toContain("Fresh quiz");
      expect(container.textContent).not.toContain("Fresh music");
    });

    it("keeps All available when refresh removes every eligible listing", () => {
      render([listing("music", { kind: "music" })], 0, true, { variant, initialKind: "music" });
      expect(container.querySelectorAll(".tonightLaneCard")).toHaveLength(1);
      render(rawRows(), 0, true, { variant, initialKind: "music" });
      expectEmptyCategory();
      clearCategory();
      expect(container.querySelectorAll(".tonightLaneCard")).toHaveLength(0);
      if (variant === "sheet") {
        expect(container.querySelector('[role="status"]')?.textContent)
          .toContain("Nothing listed on tonight near you right now.");
      } else {
        expect(container.textContent).toBe("");
      }
    });
  });
});
