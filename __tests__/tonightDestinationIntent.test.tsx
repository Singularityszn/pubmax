// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useTonightDestinationIntent } from "@/app/tonight/useTonightDestinationIntent";
import { useDestinationIntent } from "@/components/map/useDestinationIntent";
import { clearMapChosenArea, writeMapChosenArea } from "@/lib/mapChosenArea";
import { writeDestinationIntent, type DestinationIntent } from "@/lib/destinationIntent";

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => vi.unstubAllGlobals());

it("uses the chosen map area on Tonight and removes it when cleared", () => {
  window.history.replaceState(null, "", "/tonight");
  writeMapChosenArea({ cityId: "london", kind: "night-area", slug: "clapham", label: "Clapham", center: [-0.138, 51.461] });
  let current: DestinationIntent | null = null;
  function Reader() { current = useTonightDestinationIntent(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(current).toMatchObject({ kind: "area", slug: "clapham" });
  act(() => writeDestinationIntent(null, localStorage));
  expect(current).toBeNull();
  act(() => root.unmount());
  clearMapChosenArea();
  window.history.replaceState(null, "", "/");
});

it("does not restore a saved destination on a plain map visit", () => {
  writeDestinationIntent({ kind: "area", slug: "clapham", name: "Clapham", center: [-0.138, 51.461] });
  window.history.replaceState(null, "", "/map");
  let current: DestinationIntent | null = null;
  function Reader() { current = useDestinationIntent(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(current).toBeNull();
  act(() => root.unmount());
  writeDestinationIntent(null);
  window.history.replaceState(null, "", "/");
});

it("lets an explicit Tonight destination override the remembered map area", () => {
  window.history.replaceState(null, "", "/tonight?to=camden");
  writeMapChosenArea({ cityId: "london", kind: "night-area", slug: "clapham", label: "Clapham", center: [-0.138, 51.461] });
  let current: DestinationIntent | null = null;
  function Reader() { current = useTonightDestinationIntent(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(current).toMatchObject({ kind: "area", slug: "camden" });
  act(() => root.unmount());
  clearMapChosenArea();
  window.history.replaceState(null, "", "/");
});

it("drops a remembered area when the device account changes", () => {
  window.history.replaceState(null, "", "/tonight");
  writeMapChosenArea({ cityId: "london", kind: "night-area", slug: "clapham", label: "Clapham", center: [-0.138, 51.461] });
  let current: DestinationIntent | null = null;
  function Reader() { current = useTonightDestinationIntent(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(current).toMatchObject({ slug: "clapham" });
  act(() => {
    localStorage.removeItem("pubmax:map-chosen-area:v1");
    window.dispatchEvent(new Event("pubmax:device-identity-changed"));
  });
  expect(current).toBeNull();
  act(() => root.unmount());
  window.history.replaceState(null, "", "/");
});
