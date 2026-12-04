// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";

import { useMapArrivalCard } from "@/components/map/useMapArrivalCard";
import { setFairPintSession } from "@/lib/fairPint";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ mobile, cityId }: { mobile: boolean; cityId: string }) {
  const { visible } = useMapArrivalCard({
    mobile,
    cityId,
    onLocationExposure: () => {},
    pinsRevealed: true,
    recoveryToastActive: false,
    search: "",
  });
  return createElement("output", null, String(visible));
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  setFairPintSession(false);
});

function visible(mobile: boolean, cityId: string) {
  act(() => root.render(createElement(Probe, { mobile, cityId })));
  return host.textContent === "true";
}

it.each(["london", "manchester"])("reports no first-visit card on a phone in %s, where none is drawn", (cityId) => {
  expect(visible(true, cityId)).toBe(false);
});

it.each(["london", "manchester"])("reports the first-visit card on a wide screen in %s", (cityId) => {
  expect(visible(false, cityId)).toBe(true);
});

it("reports the Fair Pint card on a phone once the reader opens it", () => {
  expect(visible(true, "london")).toBe(false);
  act(() => setFairPintSession(true, 550));
  expect(host.textContent).toBe("true");
});
