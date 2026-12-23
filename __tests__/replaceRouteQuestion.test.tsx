/** @vitest-environment jsdom */

import { act, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";

import { useReplaceRouteQuestion } from "@/components/map/pubmap/useReplaceRouteQuestion";
import { useCrawlUrlSync } from "@/components/map/useCrawlUrl";
import MapDoorLink from "@/components/nav/MapDoorLink";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import { currentCameraRequestToken, isLatestCameraRequest } from "@/lib/cameraIntent";
import { curatedCrawls, type CuratedCrawl } from "@/lib/curatedCrawls";
import { closeHeldMapRoute, heldMapRoute, holdMapRoute, leaveMapRoute, NEW_PLAN, stayOnMapRoute } from "@/lib/mapRouteDoor";
import { questionEntryState, readEntriesAboveRoot, stampMapSurfaceHistory } from "@/lib/mapSurfaceHistory";
import { initialFilters } from "@/lib/venues";

const [crawl, other] = curatedCrawls;
const button = (name: string) => [...document.querySelectorAll("button")].find((item) => item.textContent === name);
const question = () => document.querySelector("[role=alertdialog]");
/** The question closes when its history entry has gone. */
const answer = (press: () => void) => act(async () => { press(); await vi.waitFor(() => expect(question()).toBeNull()); });

let closeMap = () => {};
async function press(builtIds: string[], activeCrawl: CuratedCrawl | null, first = "Walk") {
  const onLoad = vi.fn();
  function Door() {
    const [stops, setStops] = useState(builtIds);
    const [selectedVenueId, openPub] = useState("");
    const { replaceRoute, leaveMap, loadPlan, replaceRouteQuestion } = useReplaceRouteQuestion({
      builtIds: stops, activeCrawl,
      syncUrl: useCrawlUrlSync(useMemo(() => ({ mode: "build", filters: initialFilters, builtIds: stops, selectedVenueId }), [stops, selectedVenueId])),
    });
    const near = (ids: string[]) => replaceRoute("Pubs near me", ids, () => { onLoad(ids); setStops(ids); });
    const planArrives = () => loadPlan(["p1", "p2"], () => setStops(["p1", "p2"]));
    return <>
      <button onClick={() => replaceRoute(crawl!.name, crawl!.venueIds, () => onLoad(crawl))}>Walk</button>
      <button onClick={() => near(["n1", "n2"])}>Near</button>
      <button onClick={() => near(["n3", "n4"])}>Near, further on</button>
      <button onClick={() => leaveMap("Leeds", () => onLoad("Leeds"))}>Leeds</button>
      <button onClick={() => leaveMap(null, () => onLoad("London"))}>London, open now</button>
      <button onClick={() => leaveMapRoute({ name: NEW_PLAN, go: () => { onLoad("Plan"); planArrives(); } })}>Plan</button>
      <button onClick={planArrives}>Plan arrives</button>
      <button onClick={() => setStops((held) => [...held, `added-${held.length}`])}>Add stop</button>
      <button onClick={() => openPub("n1")}>Open pub</button>
      {replaceRouteQuestion}
    </>;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  closeMap = () => act(() => root.unmount());
  onTestFinished(() => { act(() => root.unmount()); document.body.replaceChildren(); });
  await act(async () => root.render(<Door />));
  await act(async () => { button(first)!.click(); await vi.dynamicImportSettled(); });
  return onLoad;
}

it("asks before a featured crawl replaces a route the reader made", async () => {
  const onLoad = await press(["a", "b", "c"], null);
  expect(document.querySelector("[role=alertdialog]")?.textContent).toContain("replaces your 3 stops.");
  await answer(() => button("Keep my route")!.click());
  expect(onLoad).not.toHaveBeenCalled();
  let focusAtLoad: Element | null = null;
  onLoad.mockImplementation(() => { focusAtLoad = document.activeElement; });
  button("Walk")!.focus();
  await act(async () => button("Walk")!.click());
  await answer(() => button("Replace my route")!.click());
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

it("Back closes the question alone and keeps the route, at every door", async () => {
  window.history.replaceState(stampMapSurfaceHistory(null, [{ id: "planner", title: "Plan" }], ""), "");
  const entry = window.history.state;
  const mapHears = vi.fn();
  window.addEventListener("popstate", mapHears);
  onTestFinished(() => window.removeEventListener("popstate", mapHears));
  const onLoad = await press(["a", "b", "c"], null, "Leeds");
  expect(question()?.textContent).toContain("The Leeds map replaces your 3 stops.");
  expect(readEntriesAboveRoot(window.history.state)).toBe(2);
  await answer(() => window.history.back());
  expect(window.history.state).toMatchObject(entry);
  expect(mapHears).not.toHaveBeenCalled();
  await act(async () => button("Walk")!.click());
  await answer(() => window.history.back());
  expect(onLoad).not.toHaveBeenCalled();
});

it("asks before a plan replaces a route the reader made, and not over its own untouched stops", async () => {
  const onLoad = await press(["a"], null, "Plan");
  expect(question()?.textContent).toContain("A new plan replaces your 1 stop.");
  await answer(() => button("Replace my route")!.click());
  await act(async () => button("Plan")!.click());
  expect(onLoad).toHaveBeenCalledTimes(2);
  await act(async () => button("Add stop")!.click());
  await act(async () => button("Plan")!.click());
  expect(question()?.textContent).toContain("A new plan replaces your 3 stops.");
  await answer(() => button("Keep my route")!.click());
  expect(onLoad).toHaveBeenCalledTimes(2);
  // The stop was added while the plan was on its way.
  await act(async () => button("Plan arrives")!.click());
  expect(question()?.textContent).toContain("A new plan replaces your 3 stops.");
  await answer(() => button("Keep my route")!.click());
});

it("a stop added just before the question, or under it, stays in the address", async () => {
  window.history.replaceState(stampMapSurfaceHistory(null, [{ id: "planner", title: "Plan" }], ""), "", "/map");
  const pubs = () => new URLSearchParams(window.location.search).get("pubs");
  await press(["a", "b"], null, "Add stop");
  await act(async () => button("Leeds")!.click());
  await answer(() => button("Keep my route")!.click());
  expect(pubs()).toBe("a,b,added-2");
  await act(async () => button("Leeds")!.click());
  await act(async () => button("Add stop")!.click());
  await answer(() => window.history.back());
  expect(pubs()).toBe("a,b,added-2,added-3");
});

it("a question that is gone leaves no dead Back press, after a reload and after Forward", async () => {
  const sheet = [{ id: "venue", title: "Pub" }];
  window.history.replaceState(stampMapSurfaceHistory(null, sheet, "a"), "");
  window.history.pushState(questionEntryState(window.history.state), "");
  // The map stamps the entry again when the pub of a reloaded address resolves.
  window.history.replaceState(stampMapSurfaceHistory(window.history.state, sheet, "a", 2), "");
  const onSheet = () => vi.waitFor(() => expect(readEntriesAboveRoot(window.history.state)).toBe(1));
  await press(["a", "b", "c"], null, "London, open now");
  await onSheet();
  const landed = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true, capture: true }));
  window.history.forward();
  await landed;
  await onSheet();
  expect(question()).toBeNull();
});

it("a door to another map ends a location request that still waits, and Pubs near me does not", async () => {
  await press(["a", "b", "c"], null, "Add stop");
  const waiting = currentCameraRequestToken();
  await act(async () => button("Near")!.click());
  expect(isLatestCameraRequest(waiting)).toBe(true);
  await answer(() => button("Keep my route")!.click());
  await act(async () => button("Leeds")!.click());
  expect(isLatestCameraRequest(waiting)).toBe(false);
});

it("the city that is already open keeps a route with no question, and opens again without one", async () => {
  const kept = await press(["a", "b", "c"], null, "London, open now");
  expect(question()).toBeNull();
  expect(kept).not.toHaveBeenCalled();
  document.body.replaceChildren();
  expect(await press([], null, "London, open now")).toHaveBeenCalledExactlyOnceWith("London");
});

it("asks for a door outside the map, and keeps the map open for one that only comes back to it", async () => {
  const go = vi.fn();
  const door = { name: "A new crawl", go };
  await press(["a", "b", "c"], null, "London, open now");
  expect(stayOnMapRoute()).toBe(true);
  expect(question()).toBeNull();
  await act(async () => leaveMapRoute(door));
  expect(question()?.textContent).toContain("A new crawl replaces your 3 stops.");
  await answer(() => button("Keep my route")!.click());
  expect(go).not.toHaveBeenCalled();
  await act(async () => leaveMapRoute(door));
  await answer(() => button("Replace my route")!.click());
  expect(go).toHaveBeenCalledOnce();
});

it.each([
  ["an empty map", [], null],
  ["a featured crawl", crawl!.venueIds, crawl!],
] as const)("lets a door outside the map go at once over %s", async (_map, builtIds, activeCrawl) => {
  const go = vi.fn();
  await press([...builtIds], activeCrawl, "London, open now");
  expect(stayOnMapRoute()).toBe(false);
  leaveMapRoute({ name: "A new crawl", go });
  expect(go).toHaveBeenCalledOnce();
  expect(question()).toBeNull();
});

it("keeps the route while the map is open, and after it closes until the account it belongs to leaves", async () => {
  const signIn = (id: string) => { setProviderAuthState("supabase", "authenticated"); setProviderIdentity("supabase", id); };
  const signOut = () => { setProviderAuthState("supabase", "signed-out"); setProviderIdentity("supabase", null); };
  onTestFinished(() => { holdMapRoute(null); signOut(); });
  window.history.replaceState(null, "", "/map/leeds");
  const own = "/map/leeds?mode=build&pubs=a%2Cb%2Cadded-2";
  const page = document.createElement("div");
  const links = createRoot(page);
  onTestFinished(() => act(() => links.unmount()));
  act(() => links.render(<><MapDoorLink>Map</MapDoorLink><MapDoorLink door="/map?log=1">Log</MapDoorLink></>));
  const doors = () => [...page.querySelectorAll("a")].map((link) => link.getAttribute("href"));
  await press(["a", "b"], null, "Add stop");
  signOut();
  signIn("first");
  signOut();
  await act(async () => button("Open pub")!.click());
  expect(heldMapRoute()).toBe(own);
  closeMap();
  expect(heldMapRoute()).toBeNull();

  await press(["a", "b"], null, "Add stop");
  closeMap();
  act(() => signIn("first"));
  expect(heldMapRoute()).toBe(own);
  expect(doors()).toEqual([own, `${own}&log=1`]);
  const coffee = own.replace("&pubs", "&cocktails=1&drink=coffee&brand=x&sub=y&topshelf=1&drinkMax=4.00&pubs");
  act(() => { holdMapRoute({ href: coffee, stops: "a,b" }); closeHeldMapRoute(); });
  expect(doors()).toEqual([coffee, `${own}&log=1`]);
  act(() => signIn("second"));
  expect(heldMapRoute()).toBeNull();
  expect(doors()).toEqual(["/map", "/map?log=1"]);
});
