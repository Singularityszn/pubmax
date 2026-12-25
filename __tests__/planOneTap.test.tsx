/** @vitest-environment jsdom */

// One tap to a route. Most people who opened /plan left without typing, so the
// empty page offers one tap that plans tonight: in the crawl-ready area the
// device last chose, or in the area nearest the reader, asked for only on the
// tap. It submits a sentence through the typed path, so it can plan nothing a
// typed description could not.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/components/wanted/WantedPlanChips", () => ({ default: () => null }));

import PlanDescribeFirst from "@/components/plan/PlanDescribeFirst";
import { trackEvent } from "@/lib/analytics";
import { sanitizeEvent } from "@/lib/analyticsEvents";
import {
  locatedOneTapArea,
  oneTapMessage,
  rememberedOneTapArea,
} from "@/lib/planOneTap";

const NOW = new Date("2026-10-17T18:00:00Z");
const CLAPHAM_COMMON = { lat: 51.4613, lng: -0.1386 };
const OXFORD = { lat: 51.752, lng: -1.2577 };
// 5 km north of Putney, the area nearest to it.
const FAR_IN_LONDON = { lat: 51.56, lng: -0.26 };

describe("which area a tap plans", () => {
  it("never offers an area that is not crawl-ready, a borough, or nothing", () => {
    expect(rememberedOneTapArea({ kind: "patch", id: "brixton" }, NOW)).toBeNull();
    // Piccadilly & Soho is reviewed with its pint prices still missing.
    expect(rememberedOneTapArea({ kind: "patch", id: "soho" }, NOW)).toBeNull();
    expect(rememberedOneTapArea({ kind: "patch", id: "hackney" }, NOW)).toBeNull();
    expect(rememberedOneTapArea({ kind: "borough", name: "Lambeth" }, NOW)).toBeNull();
    expect(rememberedOneTapArea(null, NOW)).toBeNull();
  });

  it("does not call somewhere far away near", () => {
    for (const far of [OXFORD, FAR_IN_LONDON]) expect(locatedOneTapArea(far.lat, far.lng)).toBeNull();
  });

  it("gives each reason its own words, and the way to type an area", () => {
    const messages = (["denied", "timeout", "position", "unsupported", "out-of-range"] as const).map(oneTapMessage);
    expect(new Set(messages).size).toBe(messages.length);
    for (const message of messages) expect(message).toMatch(/\. Type an area instead\.$/);
  });
});

describe("the tap on the empty page", () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    root = null;
    host?.remove();
    host = null;
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  async function mount(props: Partial<Parameters<typeof PlanDescribeFirst>[0]> = {}) {
    const onSubmit = vi.fn();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(createElement(PlanDescribeFirst, { onSubmit, onGuideMeInstead: () => undefined, ...props }));
    });
    const button = () => host!.querySelector<HTMLButtonElement>(".planDescribeFirst__chip--oneTap");
    return { onSubmit, button };
  }

  async function type(value: string) {
    const input = host!.querySelector<HTMLInputElement>("#plan-describe-first-query")!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setValue.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  const planIt = () => host!.querySelector<HTMLButtonElement>("[data-primary-action] button")!;
  const STARTER = {
    starter: { ask: "cheap pints tonight in Shoreditch", route: createElement("section", { id: "plan-starter-title" }) },
  };

  async function activate(method: string) {
    await act(async () => {
      if (method === "click") planIt().click();
      else host!.querySelector<HTMLInputElement>("#plan-describe-first-query")!
        .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
  }

  function stubLocation(result: { coords: { latitude: number; longitude: number } } | { code: number }) {
    vi.stubGlobal("navigator", {
      ...navigator,
      geolocation: {
        getCurrentPosition: (ok: PositionCallback, fail: PositionErrorCallback) => {
          if ("coords" in result) ok(result as GeolocationPosition);
          else fail(result as GeolocationPositionError);
        },
      },
    });
  }

  it("asks for location on tap and plans the area nearest the reader", async () => {
    stubLocation({ coords: { latitude: CLAPHAM_COMMON.lat, longitude: CLAPHAM_COMMON.lng } });
    const { onSubmit, button } = await mount();
    expect(onSubmit).not.toHaveBeenCalled();
    await act(async () => button()!.click());
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("Clapham tonight", undefined);
    expect(trackEvent).toHaveBeenCalledWith("plan_one_tap", { outcome: "located" });
  });

  it.each(["click", "Enter"])("plans the priced route from an empty field with %s", async (method) => {
    const { onSubmit } = await mount(STARTER);
    await activate(method);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(STARTER.starter.ask, undefined);
    expect(trackEvent).toHaveBeenCalledWith("plan_one_tap", { outcome: "starter" });
    expect(sanitizeEvent("plan_one_tap", { outcome: "starter" })).not.toBeNull();
  });

  it.each(["click", "Enter"])("carries all chosen options onto the starter with %s", async (method) => {
    const { onSubmit } = await mount(STARTER);
    const four = [...host!.querySelectorAll<HTMLButtonElement>("[aria-label='Number of pub stops'] button")]
      .find((choice) => choice.textContent === "4")!;
    await act(async () => four.click());
    await act(async () => {
      host!.querySelector<HTMLButtonElement>(".planDescribeFirst__budget button")!.click();
      host!.querySelector<HTMLButtonElement>(".planDescribeFirst__dry button")!.click();
    });
    await activate(method);

    expect(onSubmit).toHaveBeenCalledWith(
      "cheap pints tonight in Shoreditch, an alcohol-free dry round, a £20 crawl",
      4,
    );
  });

  it.each(["click", "Enter"])("plans the reader's words over the starter with %s", async (method) => {
    const { onSubmit } = await mount(STARTER);
    await type("quiet in Victoria");
    await activate(method);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toBe("quiet in Victoria");
    expect(trackEvent).not.toHaveBeenCalledWith("plan_one_tap", { outcome: "starter" });
  });
});
