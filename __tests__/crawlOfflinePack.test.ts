import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  CRAWL_OFFLINE_PACK_MESSAGE,
  crawlPackAnswer,
} from "@/lib/crawlOfflinePack";

const ORIGIN = "https://pubmaxxing.com";
const PLAN = "3f0c1b8e-2a4d-4c6e-9b7f-1d2e3f4a5b6c";
const PUB_CACHE = "pubmax-sw-crawl-pubs-v1-test";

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

describe("service worker crawl offline pack", () => {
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
});
