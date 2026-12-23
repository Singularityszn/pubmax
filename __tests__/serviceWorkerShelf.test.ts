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

  it("waits for the network when the shelf names no build file", async () => {
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/map", shelvedShell("<p>error page</p>", 0)]], [ASSETS]: held() },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/map");
    expect(await settledWithin(navigation.response!, TIMEOUT_MS - 1)).toBe(false);
    network.resolve(new Response("live map"));
    await navigation.response;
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

  it("dates a launch from its successful navigation even when the CDN has held it for hours", async () => {
    const network = stalledNetwork();
    const entry = shelvedShell("same static entry", 0, 12 * 60 * 60);
    entry.headers.set("content-type", "text/html; charset=utf-8");
    const { listeners } = rolloutWorkerHarness({ entries: {}, pendingResponse: network.pending });
    const listener = listeners.get("fetch")!;
    const first = dispatchFetch(listener, {
      method: "GET", mode: "navigate", url: "https://pubmaxxing.com/app-entry",
    } as Request, Promise.resolve(entry));
    await Promise.all(first.lifetime);

    const launch = navigate(listener, "/app-entry");
    expect(await settledWithin(launch.response!, 0)).toBe(true);
    const cached = (await launch.response) as Response;
    expect(await cached.text()).toBe("same static entry");
    network.resolve(new Response("refresh"));
    await Promise.all(launch.lifetime);
  });

  it("hands a stalled entry to the root when the launch document is too old", async () => {
    const network = stalledNetwork();
    const entry = shelvedShell("old entry", 0);
    entry.headers.set("x-pubmax-entry-saved", String(NOW - 61 * 60_000));
    const { listeners } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/app-entry", entry]] },
      pendingResponse: network.pending,
    });
    const launch = navigate(listeners.get("fetch")!, "/app-entry");
    expect(await settledWithin(launch.response!, TIMEOUT_MS - 1)).toBe(false);
    expect(await settledWithin(launch.response!, 1)).toBe(true);
    const redirect = (await launch.response) as Response;
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe("https://pubmaxxing.com/");
    network.resolve(new Response("late entry"));
    await Promise.all(launch.lifetime);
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

  it("keeps the home page network-first even with a fresh shelf", async () => {
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/", shelvedShell("fresh home", 0)]] },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/");
    expect(await settledWithin(navigation.response!, TIMEOUT_MS - 1)).toBe(false);
    network.resolve(new Response("live home"));
    await navigation.response;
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

  // The page answers as components/OfflineReady.tsx does. A page from an older
  // deploy never answers.
  function openPage(fakeSelf: { clients: { matchAll: unknown } }, urls: string[] | null) {
    fakeSelf.clients.matchAll = vi.fn(async () => [{
      postMessage(message: { type: string }, [port]: MessagePort[]) {
        if (urls && message.type === "pubmax:loaded-files") port?.postMessage({ urls });
      },
    }]);
  }

  it("keeps the files the open map went on to load, and nothing else the page names", async () => {
    const origin = "https://pubmaxxing.com";
    const { fakeSelf, listeners, records } = rolloutWorkerHarness({
      entries: {},
      respond: (path) => {
        if (path.includes("gone.js")) return undefined;
        return basic(path === "/map" ? MAP_HTML : path);
      },
    });
    openPage(fakeSelf, [
      `${origin}/_next/static/chunks/canvas.js?dpl=one`,
      `${origin}/_next/static/chunks/gone.js?dpl=one`,
      `${origin}/vendor/maplibre/6.22.0/abc/maplibre-gl.mjs`,
      `${origin}/map-icons/light.png?v=abc`,
      `${origin}/map-icons/light.png`,
      `${origin}/api/pint-drops`,
      `${origin}/u/you`,
      "https://elsewhere.example/_next/static/chunks/other.js",
      "not a url",
    ]);

    const installed = Promise.all(dispatchLifecycle(listeners.get("install")!));
    vi.useRealTimers();
    await installed;

    expect([...(records.get(ASSETS)?.keys() ?? [])].sort()).toEqual([
      `${origin}/_next/static/chunks/app.js?dpl=one`,
      `${origin}/_next/static/chunks/canvas.js?dpl=one`,
      `${origin}/_next/static/chunks/map.css?dpl=one`,
      `${origin}/map-icons/light.png?v=abc`,
      `${origin}/vendor/maplibre/6.22.0/abc/maplibre-gl.mjs`,
    ]);
  });

  it("installs beside a page from the previous deploy, which never answers", async () => {
    vi.useRealTimers();
    const { fakeSelf, listeners, records } = rolloutWorkerHarness({
      entries: {},
      respond: (path) => basic(path === "/map" ? MAP_HTML : path),
    });
    openPage(fakeSelf, null);

    await Promise.all(dispatchLifecycle(listeners.get("install")!));

    expect(records.get(ASSETS)?.size).toBe(2);
  });

  it("spends no data on build files when the reader asked to save data", async () => {
    const { fakeSelf, listeners, records } = rolloutWorkerHarness({
      entries: {},
      respond: (path) => basic(path === "/map" ? MAP_HTML : path),
    });
    Object.assign(fakeSelf, { navigator: { connection: { saveData: true } } });

    await Promise.all(dispatchLifecycle(listeners.get("install")!));

    expect(records.get(ASSETS)?.size ?? 0).toBe(0);
  });
});
