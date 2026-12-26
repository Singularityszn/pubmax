// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import CityStatusBanner from "@/components/map/CityStatusBanner";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";

const KINGSTON = "Kingston Market Place closed following fire";
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  clearSurfaceCache();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
    signals: [{ headline: KINGSTON, severity: "major", kind: "alert", areas: ["Kingston"] }],
  }), { status: 200 })));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  clearSurfaceCache();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function renderArea(viewedArea: string | null, allowCitywideStatus = true) {
  await act(async () => root.render(createElement(CityStatusBanner, { cityId: "london", viewedArea, allowCitywideStatus })));
  await act(async () => { await vi.advanceTimersByTimeAsync(450); });
}

it("keeps Kingston news out of an unrelated viewed area", async () => {
  await renderArea("Soho");
  expect(container.textContent).not.toContain(KINGSTON);
  expect(container.querySelector(".cityStatusStack")).toBeNull();
});

it.each(["Kingston", "Kingston upon Thames"])("keeps useful news in %s", async (area) => {
  await renderArea(area);
  expect(container.querySelector(".cityStatusBannerCopy")?.textContent).toBe(KINGSTON);
});

it("drops the previous area's feed and closes its expansion on context changes", async () => {
  await renderArea("Kingston");
  act(() => container.querySelector<HTMLButtonElement>(".cityStatusBannerLink")?.click());
  expect(container.querySelector(".cityStatusSignalSheet")).not.toBeNull();
  await renderArea("Soho");
  expect(container.textContent).not.toContain(KINGSTON);
  await renderArea("Kingston");
  expect(container.querySelector(".cityStatusSignalSheet")).toBeNull();
  expect(container.querySelector(".cityStatusBannerLink")?.getAttribute("aria-expanded")).toBe("false");
});

it("keeps live TfL disruption when the local signal is elsewhere", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({
    signals: [{ headline: KINGSTON, severity: "major", areas: ["Kingston"] }],
    tubeLines: [{ line: "Northern", status: "Severe Delays" }],
  }), { status: 200 }));
  await renderArea("Soho");
  expect(container.querySelector(".cityStatusBannerCopy")?.textContent).toBe("TfL: Northern: Severe Delays");
  expect(container.textContent).not.toContain(KINGSTON);
  await act(async () => root.render(createElement(CityStatusBanner, {
    cityId: "london", viewedArea: "Kingston", allowCitywideStatus: false,
  })));
  expect(container.querySelector(".cityStatusBannerCopy")?.textContent).toBe(KINGSTON);
  await act(async () => root.render(createElement(CityStatusBanner, {
    cityId: "london", viewedArea: "Soho", allowCitywideStatus: false,
  })));
  expect(container.querySelector(".cityStatusStack")).toBeNull();
});
