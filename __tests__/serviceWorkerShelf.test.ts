import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dispatchFetch,
  dispatchLifecycle,
  type Listener,
  rolloutWorkerHarness,
} from "@/__tests__/helpers/serviceWorkerHarness";

const NOW = Date.parse("2026-12-05T21:00:00Z");
const TIMEOUT_MS = 4000;
const SHELF = "pubmax-sw-shell-v2-target";
const ASSETS = "pubmax-sw-swr-target";
// The Flight-only chunk and the noModule polyfill never load on a visit, so
// the worker neither needs nor fetches them.
const MAP_HTML =
  '<link rel="stylesheet" href="/_next/static/chunks/map.css?dpl=one"/>' +
  '<script src="/_next/static/chunks/polyfill.js?dpl=one" noModule=""></script>' +
  '<script src="/_next/static/chunks/app.js?dpl=one" async=""></script>' +
  '<script>self.__next_f.push([1,"I[1,[\\"static/chunks/flight-only.js\\"],\\"default\\"]"])</script>';

function held(): Array<[string, Response]> {
  return [
    ["/_next/static/chunks/map.css?dpl=one", new Response("css")],
    ["/_next/static/chunks/app.js?dpl=one", new Response("app")],
  ];
}

function shelvedShell(body: string, servedAgoMs: number, ageSeconds = 0) {
  return new Response(body, {
    headers: { date: new Date(NOW - servedAgoMs).toUTCString(), age: String(ageSeconds) },
  });
}

function basic(body: string) {
  const response = new Response(body, { headers: { date: new Date(NOW).toUTCString() } });
  Object.defineProperty(response, "type", { value: "basic" });
  return response;
}

function stalledNetwork() {
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>((done) => {
    resolve = done;
  });
  return { pending, resolve };
}

function navigate(listener: Listener, path: string) {
  return dispatchFetch(
    listener,
    { method: "GET", mode: "navigate", url: `https://pubmaxxing.com${path}` } as Request,
  );
}

async function settledWithin(promise: Promise<unknown>, ms: number) {
  let settled = false;
  void promise.then(() => {
    settled = true;
  });
  await vi.advanceTimersByTimeAsync(ms);
  return settled;
}

describe("a return visit to the map", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("answers at once from a shelf inside its hour whose build files are all held", async () => {
    const shelf = shelvedShell(MAP_HTML, 10 * 60_000);
    const network = stalledNetwork();
    const { listeners, records } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/map", shelf]], [ASSETS]: held() },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/map?sel=some-pub");
    expect(await settledWithin(navigation.response!, 0)).toBe(true);
    expect(await navigation.response).toBe(shelf);

    network.resolve(new Response("live map"));
    await Promise.all(navigation.lifetime);
    const stored = records.get(SHELF)?.get("https://pubmaxxing.com/map");
    expect(await stored?.response.text()).toBe("live map");
  });

  it("waits for the network when the shelf names a file the cache no longer holds", async () => {
    const shelf = shelvedShell(MAP_HTML, 10 * 60_000);
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/map", shelf]], [ASSETS]: held().slice(0, 1) },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/map");
    expect(await settledWithin(navigation.response!, TIMEOUT_MS - 1)).toBe(false);
    const live = new Response("live map");
    network.resolve(live);
    expect(await navigation.response).toBe(live);
  });

  it("waits for the network when the shelf is older than its hour", async () => {
    const shelf = shelvedShell(MAP_HTML, 50 * 60_000, 11 * 60);
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/map", shelf]], [ASSETS]: held() },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/map");
    expect(await settledWithin(navigation.response!, TIMEOUT_MS * 5)).toBe(false);
    const live = new Response("live map");
    network.resolve(live);
    expect(await navigation.response).toBe(live);
  });

  it("never answers a town map from the shared shelf at once", async () => {
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/map", shelvedShell(MAP_HTML, 0)]], [ASSETS]: held() },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/map?place=leeds");
    expect(await settledWithin(navigation.response!, TIMEOUT_MS * 5)).toBe(false);
    network.resolve(new Response("live leeds map"));
    await navigation.response;
  });

  it("opens a recent standalone entry without the network and refreshes it in the background", async () => {
    const entry = shelvedShell("first entry", 60_000);
    entry.headers.set("x-pubmax-entry-saved", String(NOW - 60_000));
    const network = stalledNetwork();
    const { listeners, records } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/app-entry", entry]] },
      pendingResponse: network.pending,
    });

    const launch = navigate(listeners.get("fetch")!, "/app-entry");
    expect(await settledWithin(launch.response!, 0)).toBe(true);
    expect(await launch.response).toBe(entry);
    network.resolve(new Response("new entry", { headers: { "content-type": "text/html" } }));
    await Promise.all(launch.lifetime);
    expect(await records.get(SHELF)?.get("https://pubmaxxing.com/app-entry")?.response.text()).toBe("new entry");
  });

  it("keeps an explicit callback out of the installed launch cache", async () => {
    const network = stalledNetwork();
    const entry = shelvedShell("entry", 0);
    entry.headers.set("x-pubmax-entry-saved", String(NOW));
    const { listeners, records } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/app-entry", entry]] },
      pendingResponse: network.pending,
    });
    const callback = navigate(listeners.get("fetch")!, "/app-entry?_authCallback=1");
    expect(await settledWithin(callback.response!, TIMEOUT_MS * 2)).toBe(false);
    const live = new Response("callback", { headers: { "content-type": "text/html" } });
    network.resolve(live);
    expect(await callback.response).toBe(live);
    await Promise.all(callback.lifetime);
    expect(records.get(SHELF)?.get("https://pubmaxxing.com/app-entry")?.response).toBe(entry);
  });

  const homeHtml = `<html data-dpl-id="target">${MAP_HTML.replaceAll("dpl=one", "dpl=target")}</html>`;
  const homeFiles = held().map(([url, file]): [string, Response] => [url.replace("dpl=one", "dpl=target"), file]);

  function home(body = homeHtml, cacheControl = "s-maxage=3600") {
    const page = shelvedShell(body, 60_000);
    page.headers.set("content-type", "text/html; charset=utf-8");
    page.headers.set("cache-control", cacheControl);
    return page;
  }

  it("opens bare home from a complete public shelf and still saves the network answer", async () => {
    const page = home();
    const network = stalledNetwork();
    const { listeners, records } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/", page]], [ASSETS]: homeFiles },
      pendingResponse: network.pending,
    });
    const visit = navigate(listeners.get("fetch")!, "/");
    expect(await settledWithin(visit.response!, 0)).toBe(true);
    expect(await visit.response).toBe(page);

    network.resolve(home("new home"));
    await Promise.all(visit.lifetime);
    expect(await records.get(SHELF)?.get("https://pubmaxxing.com/")?.response.text()).toBe("new home");
  });

  it.each([
    ["a missing script", home(), homeFiles.slice(0, 1)],
    ["an earlier deployment", home(homeHtml.replace("target", "previous")), homeFiles],
    ["a truncated document", home(homeHtml.replace("</html>", "")), homeFiles],
    ["a private document", home(homeHtml, "private"), homeFiles],
    ["a no-store document", home(homeHtml, "no-store"), homeFiles],
  ] as const)("waits for the network on bare home with %s", async (_reason, page, files) => {
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/", page]], [ASSETS]: files },
      pendingResponse: network.pending,
    });
    const visit = navigate(listeners.get("fetch")!, "/");
    expect(await settledWithin(visit.response!, TIMEOUT_MS - 1)).toBe(false);
    const live = home();
    network.resolve(live);
    expect(await visit.response).toBe(live);
  });

  it("serves live home even when the cache is still listing build files", async () => {
    const network = stalledNetwork();
    const { listeners, fakeCaches } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/", home()]], [ASSETS]: homeFiles },
      pendingResponse: network.pending,
    });
    const open = fakeCaches.open;
    const assets = await open(ASSETS);
    const listing = Promise.withResolvers<Request[]>();
    const keys = vi.fn(() => listing.promise);
    fakeCaches.open = async (name) => name === ASSETS ? { ...assets, keys } : open(name);
    const visit = navigate(listeners.get("fetch")!, "/");
    await vi.advanceTimersByTimeAsync(0);
    expect(keys).toHaveBeenCalled();
    const live = home("new release");
    network.resolve(live);
    const answered = await settledWithin(visit.response!, 0);
    listing.resolve(await assets.keys());
    expect(answered).toBe(true);
    expect(await visit.response).toBe(live);
  });

  it("falls back after four seconds for campaign tags without storing the tagged response", async () => {
    const page = home();
    const network = stalledNetwork();
    const { listeners, records } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/", page]], [ASSETS]: homeFiles },
      pendingResponse: network.pending,
    });
    const visit = navigate(listeners.get("fetch")!, "/?utm_source=fixture&utm_medium=qr");
    expect(await settledWithin(visit.response!, TIMEOUT_MS - 1)).toBe(false);
    expect(await settledWithin(visit.response!, 1)).toBe(true);
    expect(await visit.response).toBe(page);
    network.resolve(home("campaign"));
    await Promise.all(visit.lifetime);
    expect(records.get(SHELF)?.get("https://pubmaxxing.com/")?.response).toBe(page);
  });

  it.each([
    "/?_authCallback=1", "/?src=poster", "/?utm_source=fixture&src=poster",
    "/?utm_source=fixture&code=one", "/?utm_unknown=value",
  ])("never replaces %s with home or saves it as home", async (path) => {
    const page = home();
    const network = stalledNetwork();
    const { listeners, records } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/", page]], [ASSETS]: homeFiles },
      pendingResponse: network.pending,
    });
    const visit = navigate(listeners.get("fetch")!, path);
    expect(await settledWithin(visit.response!, TIMEOUT_MS * 2)).toBe(false);
    const live = home("callback");
    network.resolve(live);
    expect(await visit.response).toBe(live);
    await Promise.all(visit.lifetime);
    expect(records.get(SHELF)?.get("https://pubmaxxing.com/")?.response).toBe(page);
  });

  it("holds every build file the shelved map loads by itself once it installs", async () => {
    const { listeners, records } = rolloutWorkerHarness({
      entries: {},
      respond: (path) => basic(path === "/map" ? MAP_HTML : path),
    });

    await Promise.all(dispatchLifecycle(listeners.get("install")!));

    expect([...(records.get(ASSETS)?.keys() ?? [])].sort()).toEqual([
      "https://pubmaxxing.com/_next/static/chunks/app.js?dpl=one",
      "https://pubmaxxing.com/_next/static/chunks/map.css?dpl=one",
    ]);
  });

  it("reuses only unchanged immutable chunks when a deployment changes", async () => {
    const path = "/_next/static/chunks/15m4o9gv6qsb6.css";
    const old = basic("held");
    Object.defineProperty(old, "url", { value: `https://pubmaxxing.com${path}?dpl=old` });
    old.headers.set("cache-control", "public, max-age=31536000, immutable");
    old.headers.set("content-type", "text/css");
    const { listeners, records, doFetch } = rolloutWorkerHarness({
      entries: { "pubmax-sw-swr-previous": [[`${path}?dpl=old`, old]] },
      respond: (url) => basic(url === "/map" ? `<link rel="stylesheet" href="${path}?dpl=new"/>` : "fresh"),
    });

    await Promise.all(dispatchLifecycle(listeners.get("install")!));
    const key = `https://pubmaxxing.com${path}?dpl=new`;
    expect(await records.get(ASSETS)?.get(key)?.response.text()).toBe("held");
    doFetch.mockClear();
    for (const url of [key + "&mode=other", key.replace("15m4", "25m4")]) {
      const event = dispatchFetch(listeners.get("fetch")!, new Request(url));
      await event.response;
      await Promise.all(event.lifetime);
    }
    expect(doFetch).toHaveBeenCalledTimes(2);
  });

  it("keeps the new build's own files after a deploy, however many old ones are held", async () => {
    const own = Array.from({ length: 27 }, (_, n) => `/_next/static/chunks/new-${n}.js?dpl=two`);
    const old = Array.from({ length: 190 }, (_, n) => `/_next/static/chunks/old-${n}.js?dpl=one`);
    const html = own.map((url) => `<script src="${url}" async=""></script>`).join("");
    const { listeners, records } = rolloutWorkerHarness({
      entries: { "pubmax-sw-swr-previous": old.map((url) => [url, new Response("old")]) },
      respond: (path) => basic(path === "/map" ? html : path),
    });
    await Promise.all(dispatchLifecycle(listeners.get("install")!));
    await Promise.all(dispatchLifecycle(listeners.get("activate")!));
    for (let n = 0; n < 41; n += 1) {
      const chunk = new Request(`https://pubmaxxing.com/_next/static/chunks/later-${n}.js?dpl=two`);
      const load = dispatchFetch(listeners.get("fetch")!, chunk);
      await load.response;
      await Promise.all(load.lifetime);
    }

    const current = [...records.get(ASSETS)!.keys()];
    expect(own.filter((url) => !current.includes(`https://pubmaxxing.com${url}`))).toEqual([]);
    const previous = [...records.get("pubmax-sw-swr-previous")!.keys()];
    expect(previous).toHaveLength(200 - own.length);
    expect(previous.at(-1)).toContain("old-189.js");
  });
});
