// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import CuratedWalkOpening from "@/components/map/route/CuratedWalkOpening";
import { curatedCrawls } from "@/lib/curatedCrawls";

const crawl = curatedCrawls.find((entry) => entry.id === "london-christmas-walk")!;
const preview = () => createElement(CuratedWalkOpening, { name: crawl.name, walk: crawl.walk! });
let host: HTMLDivElement;
let loader: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  loader = document.createElement("div");
  document.body.append(host, loader);
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  host.remove();
  loader.remove();
  vi.unstubAllGlobals();
});

it("serves the numbered route, directions and stops before scripts run", () => {
  host.innerHTML = renderToString(preview());
  expect(host.querySelector('section[aria-label="Walk preview"]')).not.toBeNull();
  expect(host.querySelectorAll("svg text")).toHaveLength(13);
  expect(host.querySelectorAll("ol li")).toHaveLength(13);
  expect(host.querySelector("ol li")?.textContent).toBe("Covent Garden");
  expect(host.querySelector('a[href*="maps"]')?.textContent).toBe("Directions to Covent Garden");
});

it.each(["mapSkeleton", "mapLoading"])("retires after %s releases and never returns during recovery", async (loadingClass) => {
  loader.className = loadingClass;
  host.innerHTML = renderToString(preview());
  await act(async () => { root = hydrateRoot(host, createElement(StrictMode, null, preview())); });
  expect(host.querySelector(".curatedWalkOpening")).not.toBeNull();

  await act(async () => {
    loader.className = "mapLoading";
    loader.append(document.createElement("span"));
  });
  expect(host.querySelector(".curatedWalkOpening")).not.toBeNull();

  await act(async () => loader.remove());
  expect(host.querySelector(".curatedWalkOpening")).toBeNull();

  await act(async () => {
    document.body.append(loader);
    root!.render(createElement(StrictMode, null, preview()));
  });
  expect(host.querySelector(".curatedWalkOpening")).toBeNull();
});

it("retires when hydration arrives after the map is ready", async () => {
  host.innerHTML = renderToString(preview());
  await act(async () => { root = hydrateRoot(host, preview()); });
  expect(host.querySelector(".curatedWalkOpening")).toBeNull();
  await act(async () => {
    loader.className = "mapLoading";
    loader.append(document.createElement("span"));
  });
  expect(host.querySelector(".curatedWalkOpening")).toBeNull();
});
