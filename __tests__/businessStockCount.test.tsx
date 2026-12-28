// @vitest-environment jsdom
// The Count on the Stock screen: a count names the move it began on, a saved
// count shows before any read ends, and a read nobody asked for fails quietly.
// A delivery made here does not refuse the next count, and an order that
// arrived adds nothing on screen: the read after it brings the figure.

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import BusinessStock from "@/components/business/BusinessStock";

const fetched = vi.hoisted(() => vi.fn());
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: fetched }));
vi.mock("@/components/business/StockList", () => ({ default: () => null }));

const LINE = { id: "9a6e010a-e27c-4d01-9a24-9f063a4bab71", name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 30, tied: false,
  countTenths: 30, countedAt: "2026-12-27T10:00:00Z", onHandTenths: 30, lastMove: 5 };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ORDER = { id: "0d6a2eb5-6e74-4340-8335-683cce45362b", supplier: "Fennel & Hart", status: "sent", revision: 2, createdAt: "2026-12-26T10:00:00Z",
  sentAt: "2026-12-26T10:05:00Z", closedAt: null, lines: [{ lineKey: "guinness|11 gal keg", name: "Guinness", pack: "11 gal keg", ordered: 2, received: null }] };
/** Each request waits here until the test answers it. A read is a GET. A count is a PATCH, and so is a change to an order. */
type Call = { path: string; method: string; body: Record<string, unknown> | null; answer: (response: Response | null) => void };
let calls: Call[] = [];
let node: HTMLElement;
let root: Root;
const sent = (method: string, path = "/api/business/stock") => calls.filter((call) => call.method === method && call.path.split("?")[0] === path && !call.path.includes("&line="));
const press = async (words: string) => {
  await act(async () => { [...node.querySelectorAll<HTMLElement>("button, a")].find((control) => control.textContent === words)!.click(); });
};
const answer = async (call: Call, response: Response | null) => { await act(async () => { call.answer(response); }); };
const tap = async (label: string) => { await act(async () => { (node.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).click(); }); };
const pause = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(600); }); };
const show = async () => { await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); };
const figure = () => [...node.querySelectorAll("output")].map((out) => out.textContent).join("");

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
  await act(async () => { root.render(<BusinessStock venueId="pub-1" pubName="The Zed" />); });
  await answer(sent("GET")[0]!, json(200, { ready: true, record: true, lines: [LINE], fromInvoices: 0 }));
  await answer(sent("GET", "/api/business/orders")[0]!, json(200, { ready: true, orders: [ORDER] }));
  expect(figure()).toBe("3.0");
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  node.remove();
  vi.useRealTimers();
  fetched.mockReset();
});

it("keeps the move a count began on when another phone's delivery arrives before the next tap", async () => {
  await tap("A tenth more Guinness");
  // Another phone takes in two packs. The read brings them while this count is not sent yet.
  await show();
  await answer(sent("GET")[1]!, json(200, { ready: true, lines: [{ ...LINE, onHandTenths: 50, lastMove: 6 }], fromInvoices: 0 }));
  await tap("A tenth more Guinness");
  await pause();
  // The count was made on 3.0. It names move 5, so the server refuses it and the delivery stands.
  expect(sent("PATCH").map((call) => call.body)).toEqual([{ venueId: "pub-1", id: LINE.id, key: "guinness|11 gal keg", countTenths: 32, seen: 5 }]);
  await answer(sent("PATCH")[0]!, json(409, { code: "STOCK_CHANGED", details: { line: { ...LINE, onHandTenths: 50, lastMove: 6 } } }));
  expect(figure()).toBe("5.0");
  expect(node.querySelector('[role="alert"]')?.textContent).toBe("That count did not save. Tap again.");
  // The next tap counts from the figure on screen and names the delivery.
  await tap("A tenth more Guinness");
  await pause();
  expect(sent("PATCH")[1]!.body).toMatchObject({ countTenths: 51, seen: 6 });
});

it("shows a saved count at once when a read is out, and keeps it when that read fails", async () => {
  await tap("A tenth more Guinness");
  await pause();
  await show();
  await answer(sent("PATCH")[0]!, json(200, { lastMove: 7 }));
  expect(figure()).toBe("3.1");
  // The read that began before the save is dropped, and the stock is read again.
  expect(sent("GET")).toHaveLength(3);
  await answer(sent("GET")[2]!, null);
  expect(figure()).toBe("3.1");
  expect(node.textContent).not.toContain("We could not load your stock");
  // The next count goes on from the saved one.
  await tap("A tenth more Guinness");
  await pause();
  expect(sent("PATCH")[1]!.body).toMatchObject({ countTenths: 32, seen: 7 });
});

it("keeps the screen and a count that did not save when the phone wakes with no signal", async () => {
  await tap("A tenth more Guinness");
  await pause();
  await answer(sent("PATCH")[0]!, null);
  expect(node.querySelector('[role="alert"]')?.textContent).toBe("That count did not save. Retry");
  await show();
  await answer(sent("GET")[1]!, null);
  expect(figure()).toBe("3.1");
  expect(node.querySelector('[role="alert"]')?.textContent).toBe("That count did not save. Retry");
  expect(node.textContent).not.toContain("We could not load your stock");
});

it("saves a count made just after a delivery from this phone, with no refusal on screen", async () => {
  await press("Log");
  await press("Add a delivery");
  await press("Add to stock");
  await answer(sent("POST")[0]!, json(201, { saved: true }));
  // The pack is on screen. The read that brings its move is still out.
  expect(figure()).toBe("4.0");
  await tap("A tenth more Guinness");
  await pause();
  expect(sent("PATCH")[0]!.body).toMatchObject({ countTenths: 41, seen: 5 });
  // The server refuses, and the line holds what the count began on: the later move is the delivery made here. The count goes again on that move.
  await answer(sent("PATCH")[0]!, json(409, { code: "STOCK_CHANGED", details: { line: { ...LINE, onHandTenths: 40, lastMove: 6 } } }));
  expect(node.textContent).not.toContain("That count did not save");
  expect(sent("PATCH")[1]!.body).toMatchObject({ countTenths: 41, seen: 6 });
  await answer(sent("PATCH")[1]!, json(200, { lastMove: 7 }));
  expect(figure()).toBe("4.1");
  expect(sent("PATCH")).toHaveLength(2);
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
  await answer(sent("GET").at(-1)!, json(200, { ready: true, record: true, lines: [{ ...LINE, onHandTenths: 50, lastMove: 6 }], fromInvoices: 0 }));
  expect(figure()).toBe("5.0");
});
