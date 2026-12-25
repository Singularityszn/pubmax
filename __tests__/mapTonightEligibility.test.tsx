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

  describe.each(["map", "sheet"] as const)("%s category recovery", (variant) => {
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
  });
});
