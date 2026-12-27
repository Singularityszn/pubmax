// @vitest-environment jsdom

// The tabs screen against the real tabs route and its in-memory store: the money rules that live in
// the screen. A drink sells at the price the pub holds now, a tab just opened stays, a lost round is
// said by its tab's name, and a tab closes only at the total the person read.

import { randomUUID } from "node:crypto";

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  caller: null as string | null,
  fetch: null as null | ((url: string, init: RequestInit) => Promise<Response>),
}));
vi.mock("@/lib/authServer", () => ({
  callerAuthIdentity: async () => (state.caller ? { id: state.caller } : null),
}));
vi.mock("@/lib/venueAliases", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/venueAliases")>(),
  storedVenueIds: async (id: string) => [id],
}));
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: (input: RequestInfo | URL, init?: RequestInit) => state.fetch!(String(input), init ?? {}),
}));

import { GET, PATCH, POST } from "@/app/api/business/tabs/route";
import PubTabs from "@/components/business/PubTabs";
import { PubPricesProvider } from "@/components/business/usePubPrices";
import type { BusinessPrices } from "@/lib/businessPrices";
import { __resetPintDrops } from "@/lib/pintDrops";
import type { BusinessTabs } from "@/lib/pubTabs";
import { __resetPubTabs } from "@/lib/pubTabsStore";
import { __resetVenueOperators, venueOperatorsStore } from "@/lib/venueOperatorsStore";

const PUB = "venue-1yd70c7";
const ORIGIN = "https://pubmaxxing.com";
const ESTRELLA = { field: "Estrella, pint", price: 6.65 };
const NEGRONI = { field: "Negroni, single drink", price: 12 };
type Sent = { method: string; body: Record<string, unknown> | null };

let host: HTMLDivElement;
let root: Root;
let prices: BusinessPrices;
/** Holds a request before the server sees it, until the test lets it go. */
let hold: ((sent: Sent) => Promise<void> | void) | null;
let tabReadsFail: boolean;

async function server(url: string, init: RequestInit): Promise<Response> {
  const [path] = url.split("?") as [string];
  const sent: Sent = { method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null };
  const gone = new Promise<never>((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
  const answer = (async () => {
    await hold?.(sent);
    if (path === "/api/business/prices") return Response.json(prices);
    if (sent.method === "GET") {
      if (tabReadsFail) throw new TypeError("offline");
      return GET(new Request(`${ORIGIN}${url}`));
    }
    return (sent.method === "POST" ? POST : PATCH)(new Request(`${ORIGIN}${path}`, { method: sent.method, body: init.body as string }));
  })();
  return Promise.race([answer, gone]);
}

/** Lets the screen and the server finish what they started, and moves the clock. */
const pass = (ms = 1) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const named = (element: Element) => (element.getAttribute("aria-label") ?? element.textContent ?? "").trim();
const button = (name: string | RegExp) => [...host.querySelectorAll<HTMLButtonElement>("button")]
  .find((candidate) => (typeof name === "string" ? named(candidate) === name : name.test(named(candidate))));
async function tap(name: string | RegExp) {
  const found = button(name);
  if (!found) throw new Error(`No button ${String(name)} in: ${host.textContent}`);
  await act(async () => { found.focus(); found.click(); });
  await pass();
}
async function type(value: string) {
  const input = host.querySelector<HTMLInputElement>("form input")!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => { set.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function openTab(place: string) {
  await tap("Open a tab");
  await type(place);
  await tap("Open");
}
const heading = () => host.querySelector("h3")?.textContent ?? null;
const said = () => [...host.querySelectorAll('[role="alert"], [role="status"]')].map((line) => line.textContent).join(" | ");

/** What the pub's database holds, read as its operator. */
async function held(): Promise<BusinessTabs> {
  return await (await GET(new Request(`${ORIGIN}/api/business/tabs?venueId=${PUB}`))).json() as BusinessTabs;
}
const heldTab = async (place: string) => {
  const all = await held();
  return [...all.open, ...all.closed].find((tab) => tab.label === place) ?? null;
};
/** Another phone of the same pub changes a tab. */
async function otherPhone(place: string, change: Record<string, unknown>) {
  const tab = (await heldTab(place))!;
  const response = await PATCH(new Request(`${ORIGIN}/api/business/tabs`, { method: "PATCH", body: JSON.stringify({ venueId: PUB, key: randomUUID(), id: tab.id, revision: tab.revision, change }) }));
  expect(response.status).toBe(200);
}
const round = (drink: { field: string; price: number }) => ({ type: "add", lines: [{ field: drink.field, name: drink.field, quantity: 1, unitPence: Math.round(drink.price * 100) }] });
/** A gate the test opens by hand. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { opened, open };
}

async function mount() {
  await act(async () => { root.render(<PubPricesProvider venueId={PUB}><PubTabs venueId={PUB} shown onPrices={() => {}} /></PubPricesProvider>); });
  await pass();
}

beforeEach(async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  __resetPintDrops();
  __resetVenueOperators();
  __resetPubTabs();
  const filed = await venueOperatorsStore().claim({ accountId: "alice", venueId: PUB, evidenceKind: "phone", evidenceNote: "Ring the bar" });
  await venueOperatorsStore().setState(filed.id, "verified", filed.createdAt);
  state.caller = "alice";
  // The first call loads the route's own modules from disk. After it, a call needs no real clock.
  await held();
  vi.useFakeTimers();
  state.fetch = server;
  prices = { drinks: [ESTRELLA, NEGRONI], sent: [] };
  hold = null;
  tabReadsFail = false;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  hold = null;
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the tabs screen", () => {
  it("sells a drink at the price the pub holds now, and sees prices that arrive later", async () => {
    await mount();
    await openTab("Table 4");
    prices = { drinks: [{ ...ESTRELLA, price: 6.95 }, NEGRONI], sent: [] };
    await pass(60_000);
    await tap(/^Add Estrella, pint/);
    expect((await heldTab("Table 4"))!.lines).toEqual([{ field: "Estrella, pint", name: "Estrella, pint", quantity: 1, unitPence: 695 }]);
  });

  it("a pub with no prices sees them when it adds them, and is told when one is being checked", async () => {
    prices = { drinks: [], sent: [] };
    await mount();
    expect(host.textContent).toContain("You have no prices yet.");
    prices = { drinks: [], sent: [{ field: "Estrella, pint", price: 6.65, status: "pending" }] };
    await pass(60_000);
    expect(host.textContent).toContain("We’re checking");
    prices = { drinks: [ESTRELLA], sent: [{ field: "Estrella, pint", price: 6.65, status: "accepted" }] };
    await pass(60_000);
    expect(button("Open a tab")).toBeTruthy();
  });

  it("a tab just opened stays on screen when the read after it fails", async () => {
    await mount();
    tabReadsFail = true;
    await openTab("Table 4");
    await pass(20_000);
    expect(heading()).toBe("Table 4");
    expect(host.textContent).not.toContain("That tab is closed now.");
    expect((await held()).open.map((tab) => tab.label)).toEqual(["Table 4"]);
  });

  it("a round lost to another phone is said on the list, by the tab's name", async () => {
    await mount();
    await openTab("Table 4");
    await otherPhone("Table 4", round(NEGRONI));
    const slow = gate();
    hold = ({ method }) => (method === "PATCH" ? slow.opened : undefined);
    await tap(/^Add Estrella, pint/);
    await tap(/^Add Estrella, pint/);
    await tap(/^Add Estrella, pint/);
    await tap("All tabs");
    slow.open();
    await pass();
    expect((await heldTab("Table 4"))!.lines.map((line) => line.field)).toEqual(["Negroni, single drink"]);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Table 4");
  });

  it("the close question never changes its total by itself, and an emptied tab does not close", async () => {
    await mount();
    await openTab("Table 4");
    await tap(/^Add Estrella, pint/);
    await tap("Close tab");
    expect(host.textContent).toContain("Table 4 comes to £6.65.");
    await otherPhone("Table 4", round(ESTRELLA));
    await pass(20_000);
    expect(host.textContent).not.toContain("Table 4 comes to £13.30.");
    expect(said()).toContain("changed");
    expect((await heldTab("Table 4"))!.status).toBe("open");

    await openTabFromList("Bar");
    await tap(/^Add Estrella, pint/);
    await tap("Close tab");
    await tap("Remove Estrella, pint");
    if (button("Close tab")) await tap("Close tab");
    expect((await heldTab("Bar"))!.status).toBe("open");
  });
});

async function openTabFromList(place: string) {
  await tap("All tabs");
  await openTab(place);
}
