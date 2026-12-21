/** @vitest-environment jsdom */

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";

import { useReplaceRouteQuestion } from "@/components/map/pubmap/useReplaceRouteQuestion";
import { curatedCrawls, type CuratedCrawl } from "@/lib/curatedCrawls";

const [crawl, other] = curatedCrawls;
const button = (name: string) => [...document.querySelectorAll("button")].find((item) => item.textContent === name);

async function press(builtIds: string[], activeCrawl: CuratedCrawl | null) {
  const onLoad = vi.fn();
  function Door() {
    const { loadCuratedCrawl, replaceRouteQuestion } = useReplaceRouteQuestion({ builtIds, activeCrawl, onLoad });
    return <><button onClick={() => loadCuratedCrawl(crawl!)}>Walk</button>{replaceRouteQuestion}</>;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  onTestFinished(() => { act(() => root.unmount()); document.body.replaceChildren(); });
  await act(async () => root.render(<Door />));
  await act(async () => { button("Walk")!.click(); await vi.dynamicImportSettled(); });
  return onLoad;
}

it("asks before a featured crawl replaces a route the reader made", async () => {
  const onLoad = await press(["a", "b", "c"], null);
  expect(document.querySelector("[role=alertdialog]")?.textContent).toContain("replaces your 3 stops.");
  await act(async () => button("Keep my route")!.click());
  expect(document.querySelector("[role=alertdialog]")).toBeNull();
  expect(onLoad).not.toHaveBeenCalled();
  await act(async () => button("Walk")!.click());
  await act(async () => button("Replace my route")!.click());
  expect(onLoad).toHaveBeenCalledExactlyOnceWith(crawl);
});

it.each([
  ["an empty map", [], null],
  ["another featured crawl", other!.venueIds, other!],
] as const)("opens at once over %s", async (_map, builtIds, activeCrawl) => {
  const onLoad = await press([...builtIds], activeCrawl);
  expect(document.querySelector("[role=alertdialog]")).toBeNull();
  expect(onLoad).toHaveBeenCalledExactlyOnceWith(crawl);
});
