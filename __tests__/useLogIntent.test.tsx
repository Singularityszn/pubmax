// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useLogIntent } from "@/components/map/pubmap/useLogIntent";

type IntentProps = Parameters<typeof useLogIntent>[0];

function Harness(props: IntentProps) {
  useLogIntent(props);
  return null;
}

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.history.replaceState(null, "", "/");
});

it("leaves a wine contribution to the category form", async () => {
  window.history.replaceState(null, "", "/map/bristol?sel=chosen&drink=wine&contribute=price");
  const props: IntentProps = {
    hasLogIntent: false, hasCategoryPriceIntent: true, loaded: true,
    firstFilteredVenueId: "", firstRouteId: "", selectedVenueId: "chosen",
    selectedVenueResolvable: true, selectedVenueIsPub: true,
    selectVenue: vi.fn(), openComposerForLog: vi.fn(), setFallbackVisible: vi.fn(),
  };
  await act(async () => root.render(createElement(Harness, props)));
  expect(props.openComposerForLog).not.toHaveBeenCalled();
});

it("opens the Pint Drop composer for a beer contribution", async () => {
  window.history.replaceState(null, "", "/map/bristol?sel=chosen&drink=beer&contribute=price");
  const props: IntentProps = {
    hasLogIntent: false, hasCategoryPriceIntent: true, loaded: true,
    firstFilteredVenueId: "", firstRouteId: "", selectedVenueId: "chosen",
    selectedVenueResolvable: true, selectedVenueIsPub: true,
    selectVenue: vi.fn(), openComposerForLog: vi.fn(), setFallbackVisible: vi.fn(),
  };
  await act(async () => root.render(createElement(Harness, props)));
  expect(props.openComposerForLog).toHaveBeenCalledOnce();
});

it("waits for the named UK pub and leaves its price form on the pub sheet", async () => {
  const props: IntentProps = {
    hasLogIntent: false, hasCategoryPriceIntent: true, loaded: true,
    firstFilteredVenueId: "other", firstRouteId: "other", selectedVenueId: "venue-uk-n946889300",
    selectedVenueResolvable: false, selectedVenueIsPub: false,
    selectVenue: vi.fn(), openComposerForLog: vi.fn(), setFallbackVisible: vi.fn(),
  };
  await act(async () => root.render(createElement(Harness, props)));
  expect(props.setFallbackVisible).not.toHaveBeenCalledWith(true);
  const expand = vi.fn();
  await act(async () => root.render(createElement(Harness, { ...props, basePubOpen: true, expandBasePrice: expand })));
  expect(expand).toHaveBeenCalledOnce();
  expect(props.setFallbackVisible).toHaveBeenLastCalledWith(false);
  expect(props.selectVenue).not.toHaveBeenCalled();
  expect(props.openComposerForLog).not.toHaveBeenCalled();
});
