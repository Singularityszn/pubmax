/** @vitest-environment jsdom */

import { act, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";

import { useReplaceRouteQuestion } from "@/components/map/pubmap/useReplaceRouteQuestion";
import { useCrawlUrlSync } from "@/components/map/useCrawlUrl";
import MapDoorLink from "@/components/nav/MapDoorLink";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import { curatedCrawls, type CuratedCrawl } from "@/lib/curatedCrawls";
import { closeHeldMapRoute, heldMapRoute, holdMapRoute, leaveMapRoute, NEW_PLAN } from "@/lib/mapRouteDoor";
import { dialogEntryDepth } from "@/lib/mapSurfaceHistory";
import { useDialogEntry } from "@/lib/useDialogEntry";
import { initialFilters } from "@/lib/venues";

const [crawl] = curatedCrawls;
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
    const near = (ids: string[]) => replaceRoute("A route near you", ids, () => { onLoad(ids); setStops(ids); });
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
  await answer(() => button("Keep mine")!.click());
  expect(onLoad).not.toHaveBeenCalled();
  let focusAtLoad: Element | null = null;
  onLoad.mockImplementation(() => { focusAtLoad = document.activeElement; });
  button("Walk")!.focus();
  await act(async () => button("Walk")!.click());
  await answer(() => button("Replace")!.click());
  expect(onLoad).toHaveBeenCalledExactlyOnceWith(crawl);
  expect(focusAtLoad).toBe(button("Walk"));
});

it("asks before a route near you replaces a route the reader made, and not over its own untouched stops", async () => {
  const onLoad = await press([], null, "Near");
  await act(async () => button("Near, further on")!.click());
  expect(onLoad).toHaveBeenLastCalledWith(["n3", "n4"]);
  await act(async () => button("Add stop")!.click());
  await act(async () => { button("Near")!.click(); await vi.dynamicImportSettled(); });
  expect(document.querySelector("[role=alertdialog]")?.textContent).toContain("A route near you replaces your 3 stops.");
  expect(onLoad).toHaveBeenCalledTimes(2);
  await answer(() => button("Keep mine")!.click());
});

it("asks before a plan replaces a route the reader made, and not over its own untouched stops", async () => {
  const onLoad = await press(["a"], null, "Plan");
  expect(question()?.textContent).toContain("A new plan replaces your 1 stop.");
  await answer(() => button("Replace")!.click());
  await act(async () => button("Plan")!.click());
  expect(onLoad).toHaveBeenCalledTimes(2);
  await act(async () => button("Add stop")!.click());
  await act(async () => button("Plan")!.click());
  expect(question()?.textContent).toContain("A new plan replaces your 3 stops.");
  await answer(() => button("Keep mine")!.click());
  expect(onLoad).toHaveBeenCalledTimes(2);
  // The stop was added while the plan was on its way.
  await act(async () => button("Plan arrives")!.click());
  expect(question()?.textContent).toContain("A new plan replaces your 3 stops.");
  await answer(() => button("Keep mine")!.click());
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

it("closes the newest dialog on Back, and leaves no entry behind a dialog that closes itself", async () => {
  const closed: string[] = [];
  const under = vi.fn();
  window.addEventListener("popstate", under);
  onTestFinished(() => window.removeEventListener("popstate", under));
  function Dialog({ name }: { name: string }) {
    useDialogEntry(true, () => closed.push(name));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  onTestFinished(() => act(() => root.unmount()));
  const show = (...names: string[]) => act(async () => root.render(names.map((name) => <Dialog key={name} name={name} />)));
  const depth = (held: number) => vi.waitFor(() => expect(dialogEntryDepth(window.history.state)).toBe(held));
  await show("invite");
  await show("invite", "sign in");
  await depth(2);
  window.history.back();
  await vi.waitFor(() => expect(closed).toEqual(["sign in"]));
  await show("invite");
  await depth(1);
  await show();
  await depth(0);
  expect(closed).toEqual(["sign in"]);
  expect(under).not.toHaveBeenCalled();
});
