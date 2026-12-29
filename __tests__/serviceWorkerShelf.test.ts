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

const SAVED_AT = "x-pubmax-entry-saved";
const MINUTE_MS = 60_000;
// The live host dates a page it holds by its render, hours before a phone gets it.
const RENDERED_AGO_MS = 457 * MINUTE_MS;

function shelvedShell(body: string, savedAgoMs: number, renderedAgoMs = RENDERED_AGO_MS) {
  return new Response(body, {
    headers: {
      date: new Date(NOW - renderedAgoMs).toUTCString(),
      [SAVED_AT]: String(NOW - savedAgoMs),
    },
  });
}

function basic(body: string) {
  const response = new Response(body, { headers: { date: new Date(NOW).toUTCString() } });
  Object.defineProperty(response, "type", { value: "basic" });
  return response;
}

function stalledNetwork() {
  let resolve!: (response: Response) => void;
  let reject!: (error: Error) => void;
  const pending = new Promise<Response>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { pending, resolve, reject };
}

function navigate(listener: Listener, path: string, tab?: string) {
  return dispatchFetch(
    listener,
    { method: "GET", mode: "navigate", url: `https://pubmaxxing.com${path}` } as Request,
    undefined,
    tab,
  );
}

// A page asks whether the document it runs has been replaced by another build's.
function askReplaced(listener: Listener, tab: string) {
  return new Promise<unknown>((answer) => {
    listener({
      data: { type: "pubmax:held-page-replaced" },
      source: { id: tab },
      ports: [{ postMessage: answer }],
      waitUntil: () => undefined,
    });
  });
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

  it("answers at once from a shelf saved a minute ago, though its page was rendered hours before", async () => {
    const shelf = shelvedShell(MAP_HTML, MINUTE_MS);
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
    const shelf = shelvedShell(MAP_HTML, 10 * MINUTE_MS);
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

  // A stamp from the future is a clock that went back. A shelf an earlier
  // worker saved has no stamp. None of them has a known age.
  it.each([
    ["this browser saved 61 minutes ago", String(NOW - 61 * MINUTE_MS)],
    ["stamped later than now", String(NOW + MINUTE_MS)],
    ["an earlier worker saved with no stamp", null],
    ["whose stamp cannot be read", "yesterday"],
  ])("waits for the network on a shelf %s", async (_shelf, savedAt) => {
    const shelf = shelvedShell(MAP_HTML, 0, 0);
    if (savedAt === null) shelf.headers.delete(SAVED_AT);
    else shelf.headers.set(SAVED_AT, savedAt);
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

  it("counts the hour from each save: the install, then every answer from the network", async () => {
    let renders = 0;
    const { listeners } = rolloutWorkerHarness({
      entries: {},
      respond: (path) => {
        if (path !== "/map") return basic(path);
        const page = basic(`${MAP_HTML}<!--save ${(renders += 1)}-->`);
        page.headers.set("date", new Date(Date.now() - RENDERED_AGO_MS).toUTCString());
        return page;
      },
    });
    const open = async () => {
      const navigation = navigate(listeners.get("fetch")!, "/map");
      const html = await ((await navigation.response) as Response).clone().text();
      await Promise.all(navigation.lifetime);
      return /save (\d+)/.exec(html)?.[1];
    };

    await Promise.all(dispatchLifecycle(listeners.get("install")!));
    vi.setSystemTime(NOW + 59 * MINUTE_MS);
    expect(await open()).toBe("1");
    vi.setSystemTime(NOW + 118 * MINUTE_MS);
    expect(await open()).toBe("2");
    vi.setSystemTime(NOW + 179 * MINUTE_MS);
    expect(await open()).toBe("4");
  });

  // After a deploy the shelf answers with the previous build's page. That page
  // asks, and reloads only when its own load has saved another build's document.
  it.each([
    ["another build's page", MAP_HTML.replaceAll("dpl=one", "dpl=two"), true],
    ["the same build's page, rendered again", `${MAP_HTML}<!--rendered again-->`, false],
    ["nothing, because the network failed", null, false],
  ])("answers a page it opened from the shelf once the network has saved %s", async (_saved, live, replaced) => {
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/map", shelvedShell(MAP_HTML, MINUTE_MS)]], [ASSETS]: held() },
      pendingResponse: network.pending,
    });
    const navigation = navigate(listeners.get("fetch")!, "/map", "tab on the shelf");
    await navigation.response;

    const askedBefore = askReplaced(listeners.get("message")!, "tab on the shelf");
    if (live === null) network.reject(new TypeError("network unavailable"));
    else network.resolve(new Response(live));
    expect(await askedBefore).toBe(replaced);
    expect(await askReplaced(listeners.get("message")!, "tab on the shelf")).toBe(replaced);
    expect(await askReplaced(listeners.get("message")!, "tab the network answered")).toBe(false);
  });

  // The deployment check reloads a page onto another build. The shelf still
  // holds the build the page leaves, and an answer from it would use up the
  // one reload and leave the page there.
  it("answers a reload only after a stall, and never the page load after a page says that it leaves its build", async () => {
    const network = stalledNetwork();
    const { listeners, records } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/map", shelvedShell(MAP_HTML, MINUTE_MS)]], [ASSETS]: held() },
      pendingResponse: network.pending,
    });
    const fetchListener = listeners.get("fetch")!;
    const pastTheStall = TIMEOUT_MS + 1;

    const reload = dispatchFetch(
      fetchListener,
      { method: "GET", mode: "navigate", cache: "no-cache", url: "https://pubmaxxing.com/map" } as Request,
    );
    expect(await settledWithin(reload.response!, TIMEOUT_MS - 1)).toBe(false);
    expect(await settledWithin(reload.response!, 2)).toBe(true);
    expect(await ((await reload.response) as Response).clone().text()).toBe(MAP_HTML);

    // Safari does not mark a reload that a script starts, and the page does
    // not wait for the answer for more than a second.
    const answered = new Promise((answer) => {
      listeners.get("message")!({
        data: { type: "pubmax:held-page-stale" },
        ports: [{ postMessage: answer }],
        waitUntil: () => undefined,
      });
    });
    const unmarked = navigate(fetchListener, "/map");
    expect(await settledWithin(unmarked.response!, pastTheStall)).toBe(false);
    await answered;
    // Still held, for a visit with no network. It has no save time.
    const kept = records.get(SHELF)?.get("https://pubmaxxing.com/map")?.response;
    expect(await kept?.clone().text()).toBe(MAP_HTML);
    expect(kept?.headers.has(SAVED_AT)).toBe(false);

    const next = navigate(fetchListener, "/map");
    expect(await settledWithin(next.response!, pastTheStall)).toBe(false);
    network.resolve(basic("the next build's map"));
    expect(await ((await next.response) as Response).text()).toBe("the next build's map");
    await Promise.all([...reload.lifetime, ...unmarked.lifetime, ...next.lifetime]);
  });

  it("does not hold a page load for an expiry whose cache write never ends", async () => {
    const network = stalledNetwork();
    const { fakeCaches, listeners } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/map", shelvedShell(MAP_HTML, MINUTE_MS)]], [ASSETS]: held() },
      pendingResponse: network.pending,
    });
    const open = fakeCaches.open.bind(fakeCaches);
    fakeCaches.open = async (name: string) => ({ ...(await open(name)), put: () => new Promise<never>(() => undefined) });
    listeners.get("message")!({
      data: { type: "pubmax:held-page-stale" },
      ports: [{ postMessage: () => undefined }],
      waitUntil: () => undefined,
    });

    // The held map still has its save time, because the write has not ended.
    const map = navigate(listeners.get("fetch")!, "/map");
    expect(await settledWithin(map.response!, TIMEOUT_MS * 5)).toBe(false);
    const live = basic("the next build's map");
    network.resolve(live);
    expect(await settledWithin(map.response!, 0)).toBe(true);
    expect(await map.response).toBe(live);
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
    const entry = shelvedShell("first entry", MINUTE_MS);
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

describe("a press of Plan a night from a pub card", () => {
  const PLAN_HTML =
    '<link rel="stylesheet" href="/_next/static/chunks/plan.css?dpl=one"/>' +
    '<script src="/_next/static/chunks/plan.js?dpl=one" async=""></script>';
  const planFiles = (): Array<[string, Response]> => [
    ["/_next/static/chunks/plan.css?dpl=one", new Response("css")],
    ["/_next/static/chunks/plan.js?dpl=one", new Response("js")],
  ];

  // A map page says this when a pub card shows.
  function sayHoldPlan(listener: Listener) {
    const lifetime: Promise<unknown>[] = [];
    listener({ data: { type: "pubmax:hold-plan" }, waitUntil: (work: Promise<unknown>) => lifetime.push(work) });
    return Promise.all(lifetime);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds the Plan page and its build files once, however many cards ask", async () => {
    const { listeners, records, doFetch } = rolloutWorkerHarness({
      entries: {},
      respond: (path) => {
        const answer = basic(path === "/plan" ? PLAN_HTML : path);
        if (path === "/plan") answer.headers.set("content-type", "text/html; charset=utf-8");
        return answer;
      },
    });

    await sayHoldPlan(listeners.get("message")!);

    expect(records.get(SHELF)?.get("https://pubmaxxing.com/plan")?.response.headers.get(SAVED_AT)).toBe(String(NOW));
    expect([...(records.get(ASSETS)?.keys() ?? [])].sort()).toEqual(planFiles().map(([path]) => `https://pubmaxxing.com${path}`));
    expect(doFetch).toHaveBeenCalledTimes(3);
    await sayHoldPlan(listeners.get("message")!);
    expect(doFetch).toHaveBeenCalledTimes(3);
  });

  it("fetches nothing for a person who asked for less data", async () => {
    const { listeners, fakeSelf, doFetch } = rolloutWorkerHarness({ entries: {}, respond: (path) => basic(path) });
    Object.assign(fakeSelf, { navigator: { connection: { saveData: true } } });

    await sayHoldPlan(listeners.get("message")!);

    expect(doFetch).not.toHaveBeenCalled();
  });

  it("answers the press at once from the held page, whatever the query", async () => {
    const shelf = shelvedShell(PLAN_HTML, MINUTE_MS);
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/plan", shelf]], [ASSETS]: planFiles() },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/plan?build=1");

    expect(await settledWithin(navigation.response!, 0)).toBe(true);
    expect(await navigation.response).toBe(shelf);
  });

  it("waits for the network when the warm-up stopped before the last file", async () => {
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { [SHELF]: [["/plan", shelvedShell(PLAN_HTML, MINUTE_MS)]], [ASSETS]: planFiles().slice(0, 1) },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/plan?build=1");

    expect(await settledWithin(navigation.response!, TIMEOUT_MS - 1)).toBe(false);
    const live = new Response("live plan");
    network.resolve(live);
    expect(await navigation.response).toBe(live);
  });

  it("still shows the offline page, not the held form, when the press finds no network", async () => {
    const { listeners } = rolloutWorkerHarness({
      entries: {
        [SHELF]: [["/plan", shelvedShell(PLAN_HTML, MINUTE_MS)], ["/offline.html", new Response("offline page")]],
        [ASSETS]: planFiles(),
      },
    });

    const navigation = navigate(listeners.get("fetch")!, "/plan?build=1");

    expect(await ((await navigation.response) as Response).text()).toBe("offline page");
  });
});
