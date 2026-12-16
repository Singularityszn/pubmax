// @vitest-environment jsdom

import { act, createElement, StrictMode, useCallback, useState } from "react";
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

it("opens a restored price form once when mount effects replay", async () => {
  function RestoredArrival({ first }: { first: string }) {
    const [selectedVenueId, selectVenue] = useState("chosen");
    const [opened, setOpened] = useState(0);
    const [, setFallbackVisible] = useState(false);
    const openComposerForLog = useCallback(() => setOpened((count) => count + 1), []);
    useLogIntent({
      hasLogIntent: true,
      hasCategoryPriceIntent: false,
      loaded: true,
      firstFilteredVenueId: first,
      firstRouteId: "",
      selectedVenueId,
      selectedVenueResolvable: true,
      selectedVenueIsPub: true,
      selectVenue,
      openComposerForLog,
      setFallbackVisible,
    });
    return createElement("output", null, `${selectedVenueId}:${opened}`);
  }

  await act(async () => root.render(createElement(StrictMode, null, createElement(RestoredArrival, { first: "first" }))));
  expect(host.textContent).toBe("chosen:1");
  await act(async () => root.render(createElement(StrictMode, null, createElement(RestoredArrival, { first: "second" }))));
  expect(host.textContent).toBe("chosen:1");
});

it.each([false, true])("keeps search open until venue selection, category intent: %s", async (category) => {
  const props: IntentProps = {
    hasLogIntent: !category,
    hasCategoryPriceIntent: category,
    loaded: false,
    firstFilteredVenueId: "first",
    firstRouteId: "first",
    selectedVenueId: "",
    selectedVenueResolvable: false,
    selectedVenueIsPub: false,
    selectVenue: vi.fn(),
    openComposerForLog: vi.fn(),
    setFallbackVisible: vi.fn(),
  };
  const render = async (changes: Partial<IntentProps>) => {
    Object.assign(props, changes);
    await act(async () => root.render(createElement(Harness, { ...props })));
  };

  await render({});
  expect(props.setFallbackVisible).toHaveBeenCalledExactlyOnceWith(true);
  vi.mocked(props.setFallbackVisible).mockClear();
  await render({ loaded: true });
  expect(props.setFallbackVisible).not.toHaveBeenCalled();
  vi.mocked(props.setFallbackVisible).mockClear();

  await render({ firstFilteredVenueId: "second", firstRouteId: "second" });
  await render({ firstFilteredVenueId: "", firstRouteId: "" });
  await render({ selectedVenueId: "chosen" });
  expect(props.setFallbackVisible).not.toHaveBeenCalled();
  expect(props.openComposerForLog).not.toHaveBeenCalled();

  await render({ selectedVenueResolvable: true, selectedVenueIsPub: true });
  expect(props.setFallbackVisible).toHaveBeenCalledExactlyOnceWith(false);
  expect(props.openComposerForLog).toHaveBeenCalledTimes(1);
  expect(props.selectVenue).toHaveBeenCalledTimes(1);
  expect(props.selectVenue).toHaveBeenCalledWith("chosen");

  await render({ firstFilteredVenueId: "third" });
  expect(props.openComposerForLog).toHaveBeenCalledTimes(1);
  await render({ hasLogIntent: false, hasCategoryPriceIntent: false });
  vi.mocked(props.setFallbackVisible).mockClear();
  await render({
    hasLogIntent: !category,
    hasCategoryPriceIntent: category,
    selectedVenueId: "",
    selectedVenueResolvable: false,
    selectedVenueIsPub: false,
  });
  expect(props.setFallbackVisible).toHaveBeenCalledExactlyOnceWith(true);
});
