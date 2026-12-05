// @vitest-environment jsdom

import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The phone sheet portal is display:none above the phone breakpoint, and CSS
// reaches neither of the two things a MOUNTED sheet still owns: the Escape key
// it claims on `window`, and the focus it captures and restores. Only a real
// mount shows that, which is why this file runs in jsdom.
//
// `choose-area` is the first overlay a DESKTOP control opens, so it is the
// first time the hidden phone sheet and a desktop dialog answered the same
// press - the dialog closed AND the surface trail was sent Home behind it.

vi.mock("next/link", () => ({
  // The map edge's Pal door is a Link with a pending indicator inside it.
  useLinkStatus: () => ({ pending: false }),
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

const { default: MobileMapShell } = await import(
  "@/components/mobile/MobileMapShell"
);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (!window.matchMedia) {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

function shellProps(overrides: Record<string, unknown> = {}) {
  return {
    cityId: "london" as const,
    cityLabel: "Camden",
    limitedCoverage: false,
    overlay: "choose-area" as const,
    onOverlayChange: vi.fn(),
    activeQuery: "",
    onClearQuery: vi.fn(),
    onNearMe: vi.fn(),
    nearMeStatus: "idle" as const,
    nearMeError: null,
    onDismissNearMeError: vi.fn(),
    nearbyCount: 0,
    onOpenControls: vi.fn(),
    pricesTabOpen: false,
    onDismissPin: vi.fn(),
    priceLabel: "Any price",
    drinkFiltersActive: false,
    zoneActive: false,
    openNowActive: false,
    drinkLaneLabel: "Pints",
    drinkContent: null,
    priceCapActive: false,
    searchContent: null,
    filtersContent: null,
    tflContent: null,
    tonightContent: null,
    layersContent: null,
    palContent: null,
    momentContent: null,
    nearMeContent: null,
    areaContent: null,
    chooseAreaContent: createElement("p", null, "Choose an area body"),
    backLabel: null,
    onBack: vi.fn(),
    onHome: vi.fn(),
    ...overrides,
  };
}

function mount(overrides: Record<string, unknown> = {}) {
  const props = shellProps(overrides);
  act(() => {
    root.render(createElement(MobileMapShell, props));
  });
  return props;
}

it("shows the Near me failure in Explore controls and opens the area picker", () => {
  const props = mount({
    overlay: "none",
    nearMeStatus: "error",
    nearMeError: "Location access was denied. Pick an area or allow location in your browser settings.",
  });
  const alert = container.querySelector('[role="alert"]')!;
  const controls = container.querySelector('[aria-label="Explore controls"]')!;
  expect(alert).not.toBeNull();
  expect(controls).not.toBeNull();
  expect(controls.contains(alert)).toBe(true);
  expect(alert.textContent).toContain("Location access was denied.");
  const area = [...alert.querySelectorAll("button")].find(button => button.textContent === "Pick an area")!;
  act(() => area.click());
  expect(props.onDismissNearMeError).toHaveBeenCalledOnce();
  expect(props.onOverlayChange).toHaveBeenCalledWith("choose-area");
});

function pressEscape(): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

it("opens the selected pub from the pin card and offers a way to dismiss it", () => {
  const open = vi.fn();
  const props = mount({ overlay: "none", pin: { name: "The Example", open } });
  const button = [...container.querySelectorAll("button")].find((node) => node.textContent === "The Example");
  expect(button).toBeDefined();
  act(() => button?.click());
  expect(open).toHaveBeenCalledOnce();
  tapControl("Dismiss selected pub");
  expect(props.onDismissPin).toHaveBeenCalledOnce();
});

it("opens the price settings from the price chip", () => {
  const props = mount({ overlay: "none", priceLabel: "Price" });
  const button = [...container.querySelectorAll("button")].find((node) => node.textContent === "Price");
  expect(button).toBeDefined();
  act(() => button?.click());
  expect(props.onOpenControls).toHaveBeenCalledWith("prices");
});

describe("the phone sheet lane belongs to the phone", () => {
  it("mounts the sheet and answers Escape when the shell owns the lane", () => {
    const props = mount({ sheetsEnabled: true, onBack: vi.fn() });
    expect(document.body.querySelector(".mobileSheetPortal")).not.toBeNull();
    const event = pressEscape();
    expect(props.onBack).toHaveBeenCalledTimes(1);
    // It claims the key, which is what tells every other Escape handler in the
    // map lane to stand down for this press.
    expect(event.defaultPrevented).toBe(true);
  });

  it("mounts no sheet, and answers no Escape, when it does not", () => {
    const props = mount({ sheetsEnabled: false, onBack: vi.fn() });
    // Not merely hidden: absent, because a mounted sheet claims Escape on
    // `window` and captures focus, and neither is something CSS can withhold.
    expect(document.body.querySelector(".mobileSheetPortal")).toBeNull();
    const event = pressEscape();
    expect(props.onBack).not.toHaveBeenCalled();
    // So the desktop dialog's own dismissal is the only one for that press.
    expect(event.defaultPrevented).toBe(false);
  });

  it("still owns the lane for an overlay a phone control opened", () => {
    const props = mount({
      sheetsEnabled: true,
      overlay: "filters",
      onBack: vi.fn(),
    });
    expect(document.body.querySelector(".mobileSheetPortal")).not.toBeNull();
    pressEscape();
    expect(props.onBack).toHaveBeenCalledTimes(1);
  });
});

// A top-bar control that closes its own open overlay is a deliberate exit, and
// every deliberate exit leaves the surface trail by Back or Home. Setting the
// overlay to "none" left the closed surface on the trail: the next sheet
// offered "Back to Search" for a search the reader had closed, and the
// browser's first Back changed nothing on screen.
function tapControl(name: string) {
  const control = document.body.querySelector<HTMLButtonElement>(
    `button[aria-label="${name}"]`,
  );
  expect(control, name).not.toBeNull();
  act(() => control!.click());
}

describe("an open overlay's own control closes it down the trail", () => {
  it("steps back from an open search rather than setting none", () => {
    const props = mount({ overlay: "search" });
    tapControl("Close search");
    expect(props.onBack).toHaveBeenCalledTimes(1);
    expect(props.onOverlayChange).not.toHaveBeenCalled();
  });

  it("steps back from an open sheet rather than setting none", () => {
    const props = mount({ overlay: "layers" });
    tapControl("More map controls");
    expect(props.onBack).toHaveBeenCalledTimes(1);
    expect(props.onOverlayChange).not.toHaveBeenCalled();
  });

  it("steps back from search on a limited-coverage map too", () => {
    const props = mount({ limitedCoverage: true, overlay: "search" });
    tapControl("Close search");
    expect(props.onBack).toHaveBeenCalledTimes(1);
    expect(props.onOverlayChange).not.toHaveBeenCalled();
  });

  it("offers only the area control on a limited-coverage map", () => {
    mount({ limitedCoverage: true, overlay: "none" });
    const filters = container.querySelector('[aria-label="Map filters"]')!;
    expect([...filters.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")))
      .toEqual(["Map area: Camden. Change city"]);
  });

  it("still opens a closed overlay through onOverlayChange", () => {
    const props = mount({ overlay: "none" });
    act(() => document.body.querySelector<HTMLButtonElement>(".exploreMapSearchTrigger")!.click());
    expect(props.onOverlayChange).toHaveBeenCalledWith("search");
    expect(props.onBack).not.toHaveBeenCalled();
  });
});

describe("an opened area keeps the map in view (#3358)", () => {
  it("opens the area's list at half height, so the area shows above it", () => {
    mount({ overlay: "area", areaContent: createElement("p", null, "Cheapest pints in Clapham") });
    const sheet = document.body.querySelector(".mobileSharedSheet")!;
    expect(sheet.textContent).toContain("Cheapest pints in Clapham");
    expect(sheet.classList.contains("sheet-half")).toBe(true);
    expect(sheet.classList.contains("sheet-full")).toBe(false);
  });
});
