// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PubComparisonCatalogue, PubComparisonResponse } from "@/lib/pubComparison";
import { readComparisonDraft, saveComparisonDraft } from "@/lib/pubComparisonDraft";
import { readComparisonSeed, saveComparisonSeed } from "@/lib/pubComparisonSeed";

const session = vi.hoisted(() => ({ accountRevision: 0, signedIn: false, resolving: false, messages: vi.fn() }));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: session.signedIn ? { id: "account-a" } : null, handle: session.signedIn ? "alice" : null,
    identityResolved: true, accountRevision: session.accountRevision,
    providerAuthState: session.signedIn ? "authenticated" : session.resolving ? "unresolved" : "signed-out",
  }),
}));
vi.mock("@/lib/authedFetch", async (original) => ({
  ...await original<typeof import("@/lib/authedFetch")>(), authedActionJson: session.messages,
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import PubComparisonForm from "@/components/tools/PubComparisonForm";

type Pending = { url: string; init: RequestInit; reply: (response: Response) => void };
let pending: Pending[];
let container: HTMLDivElement;
let root: Root;

const order = [{ category: "beer" as const, drinkLabel: "Guinness", serving: "pint", quantity: 1 }];
const pubs = [
  { id: "venue-a", name: "The Crown", address: "1 High Street", borough: "Sutton" },
  { id: "venue-b", name: "The Crown", address: "2 High Street", borough: "Greenwich" },
];
function catalogue(drinkLabel: string): PubComparisonCatalogue {
  return {
    status: "ready", coverage: "ready", venues: pubs,
    drinks: [{ key: drinkLabel, category: "beer", drinkLabel, serving: "pint" }],
    meetingPoints: [{ id: "big-ben", name: "Big Ben" }],
  };
}
function result(totalPence: number): PubComparisonResponse {
  return {
    status: "ready", completeVenueCount: 2, meetingPoint: null,
    venues: pubs.map((pub) => ({
      ...pub, items: [], knownSubtotalPence: totalPence, totalPence,
      walk: { status: "not-requested", minutes: null, method: null, timing: null },
      mapHref: `/map?sel=${pub.id}`,
    })),
  };
}
function latest(method = "GET"): Pending {
  const request = pending.filter((entry) => (entry.init.method ?? "GET") === method).at(-1);
  expect(request).toBeDefined();
  return request!;
}
async function reply(request: Pending, body: unknown, status = 200) {
  await act(async () => { request.reply(Response.json(body, { status })); });
}
async function click(label: string) {
  const button = [...container.querySelectorAll("button")].find((node) => node.textContent?.trim() === label);
  expect(button, label).toBeTruthy();
  expect(button?.disabled, label).toBe(false);
  await act(async () => { button!.click(); });
}
async function selectChat() {
  session.messages.mockResolvedValueOnce({ response: { ok: true }, body: {
    status: "ready", conversations: [{ id: "thread-one", kind: "group", title: "Our group" }],
  } });
  await click("Load my conversations");
  const select = container.querySelector<HTMLSelectElement>("#comparison-conversation")!;
  expect(select.value).toBe("");
  await act(async () => { select.value = "thread-one"; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
async function selectMeetingPoint(value: string) {
  const select = container.querySelector<HTMLSelectElement>("#comparison-meeting-point")!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
async function render() {
  await act(async () => { root.render(createElement(PubComparisonForm)); });
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  session.accountRevision = 0;
  session.resolving = false;
  session.signedIn = false;
  session.messages.mockReset();
  sessionStorage.clear();
  saveComparisonDraft({ venueIds: ["venue-a", "venue-b"], order }, "guest");
  pending = [];
  vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit = {}) => new Promise<Response>((resolve) => {
    pending.push({ url, init, reply: resolve });
  })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await render();
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("comparison request lifecycle", () => {
  it("can vote on the chosen pubs without prices and drops the link as soon as a pub leaves", async () => {
    session.resolving = true;
    await reply(latest(), { ...catalogue("Guinness"), drinks: [] });
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove Guinness, pint"]')!.click());
    const vote = () => container.querySelector('a[href*="shortlist=1"]');
    expect(vote()?.getAttribute("href")).toBe("/plan?shortlist=1&comparison=venue-a%2Cvenue-b");
    expect(container.querySelector("#comparison-budget")).toBeNull();
    expect(container.textContent).not.toContain("Sign in to let your mates");
    session.resolving = false;
    await render();
    expect(container.textContent).toContain("Sign in to let your mates");
    expect(pending.some(({ init }) => init.method === "POST")).toBe(false);
    await click("Remove");
    expect(vote()).toBeNull();
  });

  it("finds and compares an alternative without replacing three selected pubs", async () => {
    saveComparisonDraft({ venueIds: ["venue-a", "venue-b", "venue-c"], order }, "guest");
    session.accountRevision = 1;
    await render();
    await reply(latest(), catalogue("Guinness"));
    const budget = container.querySelector<HTMLInputElement>("#comparison-budget")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(budget, "24.00");
      budget.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Find nearby pubs for this order");
    const search = latest("POST");
    expect(JSON.parse(search.init.body as string)).toEqual({ nearby: {
      request: { venueIds: ["venue-a", "venue-b", "venue-c"], order }, excludedVenueIds: [], budgetPence: 2400,
    } });
    const origin = result(700).venues[0]!;
    await reply(search, { origin, venues: [{ ...result(600).venues[1], id: "venue-d", name: "The George", distanceKm: 0.11 }] });
    expect(container.querySelector('ul[aria-label="Selected pubs"]')?.children).toHaveLength(3);
    expect(container.textContent).toContain("110 m in a straight line");
    await click("Compare The George");
    const comparison = latest("POST");
    expect(JSON.parse(comparison.init.body as string)).toEqual({ venueIds: ["venue-a", "venue-d"], order });
    sessionStorage.clear();
    await reply(comparison, result(600));
    expect(container.querySelector('ul[aria-label="Selected pubs"]')?.children).toHaveLength(3);
    expect(container.querySelector(".pubComparisonResults")?.textContent).toContain("Order total £6.00");
    expect(document.activeElement?.id).toBe("comparison-result-title");
    expect(readComparisonDraft("guest")).toEqual({ venueIds: ["venue-a", "venue-b", "venue-c"], order, budgetPence: 2400 });
  });

  it.each(["quick", "results"])("keeps one poll after a lost reply and an order edit (%s)", async (view) => {
    session.signedIn = true;
    saveComparisonDraft({ venueIds: ["venue-a", "venue-b"], order }, "account-a");
    await render();
    await reply(latest(), catalogue("Guinness"));
    const removeDrink = () => act(async () => container.querySelector<HTMLButtonElement>('ul[aria-label="Your order"] button')!.click());
    const send = async (lost: boolean) => {
      await selectChat();
      if (lost) session.messages.mockRejectedValueOnce(new TypeError("Connection closed after delivery"));
      else session.messages.mockResolvedValueOnce({ response: { ok: true }, body: {} });
      await click("Send this poll");
      return JSON.parse(session.messages.mock.calls.at(-1)![1].body);
    };
    await removeDrink();
    const first = await send(true);
    expect(container.textContent).toContain("Check the conversation");
    const drinks = container.querySelector<HTMLSelectElement>("#comparison-drink")!;
    await act(async () => { drinks.selectedIndex = 1; drinks.dispatchEvent(new Event("change", { bubbles: true })); });
    await click("Add to order");
    if (view === "quick") await removeDrink();
    else {
      await click("Compare these pubs");
      await reply(latest("POST"), result(700));
      await click("Ask if either pub works");
    }
    expect(container.textContent).toContain("Check the conversation");
    expect(await send(false)).toEqual(first);
    expect(container.textContent).toContain("Poll sent.");
    expect(container.textContent).not.toContain("Check the conversation");
  });

  it("starts a fresh private poll when the same order is compared with a different nearby pub", async () => {
    session.signedIn = true;
    saveComparisonDraft({ venueIds: ["venue-a", "venue-b"], order }, "account-a");
    await render();
    await reply(latest(), catalogue("Guinness"));
    await click("Find nearby pubs for this order");
    const origin = result(700).venues[0]!;
    const alternatives = ["The George", "The Bell"].map((name, index) => ({
      ...result(600).venues[1]!, id: `venue-alt${index}`, name, distanceKm: 0.11,
    }));
    await reply(latest("POST"), { origin, venues: alternatives });
    const sent: string[] = [];
    for (const pub of alternatives) {
      await click(`Compare ${pub.name}`);
      await reply(latest("POST"), { ...result(600), venues: [origin, pub] });
      expect(container.textContent).not.toContain("Poll sent");
      await selectChat();
      session.messages.mockResolvedValueOnce({ response: { ok: true }, body: {} });
      await click("Send this poll");
      expect(container.textContent).toContain("Poll sent");
      const message = JSON.parse(session.messages.mock.calls.at(-1)![1].body);
      expect(message.body).toContain(`/pubs/${pub.id}#ledger`);
      sent.push(message.clientMessageId);
    }
    expect(sent[1]).not.toBe(sent[0]);
  });

  it("discards a nearby search when the order changes", async () => {
    await reply(latest(), catalogue("Guinness"));
    await click("Find nearby pubs for this order");
    const obsolete = latest("POST");
    await act(async () => { container.querySelector<HTMLButtonElement>('ul[aria-label="Your order"] button')!.click(); });
    expect(obsolete.init.signal?.aborted).toBe(true);
    await reply(obsolete, { origin: result(700).venues[0], venues: [{ ...result(600).venues[1], name: "Stale pub", distanceKm: 0.1 }] });
    expect(container.textContent).not.toContain("Stale pub");
  });
  it("restores the exact drink in one request and refreshes the menu when the pubs change", async () => {
    pending.length = 0;
    saveComparisonSeed({ venueId: "venue-a", category: "beer", drinkLabel: "Guinness", serving: "pint" });
    session.accountRevision++;
    await render();
    await reply(latest("POST"), { ...catalogue("Guinness"), request: { venueIds: pubs.map(pub => pub.id), order } });

    expect(pending).toHaveLength(1);
    expect(container.querySelector("#comparison-drink")?.textContent).toContain("Guinness");
    expect(container.querySelector('ul[aria-label="Your order"]')?.textContent).toContain("1 × Guinness, pint");
    await click("Remove");
    expect(latest().url).toContain("venues=venue-b");
    expect(container.querySelector("#comparison-drink")).toBeNull();
  });

  it("lets the reader retry the same serving after a temporary failure without saving it for another account", async () => {
    const seed = { venueId: "venue-a", category: "beer" as const, drinkLabel: "Guinness", serving: "pint" };
    saveComparisonSeed(seed);
    session.accountRevision++;
    await render();
    await reply(latest("POST"), { error: "Too many comparisons. Try again shortly." }, 429);
    expect(readComparisonSeed()).toBeNull();
    expect(container.textContent).toContain("Guinness");
    expect(container.textContent).not.toContain("Selected pub");
    const first = latest("POST");
    await click("Try this drink again");
    const retry = latest("POST");
    expect(retry).not.toBe(first);
    expect(JSON.parse(String(retry.init.body))).toEqual({ seed });
    await reply(retry, { ...catalogue("Guinness"), request: { venueIds: ["venue-a", "venue-b"], order } });
    expect(container.textContent).not.toContain("Try this drink again");
    expect(container.querySelector('ul[aria-label="Your order"]')?.textContent).toContain("1 × Guinness, pint");
  });

  it("drops a failed drink when the reader switches account", async () => {
    saveComparisonSeed({ venueId: "venue-a", category: "beer", drinkLabel: "Old ale", serving: "pint" });
    session.accountRevision++;
    await render();
    await reply(latest("POST"), { error: "Try again shortly." }, 503);
    expect(container.textContent).toContain("Try this drink again");
    session.signedIn = true;
    session.accountRevision++;
    await render();
    expect(container.textContent).not.toContain("Try this drink again");
    expect(container.textContent).not.toContain("Old ale");
    expect(pending.filter(({ init }) => init.method === "POST")).toHaveLength(1);
  });


  it("replaces an old draft with the chosen pub and drink, and lets the guest edit them", async () => {
    saveComparisonSeed({ venueId: "venue-c", category: "beer", drinkLabel: "Guinness", serving: "pint" });
    session.accountRevision = 1;
    await render();
    const start = latest("POST");
    expect(JSON.parse(start.init.body as string)).toEqual({ seed: { venueId: "venue-c", category: "beer", drinkLabel: "Guinness", serving: "pint" } });
    await reply(start, { request: { venueIds: ["venue-c", "venue-b"], order }, venues: [
      { id: "venue-c", name: "Starting pub", address: "3 High Street", borough: "London" }, pubs[1],
    ] });
    expect(container.querySelector('ul[aria-label="Selected pubs"]')?.textContent).toContain("Starting pub");
    expect(container.querySelector('ul[aria-label="Selected pubs"]')?.textContent).not.toContain("1 High Street");
    expect(container.querySelector('ul[aria-label="Your order"]')?.textContent).toContain("1 × Guinness, pint");
    await click("Remove");
    expect(container.querySelectorAll('ul[aria-label="Selected pubs"] li')).toHaveLength(1);
  });
  it("reuses recent prefix results and keeps a search session below six requests", async () => {
    await reply(latest(), catalogue("Guinness"));
    vi.useFakeTimers();
    try {
      const input = container.querySelector<HTMLInputElement>("#comparison-pub-search")!;
      const searchFor = async (query: string) => {
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => { await vi.advanceTimersByTimeAsync(150); });
      };
      for (const query of ["Cr", "Cro", "Crow", "Crown"]) {
        await searchFor(query);
        const search = latest();
        expect(new URL(search.url, "https://pubmaxxing.com").searchParams.get("q")).toBe(query);
        await reply(search, { status: "ready", venues: [{ id: "venue-c", name: "The Crown", area: "Sutton" }] });
      }
      await searchFor("Crow");
      expect(container.querySelector('ul[aria-label="Pub search results"]')?.textContent).toContain("The Crown");
      const searches = pending.filter(({ url }) => url.startsWith("/api/venue-search?"));
      expect(searches).toHaveLength(4);
      expect(searches.length).toBeLessThan(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it("discards an obsolete search response after the query changes", async () => {
    await reply(latest(), catalogue("Guinness"));
    vi.useFakeTimers();
    try {
      const input = container.querySelector<HTMLInputElement>("#comparison-pub-search")!;
      const searchFor = async (query: string) => {
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => { await vi.advanceTimersByTimeAsync(150); });
        return latest();
      };
      const old = await searchFor("Crown");
      const current = await searchFor("George");
      expect(old.init.signal?.aborted).toBe(true);
      await reply(current, { status: "ready", venues: [{ id: "venue-g", name: "George", area: "London" }] });
      await reply(old, { status: "ready", venues: [{ id: "venue-c", name: "Crown", area: "Sutton" }] });
      expect(container.querySelector('ul[aria-label="Pub search results"]')?.textContent).toContain("George");
      expect(container.querySelector('ul[aria-label="Pub search results"]')?.textContent).not.toContain("Crown");
    } finally {
      vi.useRealTimers();
    }
  });

  it("selects a pub through comparison-scoped search", async () => {
    await reply(latest(), catalogue("Guinness"));
    vi.useFakeTimers();
    try {
      const input = container.querySelector<HTMLInputElement>("#comparison-pub-search")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Crown Sutton");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(250); });
      const search = latest();
      const url = new URL(search.url, "https://pubmaxxing.com");
      expect(url.pathname).toBe("/api/venue-search");
      expect(url.searchParams.get("scope")).toBe("pub-comparison");
      expect(url.searchParams.get("q")).toBe("Crown Sutton");
      await reply(search, { status: "ready", venues: [{ id: "venue-c", name: "The Crown", area: "Sutton" }] });
      await click("Add The Crown, Sutton");
      expect(container.querySelector('ul[aria-label="Selected pubs"]')?.textContent).toContain("The Crown, Sutton");
      expect(new URL(latest().url, "https://pubmaxxing.com").searchParams.get("venues"))
        .toBe("venue-a,venue-b,venue-c");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([200, 503])("keeps the newer catalogue after an obsolete status %s response", async (status) => {
    const obsolete = latest();
    expect(obsolete.url).toContain("venue-a%2Cvenue-b");
    expect(obsolete.init.cache).toBe("no-store");
    const remove = container.querySelector<HTMLButtonElement>('ul[aria-label="Selected pubs"] button')!;
    await act(async () => { remove.click(); });
    expect(obsolete.init.signal?.aborted).toBe(true);
    const current = latest();
    expect(current.url).toContain("venues=venue-b");
    expect(current.init.cache).toBe("no-store");
    await reply(current, catalogue("Current lager"));
    expect(container.querySelector("#comparison-drink")?.textContent).toContain("Current lager");
    await reply(obsolete, status === 200 ? catalogue("Obsolete lager") : { error: "Obsolete catalogue failure" }, status);
    expect(container.querySelector("#comparison-drink")?.textContent).toContain("Current lager");
    expect(container.textContent).not.toContain("Obsolete");
    expect(container.textContent).not.toContain("Loading listed drinks");
  });

  it.each([200, 503])("keeps the newer result after an obsolete status %s response", async (status) => {
    await reply(latest(), catalogue("Guinness"));
    await click("Compare these pubs");
    const obsolete = latest("POST");
    expect(obsolete.init.cache).toBe("no-store");
    expect(JSON.parse(obsolete.init.body as string)).toEqual({ venueIds: ["venue-a", "venue-b"], order });
    await selectMeetingPoint("big-ben");
    expect(obsolete.init.signal?.aborted).toBe(true);
    await click("Compare these pubs");
    const current = latest("POST");
    expect(current.init.cache).toBe("no-store");
    expect(JSON.parse(current.init.body as string)).toEqual({ venueIds: ["venue-a", "venue-b"], order, meetingPointId: "big-ben" });
    await reply(current, result(600));
    expect(container.querySelector(".pubComparisonResults")?.textContent).toContain("Order total £6.00");
    await reply(obsolete, status === 200 ? result(500) : { error: "Obsolete comparison failure" }, status);
    expect(container.querySelector(".pubComparisonResults")?.textContent).toContain("Order total £6.00");
    expect(container.textContent).not.toContain("£5.00");
    expect(container.textContent).not.toContain("Obsolete comparison failure");
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
  });

  it("retires catalogue and result requests when the session changes", async () => {
    const initial = latest();
    await reply(initial, catalogue("Guinness"));
    await click("Compare these pubs");
    const obsolete = latest("POST");
    session.accountRevision = 1;
    await render();
    expect(initial.init.signal?.aborted).toBe(true);
    expect(obsolete.init.signal?.aborted).toBe(true);
    await reply(latest(), catalogue("Current lager"));
    await reply(obsolete, result(500));
    expect(container.querySelector(".pubComparisonResults")).toBeNull();
    expect(container.querySelector("#comparison-drink")?.textContent).toContain("Current lager");
  });
});
