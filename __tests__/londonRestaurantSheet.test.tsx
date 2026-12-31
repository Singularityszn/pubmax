// @vitest-environment jsdom

// The London restaurant layer from the shell's side: the pack is read once,
// when it is first wanted, the drawn list is new only when the restaurants on
// it change, and the sheet a tapped restaurant opens says what the map knows
// and where that came from. The menu is a separate read for one place.

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import LondonRestaurantSheet from "@/components/map/LondonRestaurantSheet";
import { useLondonRestaurants } from "@/components/map/useLondonRestaurants";
import { useReleaseLondonVenueSelection } from "@/components/map/useCoffeePilotCafes";
import { londonVenueSelection } from "@/lib/pubMap";
import { LONDON_RESTAURANT_PACK_PATH } from "@/lib/londonRestaurants";

const ROOT = resolve(__dirname, "..");

const container = document.createElement("div");
const root = createRoot(container);

const layerInput = {
  isLondon: true,
  restaurantKindVisible: false,
  experienceLens: "all",
  lensOwnsMap: false,
  held: false,
  zoom: 13,
  selectedIsCafe: false,
} satisfies Omit<Parameters<typeof useLondonRestaurants>[0], "selectedVenueId">;

function RestaurantLayer({ wanted, selected, fullLayer, zoom = layerInput.zoom }: { wanted: boolean; selected?: string; fullLayer?: boolean; zoom?: number }) {
  const read = useLondonRestaurants({ ...layerInput, zoom, held: !wanted, selectedVenueId: selected ?? "", restaurantKindVisible: fullLayer ?? !selected });
  const furnival = read.byId.get("venue-osm-n25496840");
  return createElement(
    "div",
    { "data-status": read.status, "data-count": read.restaurants.length },
    furnival ? createElement(LondonRestaurantSheet, { restaurant: furnival }) : null,
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.append(container);
});

afterEach(async () => {
  await act(async () => root.render(null));
  container.remove();
  vi.unstubAllGlobals();
});

function stubPack(answer: () => "ok" | "down") {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (answer() === "down") return new Response("down", { status: 503 });
    if (String(input).startsWith("/api/venue/")) return Response.json({ total: 0, matches: 0, items: [] });
    const body = readFileSync(join(ROOT, "public", String(input).replace(/^\//, "")), "utf8");
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

it("reads nothing until the layer is wanted, then reads the pack once", async () => {
  const fetchMock = stubPack(() => "ok");

  await act(async () => root.render(createElement(RestaurantLayer, { wanted: false })));
  expect(fetchMock).not.toHaveBeenCalled();
  expect(container.querySelector("[data-status]")?.getAttribute("data-status")).toBe("idle");

  await act(async () => root.render(createElement(RestaurantLayer, { wanted: true })));
  await act(async () => root.render(createElement(RestaurantLayer, { wanted: false })));
  await act(async () => root.render(createElement(RestaurantLayer, { wanted: true })));

  expect(fetchMock.mock.calls.filter(([url]) => url === LONDON_RESTAURANT_PACK_PATH)).toHaveLength(1);
  const layer = container.querySelector("[data-status]");
  expect(layer?.getAttribute("data-status")).toBe("ready");
  expect(Number(layer?.getAttribute("data-count"))).toBeGreaterThan(1000);
});

it("credits OSM without adding prices or an alcohol claim", async () => {
  stubPack(() => "ok");

  await act(async () => root.render(createElement(RestaurantLayer, { wanted: true })));

  const sheet = container.querySelector("[data-london-restaurant='venue-osm-n25496840']");
  expect(sheet?.querySelector("h2")?.textContent).toBe("26 Furnival Street");
  expect(sheet?.textContent).toContain("Restaurant");
  expect(sheet?.textContent).toContain("26, Furnival Street, London, EC4A 1JS");
  expect(sheet?.textContent).not.toContain("serves alcohol");
  expect(sheet?.querySelector("a[href=\"https://www.openstreetmap.org/node/25496840\"]")).not.toBeNull();
  expect(sheet?.textContent).not.toContain("logged");
  expect(sheet?.textContent).not.toMatch(/£\d/);
  const credit = sheet?.querySelector("a[href='https://www.openstreetmap.org/copyright']");
  expect(credit?.textContent).toBe("OpenStreetMap contributors");
});

const mountain = {
  id: "venue-osm-w217876210", name: "Mountain", address: "16-18 Beak Street", kind: "restaurant",
  borough: "Westminster", lat: 51.51198, lng: -0.13822,
} as const;
const menuItem = {
  name: "Reserve Extra Brut", section: "Champagne", pricePence: 9700, size: null,
  read: "2026-12-28", note: "The food menu lists a discretionary 12.5% service charge.",
};

it("shows the selected restaurant’s menu, then clears it when another place opens", async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ total: 1, matches: 1, items: [menuItem] }))
    .mockResolvedValueOnce(Response.json({ total: 0, matches: 0, items: [] }));
  vi.stubGlobal("fetch", request);
  await act(async () => root.render(createElement(LondonRestaurantSheet, { restaurant: mountain })));
  expect(request.mock.calls[0]?.[0]).toBe("/api/venue/venue-osm-w217876210/drinks");
  const trigger = container.querySelector<HTMLButtonElement>("button[aria-expanded]");
  expect(trigger?.textContent).toContain("Drinks menu");
  expect(trigger?.getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelector(".restaurantDrinkList")?.closest("[hidden]")).toBeNull();
  expect(container.textContent).toContain("Reserve Extra Brut");
  expect(container.textContent).toContain("£97.00");
  expect(container.textContent).toContain("12.5%");
  expect(container.textContent).not.toMatch(/bottle|pint/i);
  const other = { ...mountain, id: "venue-osm-n25496840", name: "26 Furnival Street" };
  await act(async () => root.render(createElement(LondonRestaurantSheet, { restaurant: other })));
  expect(container.textContent).not.toMatch(/Drinks menu|Extra Brut|£97/);
});

it.each([
  ["Rosé 2020 MAGNUM", "Magnum", "Rosé 2020"],
  ["Barolo Ravera, Elvio Cogno, Piemonte, 2019, Magnum", "1.5L Magnum", "Barolo Ravera, Elvio Cogno, Piemonte, 2019"],
  ["Magnum Reserve", "Bottle", "Magnum Reserve"],
  ["Little Magnum", "175ml", "Little Magnum"],
  ["Americano (8 oz)", "8oz", "Americano"],
  ["Coke Zero (330ml)", "330ml", "Coke Zero"],
  ["Espresso (decaf)", "8oz", "Espresso (decaf)"],
  ["Peroni (0%, 330ml)", "330ml bottle", "Peroni (0%, 330ml)"],
])("prints the measure once without changing the name of %s", async (name, size, label) => {
  const item = { ...menuItem, name, size };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ total: 1, matches: 1, items: [item] })));
  await act(async () => root.render(createElement(LondonRestaurantSheet, { restaurant: mountain })));
  const row = container.querySelector(".restaurantDrinkRow");
  expect(row?.querySelector("span")?.firstChild?.textContent).toBe(label);
  expect(row?.querySelector("small")?.textContent).toBe(size);
  if (/magnum/i.test(name)) expect(row?.textContent?.match(/magnum/gi)).toHaveLength(1);
});

it.each([503, 429])("retries a menu after HTTP %i and keeps the map link usable", async (status) => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response(null, { status }))
    .mockResolvedValueOnce(Response.json({ total: 1, matches: 1, items: [menuItem] })));
  await act(async () => root.render(createElement(LondonRestaurantSheet, { restaurant: mountain })));
  expect(container.textContent).toContain("Try again");
  if (status === 429) expect(container.textContent).toContain("Please wait a minute");
  else expect(container.textContent).toContain("Couldn’t load the drinks menu.");
  expect(container.textContent).toContain("View on OpenStreetMap");
  const retry = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Try again");
  await act(async () => retry!.click());
  expect(container.textContent).toContain("Drinks menu");
});

it("opens a selected place after a failed full-layer read without rejecting it", async () => {
  let response: "ok" | "down" = "down";
  const fetchMock = stubPack(() => response);
  const reject = vi.fn();
  function FailedFullRead() {
    const [selected, setSelected] = useState("");
    const read = useLondonRestaurants({ ...layerInput, restaurantKindVisible: true, selectedVenueId: selected });
    const pick = londonVenueSelection({ selectedVenueId: selected,
      coffee: { lensOn: false, status: "ready", byId: new Map<string, never>() },
      restaurants: { shown: read.mode !== "off", status: read.status, byId: read.byId } });
    useReleaseLondonVenueSelection(pick.release, selected, reject, setSelected);
    return createElement("button", {
      "data-selected": selected,
      "data-status": read.status,
      "data-count": read.restaurants.length,
      onClick: () => setSelected(selected === "venue-osm-n1784593689" ? "venue-osm-n25496840" : "venue-osm-n1784593689"),
    }, pick.restaurant?.name ?? "");
  }
  await act(async () => root.render(createElement(FailedFullRead)));
  expect(container.querySelector("button")?.getAttribute("data-status")).toBe("failed");
  response = "ok";
  await act(async () => container.querySelector("button")?.click());
  expect(reject).not.toHaveBeenCalled();
  expect(container.querySelector("button")?.textContent).toBe("Tayyabs");
  expect(Number(container.querySelector("button")?.getAttribute("data-count"))).toBeGreaterThan(1000);
  expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/packs/"))).toHaveLength(6);
  await act(async () => container.querySelector("button")?.click());
  expect(reject).not.toHaveBeenCalled();
  expect(container.querySelector("button")?.textContent).toBe("26 Furnival Street");
  expect(fetchMock.mock.calls.filter(([url]) => url === LONDON_RESTAURANT_PACK_PATH)).toHaveLength(2);
});
