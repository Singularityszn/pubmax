/** @vitest-environment jsdom */

import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";

import { useReplaceRouteQuestion } from "@/components/map/pubmap/useReplaceRouteQuestion";
import { curatedCrawls, type CuratedCrawl } from "@/lib/curatedCrawls";

const [crawl, other] = curatedCrawls;
const button = (name: string) => [...document.querySelectorAll("button")].find((item) => item.textContent === name);

async function press(builtIds: string[], activeCrawl: CuratedCrawl | null, first = "Walk") {
  const onLoad = vi.fn();
  function Door() {
    const [stops, setStops] = useState(builtIds);
    const { replaceRoute, replaceRouteQuestion } = useReplaceRouteQuestion({ builtIds: stops, activeCrawl });
    const near = (ids: string[]) => replaceRoute("Pubs near me", ids, () => { onLoad(ids); setStops(ids); });
    return <>
      <button onClick={() => replaceRoute(crawl!.name, crawl!.venueIds, () => onLoad(crawl))}>Walk</button>
      <button onClick={() => near(["n1", "n2"])}>Near</button>
      <button onClick={() => near(["n3", "n4"])}>Near, further on</button>
      <button onClick={() => setStops((held) => [...held, "added"])}>Add stop</button>
      {replaceRouteQuestion}
    </>;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  onTestFinished(() => { act(() => root.unmount()); document.body.replaceChildren(); });
  await act(async () => root.render(<Door />));
  await act(async () => { button(first)!.click(); await vi.dynamicImportSettled(); });
  return onLoad;
}

it("asks before a featured crawl replaces a route the reader made", async () => {
  const onLoad = await press(["a", "b", "c"], null);
  expect(document.querySelector("[role=alertdialog]")?.textContent).toContain("replaces your 3 stops.");
  await act(async () => button("Keep my route")!.click());
  expect(document.querySelector("[role=alertdialog]")).toBeNull();
  expect(onLoad).not.toHaveBeenCalled();
  let focusAtLoad: Element | null = null;
  onLoad.mockImplementation(() => { focusAtLoad = document.activeElement; });
  button("Walk")!.focus();
  await act(async () => button("Walk")!.click());
  await act(async () => button("Replace my route")!.click());
  expect(onLoad).toHaveBeenCalledExactlyOnceWith(crawl);
  expect(focusAtLoad).toBe(button("Walk"));
});

it.each([
  ["an empty map", [], null],
  ["another featured crawl", other!.venueIds, other!],
] as const)("opens at once over %s", async (_map, builtIds, activeCrawl) => {
  const onLoad = await press([...builtIds], activeCrawl);
  expect(document.querySelector("[role=alertdialog]")).toBeNull();
  expect(onLoad).toHaveBeenCalledExactlyOnceWith(crawl);
});

it("asks before Pubs near me replaces a route the reader made, and not over its own untouched stops", async () => {
  const onLoad = await press([], null, "Near");
  await act(async () => button("Near, further on")!.click());
  expect(onLoad).toHaveBeenLastCalledWith(["n3", "n4"]);
  await act(async () => button("Add stop")!.click());
  await act(async () => { button("Near")!.click(); await vi.dynamicImportSettled(); });
  expect(document.querySelector("[role=alertdialog]")?.textContent).toContain("Pubs near me replaces your 3 stops.");
  expect(onLoad).toHaveBeenCalledTimes(2);
});
