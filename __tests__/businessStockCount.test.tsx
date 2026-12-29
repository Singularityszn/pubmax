// @vitest-environment jsdom
// The Count on the Stock screen, through the real component and its read hook.
// `stockCount.test.ts` is the table of every order of events for one line.
// These cases hold what the table cannot: the requests the screen sends, and
// that a read that fails after the first one never takes the screen away.
// Here the screen also holds the Log of a line and the pub's supplier orders.

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import BusinessStock from "@/components/business/BusinessStock";

const fetched = vi.hoisted(() => vi.fn());
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: fetched }));
// The list under the Count, as one control that says "the list changed".
vi.mock("@/components/business/StockList", () => ({ default: ({ onChanged }: { onChanged: () => void }) => <button type="button" aria-label="Change the list" onClick={onChanged} /> }));

const LINE = { id: "9a6e010a-e27c-4d01-9a24-9f063a4bab71", name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 30, tied: false,
  countTenths: 30, countedAt: "2026-12-27T10:00:00Z", onHandTenths: 30, lastMove: 5 };
const STOUT = { ...LINE, id: "9a6e010a-e27c-4d01-9a24-9f063a4bab72", name: "Stout", countTenths: 10, onHandTenths: 10, lastMove: 3 };
/** The key of one attempt to save a count, as the route takes it. */
const ATTEMPT = /^count:[A-Za-z0-9._-]{8,114}$/;
/** The Guinness line holding `tenths` with `move` as its newest move. */
const held = (tenths: number, move: number) => ({ ...LINE, countTenths: tenths, onHandTenths: tenths, lastMove: move });
const list = (...lines: unknown[]) => json(200, { ready: true, record: true, lines, fromInvoices: 0 });
const ORDER = { id: "0d6a2eb5-6e74-4340-8335-683cce45362b", supplier: "Fennel & Hart", status: "sent", revision: 2, createdAt: "2026-12-26T10:00:00Z",
  sentAt: "2026-12-26T10:05:00Z", closedAt: null, lines: [{ lineKey: "guinness|11 gal keg", name: "Guinness", pack: "11 gal keg", ordered: 2, received: null }] };
const DRAFT = { ...ORDER, id: "1d6a2eb5-6e74-4340-8335-683cce45362c", status: "draft", revision: 1, sentAt: null,
  lines: [{ ...ORDER.lines[0]!, lineKey: "stout|11 gal keg", name: "Stout" }] };
const alerts = () => [...node.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** Each request waits here until the test answers it. A read is a GET. A count is a PATCH, and so is a change to an order. */
type Call = { path: string; method: string; body: Record<string, unknown> | null; answer: (response: Response | null) => void };
let calls: Call[] = [];
let node: HTMLElement;
let root: Root;
/** The requests of one kind to the stock route, or to another route. The read of one line's record is not among them. */
const sent = (method: string, path = "/api/business/stock") => calls.filter((call) => call.method === method && call.path.split("?")[0] === path && !call.path.includes("&line="));
const answer = async (call: Call, response: Response | null) => { await act(async () => { call.answer(response); }); };
const tap = async (label: string) => { await act(async () => { (node.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).click(); }); };
/** Presses the first button with these words. */
const press = async (words: string) => { await act(async () => { [...node.querySelectorAll<HTMLElement>("button, a")].find((control) => control.textContent === words)!.click(); }); };
const pause = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(600); }); };
const show = async () => { await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); };
/** The one line that says a read the person asked for failed, with its "Try again". */
const told = () => [...node.querySelectorAll('[role="status"]')].some((status) => status.textContent === "We could not load your stock just now.Try again");
/** The first line's count as the screen shows it: "3.1". */
const figure = () => [...node.querySelectorAll("output")].slice(0, 2).map((out) => out.textContent).join("");

beforeEach(async () => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls = [];
  fetched.mockImplementation((path: string, init: { method?: string; body?: string; signal?: AbortSignal }) => new Promise<Response>((resolve, reject) => {
    const failed = () => reject(new Error("offline"));
    init.signal?.addEventListener("abort", failed);
    calls.push({ path, method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) as Record<string, unknown> : null, answer: (response) => (response ? resolve(response) : failed()) });
  }));
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
  await act(async () => { root.render(<BusinessStock venueId="pub-1" pubName="The Zed" ask={{ id: null, turn: 0 }} />); });
  await answer(sent("GET")[0]!, list(LINE, STOUT));
  // Stout is under par. Until the orders are read, nobody knows what is already ordered, so nothing offers to order it.
  expect(node.querySelector(".businessOrders")).toBeNull();
  await answer(sent("GET", "/api/business/orders")[0]!, json(200, { ready: true, orders: [ORDER] }));
  expect(figure()).toBe("3.0");
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  for (const call of calls) call.answer(null);
  node.remove();
  vi.useRealTimers();
  fetched.mockReset();
});

it("keeps the move a count began on when another phone's delivery arrives before the next tap", async () => {
  await tap("A tenth more Guinness");
  // Another phone takes in two packs. The read brings them while this count is not sent yet.
  await show();
  await answer(sent("GET")[1]!, list(held(50, 6), STOUT));
  await tap("A tenth more Guinness");
  await pause();
  // The count was made on 3.0. It names move 5, so the server refuses it and the delivery stands.
  expect(sent("PATCH").map((call) => call.body)).toEqual([{ venueId: "pub-1", id: LINE.id, key: "guinness|11 gal keg", countTenths: 32, seen: 5, attempt: expect.stringMatching(ATTEMPT) }]);
  await answer(sent("PATCH")[0]!, json(409, { code: "STOCK_CHANGED", details: { line: held(50, 6) } }));
  expect(figure()).toBe("5.0");
  expect(alerts()).toEqual(["That count did not save. Tap again."]);
  // The next tap counts from the figure on screen and names the delivery. The refused count was not sent again.
  await tap("A tenth more Guinness");
  await pause();
  expect(sent("PATCH")).toHaveLength(2);
  expect(sent("PATCH")[1]!.body).toMatchObject({ countTenths: 51, seen: 6 });
});

it("sends a count with no answer again only on Retry, with the same key, and never takes a 409 as a saved count", async () => {
  await tap("A tenth more Guinness");
  await pause();
  // The server saved 3.1 as move 6. The answer never arrived.
  await answer(sent("PATCH")[0]!, null);
  expect(alerts()).toEqual(["We could not confirm this count. Retry"]);
  // Nothing goes again by itself.
  await pause();
  expect(sent("PATCH")).toHaveLength(1);
  await press("Retry");
  // The same request goes again: the same count, the same move and the same key. The server books a count once for a key.
  expect(sent("PATCH")[1]!.body).toEqual(sent("PATCH")[0]!.body);
  // Five pints sold since. The server answers 200 with the line as it is now: the count is saved, and no message shows.
  await answer(sent("PATCH")[1]!, json(200, { line: { ...held(30, 11), countTenths: 31 } }));
  expect(figure()).toBe("3.0");
  expect(alerts()).toEqual([]);
  expect(node.textContent).not.toContain("Save all counts before ordering.");
  // A new count has a new key. A 409 says nothing was saved, also when the line holds exactly that count: another phone counted 3.1.
  await tap("A tenth more Guinness");
  await pause();
  expect(sent("PATCH")[2]!.body).toMatchObject({ countTenths: 31, seen: 11 });
  expect(sent("PATCH")[2]!.body!.attempt).not.toBe(sent("PATCH")[0]!.body!.attempt);
  await tap("A tenth more Guinness");
  await answer(sent("PATCH")[2]!, json(409, { code: "STOCK_CHANGED", details: { line: held(31, 12) } }));
  expect(figure()).toBe("3.1");
  expect(alerts()).toEqual(["That count did not save. Tap again."]);
  // The tap made while that count was out is dropped with it. Nothing goes by itself.
  await pause();
  expect(sent("PATCH")).toHaveLength(3);
});

it("shows the line the server answered, keeps a newer line when an older answer or an older read lands after it, and shows a line named away and back", async () => {
  await tap("A tenth more Guinness");
  await pause();
  await show();
  // The read was taken after this count (move 6) and after another phone's delivery (move 7). It lands first.
  await answer(sent("GET")[1]!, list(held(41, 7), STOUT));
  await answer(sent("PATCH")[0]!, json(200, { line: held(31, 6) }));
  expect(figure()).toBe("4.1");
  expect(alerts()).toEqual([]);
  // A count saves while a read is out. The read began before the save and ends after it.
  await tap("A tenth more Guinness");
  await pause();
  await show();
  expect(sent("PATCH")[1]!.body).toMatchObject({ countTenths: 42, seen: 7 });
  await answer(sent("PATCH")[1]!, json(200, { line: held(42, 8) }));
  expect(figure()).toBe("4.2");
  await answer(sent("GET")[2]!, list(held(41, 7), STOUT));
  expect(figure()).toBe("4.2");
  // Another phone names the line away and back, so it has no count and no moves. That read was asked for after the
  // line on screen arrived, so it shows, though its newest move is lower.
  await show();
  await answer(sent("GET")[3]!, list({ ...LINE, countTenths: null, countedAt: null, onHandTenths: null, lastMove: 0 }, STOUT));
  expect(figure()).toBe("0.0");
  expect(node.textContent).toContain("Not counted");
});

it("keeps the screen, each count that is not saved and each Retry when a read fails after the first one", async () => {
  // The Guinness count gets no answer.
  await tap("A tenth more Guinness");
  await pause();
  await answer(sent("PATCH")[0]!, null);
  // The Stout line became another product on another phone, so its count answers 400 and the screen reads the list itself.
  await tap("A tenth more Stout");
  await pause();
  await answer(sent("PATCH")[1]!, json(400, { code: "INVALID_REQUEST" }));
  expect(sent("GET")).toHaveLength(2);
  // That read fails. So does the read when the phone wakes. Nobody asked for either, so the screen says nothing.
  await answer(sent("GET")[1]!, null);
  await show();
  await answer(sent("GET")[2]!, null);
  expect(node.textContent).not.toContain("We could not load your stock");
  // The read after a change to the list fails too. The person made that change, so one line says so. The screen stays.
  await tap("Change the list");
  await answer(sent("GET")[3]!, json(503, {}));
  expect(told()).toBe(true);
  expect(figure()).toBe("3.1");
  expect(alerts()).toEqual(["We could not confirm this count. Retry", "We could not confirm this count. Retry"]);
  // The read that works brings the line as it is now. The count of the old product is dropped, and the other count keeps its Retry.
  await show();
  await answer(sent("GET")[4]!, list(LINE, { ...STOUT, name: "Porter", countTenths: null, countedAt: null, onHandTenths: null, lastMove: 0 }));
  expect(alerts()).toEqual(["We could not confirm this count. Retry", "That count did not save. Tap again."]);
  await press("Retry");
  await answer(sent("PATCH")[2]!, json(200, { line: held(31, 6) }));
  expect(alerts()).toEqual(["That count did not save. Tap again."]);
});

it("says so in one line when the read after the person's own change fails, until a read works, and says nothing for a read nobody asked for", async () => {
  // The phone wakes with no signal. Nobody asked for that read.
  await show();
  await answer(sent("GET")[1]!, null);
  expect(told()).toBe(false);
  // The person changes the list and the read after it fails. The list and the Count stay, with one line above them.
  await tap("Change the list");
  expect(node.textContent).toContain("Updating stock…");
  await pause();
  await answer(sent("GET")[2]!, null);
  expect(told()).toBe(true);
  expect(node.textContent).not.toContain("Updating stock…");
  expect(figure()).toBe("3.0");
  // A read nobody asked for fails after it. The line stays: the list still may not show the change.
  await show();
  await pause();
  await answer(sent("GET")[3]!, json(503, {}));
  expect(told()).toBe(true);
  // "Try again" reads once more. It fails, and the line is back.
  await press("Try again");
  expect(told()).toBe(false);
  expect(node.textContent).toContain("Updating stock…");
  await pause();
  await answer(sent("GET")[4]!, null);
  expect(told()).toBe(true);
  // The next read that works takes the line away, whoever asked for it.
  await show();
  await pause();
  await answer(sent("GET")[5]!, list(held(40, 6), STOUT));
  expect(told()).toBe(false);
  expect(figure()).toBe("4.0");
  // With the list as it is now on screen, a read nobody asked for fails and says nothing.
  await show();
  await pause();
  await answer(sent("GET")[6]!, null);
  expect(told()).toBe(false);
  expect(figure()).toBe("4.0");
});

it("sends one count for a tap that was not sent when the page closes, and then nothing", async () => {
  await tap("A tenth more Guinness");
  await act(async () => { root.unmount(); });
  expect(sent("PATCH").map((call) => call.body)).toEqual([{ venueId: "pub-1", id: LINE.id, key: "guinness|11 gal keg", countTenths: 31, seen: 5, attempt: expect.stringMatching(ATTEMPT) }]);
  const asked = calls.length;
  await answer(sent("PATCH")[0]!, json(400, { code: "INVALID_REQUEST" }));
  await pause();
  expect(calls).toHaveLength(asked);
  root = createRoot(node);
});

it("shows the line a delivery answered, and the next count names that delivery", async () => {
  await press("Log");
  await press("Add a delivery");
  await press("Add to stock");
  expect(sent("POST")[0]!.body).toMatchObject({ id: LINE.id, key: "guinness|11 gal keg", move: { kind: "delivery", tenths: 10 } });
  // The answer is lost. The form stays, and it cannot send while the delivery may have landed.
  await answer(sent("POST")[0]!, null);
  expect((node.querySelector('.businessMoveForm [type="submit"]') as HTMLButtonElement).disabled).toBe(true);
  await press("Try again");
  expect(sent("POST")[1]!.body).toEqual(sent("POST")[0]!.body);
  // Another phone took off 0.1 of waste a moment before. The answer holds the line as it is now, and the screen shows that, not 3.0 plus a pack.
  await answer(sent("POST")[1]!, json(201, { line: held(39, 7) }));
  expect(figure()).toBe("3.9");
  // The delivery is saved, so its form is gone: the same figures cannot go again as a second delivery.
  expect(node.querySelector(".businessMoveForm")).toBeNull();
  // The count that follows names move 7, so it is not refused and nothing is sent twice.
  await tap("A tenth more Guinness");
  await pause();
  expect(sent("PATCH").map((call) => call.body)).toEqual([{ venueId: "pub-1", id: LINE.id, key: "guinness|11 gal keg", countTenths: 40, seen: 7, attempt: expect.stringMatching(ATTEMPT) }]);
  await answer(sent("PATCH")[0]!, json(200, { line: held(40, 8) }));
  expect(figure()).toBe("4.0");
  expect(alerts()).toEqual([]);
  // An older read that ends now changes nothing.
  for (const call of sent("GET").slice(1)) await answer(call, list(LINE, STOUT));
  expect(figure()).toBe("4.0");
});

/** Each draft on screen, as the lines it asks for. */
const drafts = () => [...node.querySelectorAll(".businessOrders article")].filter((article) => article.textContent!.includes("Save this order"))
  .map((article) => [...article.querySelectorAll("li")].map((item) => item.textContent));

it("offers no draft while the orders never loaded, says so with Try again, and shows what the next read brings", async () => {
  await act(async () => { root.unmount(); });
  calls = [];
  root = createRoot(node);
  await act(async () => { root.render(<BusinessStock venueId="pub-1" pubName="The Zed" ask={{ id: null, turn: 0 }} />); });
  // Guinness is 2 packs under par, and a sent order covers them. The stock loads. The read of the orders fails.
  await answer(sent("GET")[0]!, list(held(10, 5)));
  await answer(sent("GET", "/api/business/orders")[0]!, null);
  expect(node.querySelector(".businessOrders")!.textContent).toBe("To orderWe could not load your orders just now.Try again");
  await press("Try again");
  await answer(sent("GET", "/api/business/orders")[1]!, json(200, { ready: true, orders: [ORDER] }));
  expect(node.querySelector(".businessOrders")!.textContent).not.toContain("We could not load your orders");
  expect([...node.querySelectorAll(".businessOrders article")].map((article) => article.getAttribute("aria-label"))).toEqual([expect.stringContaining("Fennel & Hart, Sent")]);
  expect(drafts()).toEqual([]);
});

it("keeps the order as a draft after a lost save until the pub confirms it sent the message", async () => {
  // Do not let an order leave the app until the server has accepted these quantities.
  const draft = [...node.querySelectorAll(".businessOrders article")].find((article) => article.textContent!.includes("Save this order"))!;
  expect(draft.querySelector("a")).toBeNull();
  await press("Save this order");
  expect(sent("POST", "/api/business/orders")).toHaveLength(1);
  await answer(sent("POST", "/api/business/orders")[0]!, null);
  await press("Try again");
  expect(sent("POST", "/api/business/orders")[1]!.body).toEqual(sent("POST", "/api/business/orders")[0]!.body);
  await answer(sent("POST", "/api/business/orders")[1]!, json(201, { id: DRAFT.id, order: DRAFT }));
  const saved = node.querySelector("#business-order-1d6a2eb5-6e74-4340-8335-683cce45362c")!;
  expect(saved.querySelector("a[href^='mailto:']")).not.toBeNull();
  expect(saved.textContent).toContain("Send by WhatsApp");
  expect(sent("PATCH", "/api/business/orders")).toHaveLength(0);
  await press("Mark as sent");
  expect(sent("PATCH", "/api/business/orders").map((call) => call.body)).toEqual([expect.objectContaining({ id: "1d6a2eb5-6e74-4340-8335-683cce45362c", status: "sent" })]);
});

it("asks for no packs of an order that arrived until the stock read after it lands, also when that read fails", async () => {
  // Guinness holds 1.0 against a par of 3.0, and the sent order covers the 2 packs. Only Stout is still to order.
  await show();
  await answer(sent("GET").at(-1)!, list(held(10, 5), STOUT));
  expect(drafts()).toEqual([["2Stout, 11 gal keg"]]);
  // The order arrives one keg short. The save answers 200 and the order shows "Arrived".
  await press("It arrived");
  await tap("One fewer Guinness arrived");
  await press("Add to stock");
  const reads = sent("GET").length;
  await answer(sent("PATCH", "/api/business/orders")[0]!, json(200, { saved: true }));
  expect(node.textContent).toContain("Arrived");
  // The line on screen still holds 1.0. No draft asks for the Guinness again while the stock read is out.
  expect(figure()).toBe("1.0");
  expect(sent("GET")).toHaveLength(reads + 1);
  expect(drafts()).toEqual([["2Stout, 11 gal keg"]]);
  // That read fails. Still no draft for the Guinness.
  await answer(sent("GET").at(-1)!, null);
  expect(drafts()).toEqual([["2Stout, 11 gal keg"]]);
  // The next read that works brings the keg that arrived. Now the screen asks for the one that did not.
  await show();
  await answer(sent("GET").at(-1)!, list(held(20, 6), STOUT));
  expect(figure()).toBe("2.0");
  expect(drafts()).toEqual([["1Guinness, 11 gal keg", "2Stout, 11 gal keg"]]);
});

it("shows the order that arrived, no draft and no \"Nothing is under par.\" while its packs wait for the stock read and nothing else is to order", async () => {
  const toOrder = () => node.querySelector(".businessOrders")!.textContent!;
  // Guinness holds 1.0 against a par of 3.0, the sent order covers the 2 packs, and Stout is at par.
  const stout = { ...STOUT, countTenths: 30, onHandTenths: 30 };
  await show();
  await answer(sent("GET").at(-1)!, list(held(10, 5), stout));
  expect(drafts()).toEqual([]);
  await press("It arrived");
  await press("Add to stock");
  await answer(sent("PATCH", "/api/business/orders")[0]!, json(200, { saved: true }));
  // The Count still holds 1.0. The order that arrived keeps its place, so the part is not empty and says nothing more.
  expect(figure()).toBe("1.0");
  expect(drafts()).toEqual([]);
  expect(toOrder()).toContain("Arrived");
  expect(toOrder()).not.toContain("Nothing is under par.");
  // The stock read after the save fails: the same.
  await answer(sent("GET").at(-1)!, null);
  expect(drafts()).toEqual([]);
  expect(toOrder()).not.toContain("Nothing is under par.");
  // The read that works brings the kegs. Nothing is to order, and the order that arrived is still shown.
  await show();
  await answer(sent("GET").at(-1)!, list(held(30, 6), stout));
  expect(figure()).toBe("3.0");
  expect(drafts()).toEqual([]);
  expect(toOrder()).toContain("Arrived");
});

it("adds nothing itself when an order arrives, and shows what the read brings", async () => {
  // Another phone received this order a moment ago, and this phone has not read that yet. The server answers the same receive as saved.
  await press("It arrived");
  await press("Add to stock");
  const reads = sent("GET").length;
  await answer(sent("PATCH", "/api/business/orders")[0]!, json(200, { saved: true }));
  expect(figure()).toBe("3.0");
  expect(node.textContent).toContain("Arrived");
  expect(sent("GET")).toHaveLength(reads + 1);
  await answer(sent("GET").at(-1)!, list(held(50, 6), STOUT));
  expect(figure()).toBe("5.0");
});

it("does not send a pending count as the next operator on the same device", async () => {
  const { setProviderIdentity } = await import("@/lib/authProviderRevision");
  await tap("A tenth more Guinness");
  try {
    setProviderIdentity("supabase", "next-operator");
    await act(async () => { root.unmount(); });
    root = createRoot(node);
    expect(sent("PATCH")).toHaveLength(0);
  } finally {
    setProviderIdentity("supabase", null);
  }
});

it("never orders received packs again when the reply is lost and the stock read fails", async () => {
  await show();
  await answer(sent("GET").at(-1)!, list(held(10, 5), STOUT));
  await press("It arrived");
  await press("Add to stock");
  await answer(sent("PATCH", "/api/business/orders")[0]!, null);
  await answer(sent("GET").at(-1)!, null);
  const received = { ...ORDER, status: "received", revision: 3, lines: [{ ...ORDER.lines[0], received: 2 }] };
  await answer(sent("GET", "/api/business/orders").at(-1)!, json(200, { ready: true, orders: [received] }));
  expect(node.textContent).toContain("Arrived");
  expect(drafts()).toEqual([["2Stout, 11 gal keg"]]);
  await answer(sent("GET").at(-1)!, list(held(30, 6), STOUT));
  expect(figure()).toBe("3.0");
});

it("does not offer to send a retry already sent on another phone", async () => {
  await press("Save this order");
  const post = sent("POST", "/api/business/orders")[0]!;
  expect(post.body?.includeOrder).toBe(true);
  await answer(post, json(201, { id: DRAFT.id, order: { ...DRAFT, status: "sent", revision: 2, sentAt: ORDER.sentAt } }));
  const order = node.querySelector(`#business-order-${DRAFT.id}`)!;
  expect(order.textContent).toContain("Sent");
  expect(order.querySelector("a")).toBeNull();
  expect(order.textContent).not.toContain("Mark as sent");
});

it("holds an order received on another phone until a fresh count answers the retry", async () => {
  await press("Save this order");
  await answer(sent("POST", "/api/business/orders")[0]!, null);
  await press("Try again");
  const order = { ...DRAFT, status: "received", revision: 3, closedAt: ORDER.sentAt,
    lines: [{ ...DRAFT.lines[0]!, received: 2 }] };
  await answer(sent("POST", "/api/business/orders")[1]!, json(201, { id: order.id, order }));
  expect(drafts()).toEqual([]);
  await answer(sent("GET").at(-1)!, null);
  expect(drafts()).toEqual([]);
  await show();
  await answer(sent("GET").at(-1)!, list(LINE, { ...STOUT, countTenths: 20, onHandTenths: 20, lastMove: 6 }));
  expect(drafts()).toEqual([["1Stout, 11 gal keg"]]);
});

it("leaves a draft unsent when Copy fails", async () => {
  await press("Save this order");
  await answer(sent("POST", "/api/business/orders")[0]!, json(201, { id: DRAFT.id, order: DRAFT }));
  const draft = node.querySelector("#business-order-1d6a2eb5-6e74-4340-8335-683cce45362c")!;
  const writeText = vi.fn().mockRejectedValue(new Error("denied"));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  try {
    await act(async () => { [...draft.querySelectorAll("button")].find((button) => button.textContent === "Copy")!.click(); });
    expect(writeText).toHaveBeenCalledOnce();
    expect(sent("PATCH", "/api/business/orders")).toHaveLength(0);
    expect(draft.querySelector('[role="alert"]')).not.toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("drops a delivery form when another phone changes the product in place", async () => {
  await press("Log");
  await press("Add a delivery");
  await tap("One more Guinness delivered");
  await show();
  await answer(sent("GET").at(-1)!, list({ ...LINE, name: "Cider" }, STOUT));
  expect(node.textContent).toContain("Cider");
  expect(node.querySelector(".businessMoveForm")).toBeNull();
});

it("never offers to retry an older quantity under a changed draft", async () => {
  await press("Save this order");
  await answer(sent("POST", "/api/business/orders")[0]!, null);
  await answer(sent("GET").at(-1)!, list(LINE, { ...STOUT, countTenths: 20, onHandTenths: 20, lastMove: 6 }));
  expect(drafts()).toEqual([["1Stout, 11 gal keg"]]);
  expect(node.querySelector(".businessOrders")!.textContent).not.toContain("Try again");
});

it("reads the list again when the day book sends the person to a line, and lands on the line as it is now", async () => {
  // The page stayed open through service: another phone poured the keg down since this list was read.
  await act(async () => { root.render(<BusinessStock venueId="pub-1" pubName="The Zed" ask={{ id: LINE.id, turn: 1 }} />); });
  expect(sent("GET")).toHaveLength(2);
  expect(node.textContent).toContain("Updating stock…");
  await answer(sent("GET")[1]!, list(held(12, 9), STOUT));
  expect(figure()).toBe("1.2");
  expect(document.activeElement).toBe(node.querySelector(`[data-line="${LINE.id}"]`));
  // The read it asked for fails: the person is told that the figures may be old.
  await act(async () => { root.render(<BusinessStock venueId="pub-1" pubName="The Zed" ask={{ id: null, turn: 2 }} />); });
  await answer(sent("GET")[2]!, null);
  expect([told(), figure(), document.activeElement?.id]).toEqual([true, "1.2", "business-orders"]);
});

it("takes the guide to the live orders heading without creating a draft for fully stocked lines", async () => {
  await act(async () => { root.render(<BusinessStock venueId="pub-1" pubName="The Zed" ask={{ id: null, turn: 0 }}
    setup={{ onClose: vi.fn(), onCosts: vi.fn() }} />); });
  await show();
  await answer(sent("GET").at(-1)!, list(LINE));
  await answer(sent("GET", "/api/business/orders").at(-1)!, json(200, { ready: true, orders: [] }));
  const heading = node.querySelector<HTMLElement>(".businessOrders h2")!;
  expect(heading.textContent).toBe("To order");
  expect(node.querySelector(".businessSetup [aria-controls]")?.getAttribute("aria-controls")).toBe(heading.id);
  heading.scrollIntoView = vi.fn();
  await press("Review orders");
  expect(document.activeElement).toBe(heading);
  expect(drafts()).toEqual([]);
  expect(sent("POST", "/api/business/orders")).toHaveLength(0);
});
