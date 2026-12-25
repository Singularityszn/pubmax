// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import {
  FocusTrapOwner,
  shouldEngageFocusTrap,
  shouldInertOutsideSibling,
} from "@/lib/useFocusTrap";

// D2 — the desktop Pint Drop dead end. The phone sheet portal stays mounted at
// desktop widths with `display: none`. Its "moment" sheet opens at the `full`
// detent, so the trap inerted the whole desktop app: the toolbar search input
// could not take focus (activeElement stayed BODY) and the visible desktop
// picker's own rows were unclickable.
describe("shouldEngageFocusTrap", () => {
  it("never traps for a container CSS has hidden", () => {
    expect(
      shouldEngageFocusTrap({
        active: true,
        // section → .mobileSheetPortal (display:none above 640px) → body → html
        displayChain: ["flex", "none", "block", "block"],
      }),
    ).toBe(false);
  });
});

describe("shouldInertOutsideSibling", () => {
  function el(className: string): HTMLElement {
    return {
      classList: { contains: (token: string) => className.split(/\s+/).includes(token) },
    } as HTMLElement;
  }

  it("keeps the primary tab bar interactive beside a map sheet", () => {
    expect(shouldInertOutsideSibling(el("mobileTabBar"), "map-surface")).toBe(false);
    expect(shouldInertOutsideSibling(el("appShell mapStage"), "map-surface")).toBe(true);
  });
});

describe("FocusTrapOwner", () => {
  function componentOwnedNode(inert = false): HTMLElement {
    const element = document.createElement("div");
    // jsdom does not reflect HTMLElement.inert to its attribute like Chromium.
    Object.defineProperty(element, "inert", {
      get: () => element.hasAttribute("inert"),
      set: (value: boolean) => {
        if (value) element.setAttribute("inert", "");
        else element.removeAttribute("inert");
      },
    });
    element.inert = inert;
    return element;
  }

  for (const firstRelease of ["map", "strict"] as const) {
    for (const cleanup of ["release", "reconcile"] as const) {
      it(`keeps an opened drawer live after overlapping ${firstRelease} ${cleanup}`, () => {
        const drawer = componentOwnedNode(true);
        const map = new FocusTrapOwner();
        const strict = new FocusTrapOwner();
        map.reconcile([drawer]);
        strict.reconcile([drawer]);

        // SpringDrawer opens while both traps still claim its former inert node.
        drawer.inert = false;
        const first = firstRelease === "map" ? map : strict;
        const second = firstRelease === "map" ? strict : map;
        if (cleanup === "release") first.release();
        else first.reconcile([]);
        expect(drawer.inert).toBe(true);

        second.release();
        expect(drawer.inert).toBe(false);
      });
    }
  }
});
