import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  CRAWL_OFFLINE_PACK_MAX_STOPS,
  CRAWL_OFFLINE_PACK_MESSAGE,
  crawlOfflinePackMessage,
  requestCrawlOfflinePack,
  crawlPackAnswer,
} from "@/lib/crawlOfflinePack";

const ORIGIN = "https://pubmaxxing.com";
const PLAN = "3f0c1b8e-2a4d-4c6e-9b7f-1d2e3f4a5b6c";
const PUB_CACHE = "pubmax-sw-crawl-pubs-v1-test";
const FILE_CACHE = "pubmax-sw-crawl-files-v1-test";

type Listener = (event: unknown) => void;

function pubPage(id: string, extraHead = ""): Response {
  return new Response(
    `<html><head>${extraHead}<link rel="stylesheet" href="/_next/static/css/pub.css"></head><body>${id}</body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8", date: new Date().toUTCString() } },
  );
}

function redirectedTo(url: string, response: Response): Response {
  return Object.defineProperties(response, { redirected: { value: true }, url: { value: url } });
}

// A build file the worker's isCacheable accepts: Node's Response reports type
// "default", which a browser never does for a same-origin fetch.
function buildFile(body: BodyInit = "x") {
  return Object.defineProperty(new Response(body), "type", { value: "basic" });
}

/** The real public/sw.js over a Map-backed Cache Storage and a scripted fetch. */
function workerHarness(routes: Record<string, () => unknown>) {
  const listeners = new Map<string, Listener>();
  const stores = new Map<string, Map<string, unknown>>();
  const keyOf = (request: RequestInfo | URL, ignoreSearch = false) => {
    const url = new URL(typeof request === "string" ? request : "url" in request ? request.url : request.href, ORIGIN);
    if (ignoreSearch) url.search = "";
    return url.href;
  };
  const fakeCaches = {
    async open(name: string) {
      let store = stores.get(name);
      if (!store) {
        store = new Map();
        stores.set(name, store);
      }
      const entries = store;
      return {
        async match(request: RequestInfo, options?: { ignoreSearch?: boolean }) {
          const wanted = keyOf(request, options?.ignoreSearch);
          const hit = [...entries].find(([key]) => (options?.ignoreSearch ? keyOf(key, true) : key) === wanted);
          return (hit?.[1] as Response | undefined)?.clone();
        },
        async put(request: RequestInfo, response: unknown) {
          const key = keyOf(request);
          entries.delete(key);
          entries.set(key, response);
        },
        async keys() {
          return [...entries.keys()].map((url) => new Request(url));
        },
        async delete(request: RequestInfo) {
          return entries.delete(keyOf(request));
        },
      };
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name: string) {
      return stores.delete(name);
    },
  };
  const requests: Array<{ url: string; credentials?: string }> = [];
  const doFetch = vi.fn(async (input: RequestInfo) => {
    const url = typeof input === "string" ? input : input.url;
    requests.push({ url, credentials: typeof input === "string" ? undefined : input.credentials });
    const route = routes[new URL(url, ORIGIN).pathname];
    if (!route) throw new TypeError("offline");
    return route();
  });
  const fakeSelf = {
    location: { href: `${ORIGIN}/sw.js?v=test&cache-policy=plan-preview-safe-v2`, origin: ORIGIN },
    registration: { active: null, showNotification: vi.fn() },
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined), matchAll: vi.fn(async () => []), openWindow: vi.fn() },
    addEventListener(type: string, listener: Listener) {
      listeners.set(type, listener);
    },
  };
  const run = (file: string) => Function("self", "caches", "fetch", "importScripts",
    readFileSync(join(process.cwd(), "public", file), "utf8"))(
    fakeSelf,
    fakeCaches,
    doFetch,
    () => run("sw-crawl-pack.js"),
  );
  run("sw.js");
  return { listeners, stores, requests };
}

/** Sends the pack message and returns the worker's answer to the page. */
async function sendPack(listeners: Map<string, Listener>, data: unknown): Promise<unknown> {
  const lifetime: Promise<unknown>[] = [];
  const postMessage = vi.fn();
  listeners.get("message")!({
    data,
    source: { postMessage },
    waitUntil(value: Promise<unknown>) {
      lifetime.push(Promise.resolve(value));
    },
  });
  await Promise.all(lifetime);
  return postMessage.mock.lastCall?.[0];
}

const CSS_ROUTE = { "/_next/static/css/pub.css": () => buildFile() };

async function load(listeners: Map<string, Listener>, url: string): Promise<Response> {
  let answer: Promise<Response> | undefined;
  listeners.get("fetch")!({
    request: { method: "GET", mode: "no-cors", url: `${ORIGIN}${url}` },
    respondWith(value: Promise<Response>) { answer = value; },
    waitUntil() {},
  });
  return answer!;
}

async function navigate(listeners: Map<string, Listener>, url: string): Promise<Response> {
  const answer: { response?: Promise<unknown> } = {};
  listeners.get("fetch")!({
    request: { method: "GET", mode: "navigate", url },
    respondWith(value: Promise<unknown>) {
      answer.response = Promise.resolve(value);
    },
    waitUntil() {},
  });
  return (await answer.response) as Response;
}

describe("crawlOfflinePackMessage", () => {
  it("sends each venue id once, up to the stop limit", () => {
    const ids = Array.from({ length: 20 }, (_, index) => `venue-${index}`);
    const message = crawlOfflinePackMessage(["venue-a", "venue-a", "../admin", "", ...ids], PLAN);
    expect(message?.type).toBe(CRAWL_OFFLINE_PACK_MESSAGE);
    expect(message?.venueIds[0]).toBe("venue-a");
    expect(message?.venueIds).not.toContain("../admin");
    expect(message?.venueIds).toHaveLength(CRAWL_OFFLINE_PACK_MAX_STOPS);
  });

  it("sends nothing when no stop has a usable id", () => {
    expect(crawlOfflinePackMessage(["", "Venue A", "/pubs/x"], PLAN)).toBeNull();
  });
});

describe("requestCrawlOfflinePack", () => {
  it("posts the pack to the controlling worker", () => {
    const postMessage = vi.fn();
    expect(requestCrawlOfflinePack(["venue-a"], PLAN, { serviceWorker: { controller: { postMessage } } })).toBe(true);
    expect(postMessage).toHaveBeenCalledWith({ type: CRAWL_OFFLINE_PACK_MESSAGE, venueIds: ["venue-a"], planId: PLAN });
  });

  it("sends nothing with data saver on, or with no worker in control", () => {
    const postMessage = vi.fn();
    expect(requestCrawlOfflinePack(["venue-a"], PLAN, {
      serviceWorker: { controller: { postMessage } },
      connection: { saveData: true },
    })).toBe(false);
    expect(requestCrawlOfflinePack(["venue-a"], PLAN, { serviceWorker: { controller: null } })).toBe(false);
    expect(requestCrawlOfflinePack(["venue-a"], PLAN, undefined)).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();
  });
});

describe("service worker crawl offline pack", () => {
  it("saves each stop's pub page without cookies, with its stylesheet", async () => {
    const { listeners, stores, requests } = workerHarness({
      "/pubs/venue-a": () => pubPage("venue-a"),
      "/pubs/venue-b": () => pubPage("venue-b"),
      ...CSS_ROUTE,
    });
    await sendPack(listeners, { type: CRAWL_OFFLINE_PACK_MESSAGE, planId: PLAN, venueIds: ["venue-a", "venue-b"] });

    expect([...stores.get(PUB_CACHE)!.keys()]).toEqual([
      `${ORIGIN}/pubs/venue-a`,
      `${ORIGIN}/pubs/venue-b`,
    ]);
    expect(requests.filter((request) => request.url.includes("/pubs/")).every(
      (request) => request.credentials === "omit",
    )).toBe(true);
    // One stylesheet shared by both pages is fetched once.
    expect(requests.filter((request) => request.url.endsWith(".css"))).toHaveLength(1);
    expect(stores.get(FILE_CACHE)!.has(`${ORIGIN}/_next/static/css/pub.css`)).toBe(true);
  });

  it("serves a saved stop when the network is gone", async () => {
    let online = true;
    const { listeners } = workerHarness({
      "/pubs/venue-a": () => {
        if (!online) throw new TypeError("offline");
        return pubPage("venue-a");
      },
      ...CSS_ROUTE,
    });
    // With nothing saved, an offline stop has no page to show.
    online = false;
    expect((await navigate(listeners, `${ORIGIN}/pubs/venue-a`)).status).toBe(503);

    online = true;
    await sendPack(listeners, { type: CRAWL_OFFLINE_PACK_MESSAGE, planId: PLAN, venueIds: ["venue-a"] });
    online = false;
    const response = await navigate(listeners, `${ORIGIN}/pubs/venue-a?from=crawl`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("venue-a");
  });

  it("opens the plan's own page without signal, from a copy that no cookie asked for, and says when it has none", async () => {
    let online = true;
    const page = (path: string, answer: () => unknown) => ({ [path]: () => { if (!online) throw new TypeError("offline"); return answer(); } });
    const { listeners, requests } = workerHarness({
      ...page("/pubs/venue-a", () => pubPage("venue-a")), ...page(`/plan/${PLAN}`, () => pubPage("the plan")), ...CSS_ROUTE,
    });
    const ask = (planId: string) => sendPack(listeners, { type: CRAWL_OFFLINE_PACK_MESSAGE, planId, venueIds: ["venue-a"] });
    expect(crawlPackAnswer(["venue-a"], PLAN, await ask(PLAN))).toEqual({ saved: ["venue-a"], gone: [], plan: true });
    expect(await ask("../admin")).toMatchObject({ planId: null, plan: false, saved: ["venue-a"] });
    expect(requests.filter(({ url }) => !url.includes("/_next/")).map(({ url, credentials }) => [new URL(url).pathname, credentials]))
      .toEqual([[`/plan/${PLAN}`, "omit"], ["/pubs/venue-a", "omit"]]);
    online = false;
    expect(await (await navigate(listeners, `${ORIGIN}/plan/${PLAN}#share`)).text()).toContain("the plan");
  });

  it("ignores any other message and any id that is not a venue id", async () => {
    const { listeners, stores, requests } = workerHarness({
      "/pubs/venue-a": () => pubPage("venue-a"),
    });
    await sendPack(listeners, { type: "something-else", venueIds: ["venue-a"] });
    await sendPack(listeners, { type: CRAWL_OFFLINE_PACK_MESSAGE, planId: PLAN, venueIds: ["../admin", "a/b", 7] });
    await sendPack(listeners, "venue-a");
    expect(requests).toHaveLength(0);
    expect(stores.get(PUB_CACHE)?.size ?? 0).toBe(0);
  });

  it("does not save a page from another address, an error or a page that is not HTML, and names a pub that is gone", async () => {
    const redirected = redirectedTo("https://elsewhere.example/pubs/moved", pubPage("moved"));
    const { listeners, stores } = workerHarness({
      "/pubs/venue-moved": () => redirected,
      "/pubs/venue-gone": () => new Response("gone", { status: 404, headers: { "content-type": "text/html" } }),
      "/pubs/venue-broken": () => new Response("broken", { status: 503, headers: { "content-type": "text/html" } }),
      "/pubs/venue-json": () => new Response("{}", { headers: { "content-type": "application/json" } }),
    });
    const ids = ["venue-moved", "venue-gone", "venue-broken", "venue-json"];
    const answer = await sendPack(listeners, { type: CRAWL_OFFLINE_PACK_MESSAGE, planId: PLAN, venueIds: ids });
    expect(crawlPackAnswer(ids, PLAN, answer)).toEqual({ saved: [], gone: ["venue-gone"], plan: false });
    expect(stores.get(PUB_CACHE)?.size ?? 0).toBe(0);
  });

  it("saves the page of a merged pub under the address that the crawl uses", async () => {
    const routes: Record<string, () => unknown> = {
      "/pubs/venue-old": () => redirectedTo(`${ORIGIN}/pubs/venue-new`, pubPage("venue-new")),
      ...CSS_ROUTE,
    };
    const { listeners } = workerHarness(routes);
    const answer = await sendPack(listeners, { type: CRAWL_OFFLINE_PACK_MESSAGE, planId: PLAN, venueIds: ["venue-old"] });
    expect(crawlPackAnswer(["venue-old"], PLAN, answer)?.saved).toEqual(["venue-old"]);
    delete routes["/pubs/venue-old"];
    const page = await navigate(listeners, `${ORIGIN}/pubs/venue-old`);
    // A browser refuses a redirected response for a page load.
    expect(page.redirected).toBe(false);
    expect(await page.text()).toContain("venue-new");
  });

  it("does not fetch a stop again while its saved page is fresh", async () => {
    const { listeners, requests } = workerHarness({ "/pubs/venue-a": () => pubPage("venue-a"), ...CSS_ROUTE });
    const message = { type: CRAWL_OFFLINE_PACK_MESSAGE, planId: PLAN, venueIds: ["venue-a"] };
    await sendPack(listeners, message);
    await sendPack(listeners, message);
    expect(requests.filter((request) => request.url.endsWith("/pubs/venue-a"))).toHaveLength(1);
  });

  it("saves every file a stop's page names, and answers from the pack offline", async () => {
    // As Next writes them: hashed tags with a deployment query, and Flight data
    // that escapes its quotes and leaves out the /_next/ prefix.
    const styles = Array.from({ length: 32 }, (_, index) => `/_next/static/chunks/s${index}.css`);
    const scripts = ["/_next/static/chunks/tag.js", "/_next/static/chunks/flight.js", "/_next/static/immutable/chunks/bare.js"];
    const head = `${styles.map((href) => `<link rel="stylesheet" href="${href}?dpl=1"/>`).join("")}
      <script src="/_next/static/chunks/tag.js?dpl=1" async=""></script><script src="/_next/static/chunks/old.js?dpl=1" noModule=""></script>
      <script>self.__next_f.push([1,"a:\\"/_next/static/chunks/flight.js?dpl=2\\"\\nb:\\"static/immutable/chunks/bare.js\\""])</script>`;
    let online = true;
    const files = Object.fromEntries([...styles, ...scripts].map((path) => [path, () => {
      if (!online) throw new TypeError("offline");
      return buildFile(path);
    }]));
    const { listeners } = workerHarness({ "/pubs/venue-a": () => pubPage("venue-a", head), ...files, ...CSS_ROUTE });
    const answer = await sendPack(listeners, { type: CRAWL_OFFLINE_PACK_MESSAGE, planId: PLAN, venueIds: ["venue-a"] });
    expect(crawlPackAnswer(["venue-a"], PLAN, answer)).toEqual({ saved: ["venue-a"], gone: [], plan: false });
    online = false;
    for (const path of [...styles, ...scripts]) {
      expect(await (await load(listeners, `${path}?dpl=1`)).text(), path).toBe(path);
    }
  });

  it("does not save a stop with a missing file, and tells the page", async () => {
    const { listeners, stores } = workerHarness({
      "/pubs/venue-a": () => pubPage("venue-a", '<script src="/_next/static/chunks/gone.js"></script>'),
      "/pubs/venue-b": () => pubPage("venue-b"),
      "/_next/static/chunks/gone.js": () => new Response("", { status: 404 }),
      ...CSS_ROUTE,
    });
    const ids = ["venue-a", "venue-b"];
    const answer = await sendPack(listeners, { type: CRAWL_OFFLINE_PACK_MESSAGE, planId: PLAN, venueIds: ids });
    expect(crawlPackAnswer(ids, PLAN, answer)).toEqual({ saved: ["venue-b"], gone: [], plan: false });
    expect(crawlPackAnswer(["venue-b"], PLAN, answer)).toBeNull();
    expect([...stores.get(PUB_CACHE)!.keys()]).toEqual([`${ORIGIN}/pubs/venue-b`]);
  });

  it("keeps the pack under its size, this crawl first, and drops files no saved stop names", async () => {
    const megabytes = (count: number) => buildFile("x".repeat(count * 1024 * 1024));
    const { listeners, stores } = workerHarness({
      "/pubs/venue-old": () => pubPage("old", '<script src="/_next/static/chunks/old.js"></script>'),
      "/pubs/venue-new": () => pubPage("new", '<script src="/_next/static/chunks/new.js"></script>'),
      "/_next/static/chunks/old.js": () => megabytes(5),
      "/_next/static/chunks/new.js": () => megabytes(8),
      ...CSS_ROUTE,
    });
    await sendPack(listeners, { type: CRAWL_OFFLINE_PACK_MESSAGE, planId: PLAN, venueIds: ["venue-old"] });
    await sendPack(listeners, { type: CRAWL_OFFLINE_PACK_MESSAGE, planId: PLAN, venueIds: ["venue-new"] });
    expect([...stores.get(PUB_CACHE)!.keys()]).toEqual([`${ORIGIN}/pubs/venue-new`]);
    expect([...stores.get(FILE_CACHE)!.keys()].sort()).toEqual([
      `${ORIGIN}/_next/static/chunks/new.js`,
      `${ORIGIN}/_next/static/css/pub.css`,
    ]);
  });

  it("holds at most 24 stops", async () => {
    const routes: Record<string, () => Response> = { ...CSS_ROUTE };
    for (let index = 0; index < 30; index += 1) routes[`/pubs/venue-${index}`] = () => pubPage(String(index));
    const { listeners, stores } = workerHarness(routes);
    for (let start = 0; start < 30; start += 10) {
      await sendPack(listeners, {
        type: CRAWL_OFFLINE_PACK_MESSAGE,
        venueIds: Array.from({ length: 10 }, (_, offset) => `venue-${start + offset}`),
      });
    }
    const saved = [...stores.get(PUB_CACHE)!.keys()];
    expect(saved).toHaveLength(24);
    // The oldest stops leave first.
    expect(saved[0]).toBe(`${ORIGIN}/pubs/venue-6`);
  });
});

it.each(["error", "redirect", "non-html"])("releases a rejected %s body and still saves the next stop", async (reason) => {
  const cancel = vi.fn();
  const rejected = new Response(new ReadableStream({ cancel }), {
    status: reason === "error" ? 404 : 200,
    headers: { "content-type": reason === "non-html" ? "application/json" : "text/html" },
  });
  if (reason === "redirect") Object.defineProperty(rejected, "redirected", { value: true });
  const { listeners, stores } = workerHarness({
    "/pubs/venue-rejected": () => rejected,
    "/pubs/venue-kept": () => pubPage("kept"),
    ...CSS_ROUTE,
  });
  await sendPack(listeners, { type: CRAWL_OFFLINE_PACK_MESSAGE, planId: PLAN, venueIds: ["venue-rejected", "venue-kept"] });
  expect(cancel).toHaveBeenCalledOnce();
  expect([...stores.get(PUB_CACHE)!.keys()]).toEqual([`${ORIGIN}/pubs/venue-kept`]);
});

it.each(["null body", "failed cancellation"])("continues after rejecting a response with %s", async (kind) => {
  const response = new Response(kind === "null body" ? null : new ReadableStream({
    cancel: async () => { throw new Error("Connection already closed"); },
  }), { status: 404 });
  const { listeners, stores } = workerHarness({
    "/pubs/venue-rejected": () => response,
    "/pubs/venue-kept": () => pubPage("kept"),
    ...CSS_ROUTE,
  });
  await sendPack(listeners, { type: CRAWL_OFFLINE_PACK_MESSAGE, planId: PLAN, venueIds: ["venue-rejected", "venue-kept"] });
  expect([...stores.get(PUB_CACHE)!.keys()]).toEqual([`${ORIGIN}/pubs/venue-kept`]);
});
