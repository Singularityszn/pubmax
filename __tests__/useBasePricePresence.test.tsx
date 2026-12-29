/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let root: Root;
let host: HTMLDivElement;
let usePresence: typeof import("@/components/map/pubmap/useBasePricePresence").useBasePricePresence;
function View({ ids, evidence }: { ids: string[]; evidence: Map<string, string> }) {
  const result = usePresence(ids, evidence);
  return createElement("output", null, ids.map((id) => result.get(id) ?? "unknown").join(","));
}
beforeEach(async () => {
  vi.resetModules();
  usePresence = (await import("@/components/map/pubmap/useBasePricePresence")).useBasePricePresence;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("reuses completed base-pub reads and refreshes changed evidence", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const ids = new URL(String(input), "http://localhost").searchParams.getAll("venueId");
    return Response.json({ presence: Object.fromEntries(ids.map((id) => [id, "absent"])) });
  });
  vi.stubGlobal("fetch", fetcher);
  const ids = Array.from({ length: 300 }, (_, index) => `venue-uk-n${index}`);
  const evidence = new Map(ids.map((id) => [id, "unchanged"]));
  await act(async () => root.render(createElement(View, { ids, evidence })));
  expect(fetcher.mock.calls.map(([input]) => new URL(String(input), "http://localhost").searchParams.getAll("venueId").length)).toEqual([200, 100]);
  expect(host.textContent?.split(",")[0]).toBe("absent");
  await act(async () => root.render(createElement(View, { ids: [...ids].reverse(), evidence })));
  expect(fetcher).toHaveBeenCalledTimes(2);
  const changed = new Map(evidence);
  changed.set(ids[0]!, "new price");
  await act(async () => root.render(createElement(View, { ids, evidence: changed })));
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it("asks an older server again in its 100-id pieces and keeps that size for the page", async () => {
  const sizes = (calls: unknown[][]) => calls.map(([input]) => new URL(String(input), "http://localhost").searchParams.getAll("venueId").length);
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const ids = new URL(String(input), "http://localhost").searchParams.getAll("venueId");
    if (ids.length > 100) return new Response(null, { status: 400 });
    return Response.json({ presence: Object.fromEntries(ids.map((id) => [id, "absent"])) });
  });
  vi.stubGlobal("fetch", fetcher);
  const ids = Array.from({ length: 300 }, (_, index) => `venue-uk-n${index}`);
  await act(async () => root.render(createElement(View, { ids, evidence: new Map() })));
  expect(sizes(fetcher.mock.calls)).toEqual([200, 100, 100, 100]);
  expect(host.textContent?.split(",").every((value) => value === "absent")).toBe(true);
  const later = Array.from({ length: 150 }, (_, index) => `venue-uk-w${index}`);
  await act(async () => root.render(createElement(View, { ids: later, evidence: new Map() })));
  expect(sizes(fetcher.mock.calls.slice(4))).toEqual([100, 50]);
});

it("does not cache unknown reads", async () => {
  const fetcher = vi.fn(async () => Response.json({ presence: {} }));
  vi.stubGlobal("fetch", fetcher);
  const ids = ["venue-uk-n1"];
  const evidence = new Map([[ids[0]!, "unchanged"]]);
  await act(async () => root.render(createElement(View, { ids, evidence })));
  expect(host.textContent).toBe("unknown");
  await act(async () => root.render(null));
  await act(async () => root.render(createElement(View, { ids, evidence })));
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("checks again once after a rate limit and withholds the estimate until then", async () => {
  vi.useFakeTimers();
  try {
    const ids = ["venue-uk-n25"];
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "60" } }))
      .mockResolvedValueOnce(Response.json({ presence: { [ids[0]!]: "absent" } }));
    vi.stubGlobal("fetch", fetcher);
    await act(async () => root.render(createElement(View, { ids, evidence: new Map() })));
    await act(async () => { await vi.advanceTimersByTimeAsync(59_999); });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe("unknown");
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe("absent");
  } finally { vi.useRealTimers(); }
});

it("cancels a rate-limited read when the price evidence changes", async () => {
  vi.useFakeTimers();
  try {
    const ids = ["venue-uk-n25"];
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "60" } }))
      .mockResolvedValue(Response.json({ presence: { [ids[0]!]: "present" } }));
    vi.stubGlobal("fetch", fetcher);
    await act(async () => root.render(createElement(View, { ids, evidence: new Map() })));
    const evidence = new Map([[ids[0]!, "community price"]]);
    await act(async () => root.render(createElement(View, { ids, evidence })));
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe("present");
  } finally { vi.useRealTimers(); }
});

it("stops after two refusals and never caches them as absence", async () => {
  vi.useFakeTimers();
  try {
    const fetcher = vi.fn(async () => new Response(null, { status: 429, headers: { "Retry-After": "60" } }));
    vi.stubGlobal("fetch", fetcher);
    await act(async () => root.render(createElement(View, { ids: ["venue-uk-n25"], evidence: new Map() })));
    await act(async () => { await vi.advanceTimersByTimeAsync(180_000); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe("unknown");
  } finally { vi.useRealTimers(); }
});

it("never restores an older absence after a report appeared and the local signal cleared", async () => {
  const id = "venue-uk-n25";
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ presence: { [id]: "absent" } }))
    .mockResolvedValueOnce(Response.json({ presence: { [id]: "present" } }))
    .mockResolvedValueOnce(Response.json({ presence: { [id]: "present" } }));
  vi.stubGlobal("fetch", fetcher);
  const render = (evidence: Map<string, string>) => act(async () => root.render(createElement(View, { ids: [id], evidence })));
  await render(new Map());
  expect(host.textContent).toBe("absent");
  await render(new Map([[id, "new price"]]));
  await render(new Map());
  expect(host.textContent).toBe("present");
});

it("keeps an overlapping map read in flight and checks only new or changed pubs next", async () => {
  const ids = Array.from({ length: 200 }, (_, n) => "venue-uk-n" + n);
  const first = Promise.withResolvers<Response>();
  const fetcher = vi.fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(Response.json({ presence: { [ids[1]!]: "present", "venue-uk-n200": "absent" } }));
  vi.stubGlobal("fetch", fetcher);
  await act(async () => root.render(createElement(View, { ids, evidence: new Map() })));
  const next = [...ids.slice(1), "venue-uk-n200"];
  const evidence = new Map([[ids[1]!, "new report"]]);
  await act(async () => root.render(createElement(View, { ids: next, evidence })));
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]?.[1].signal.aborted).toBe(false);
  await act(async () => {
    first.resolve(Response.json({ presence: Object.fromEntries(ids.map(id => [id, "absent"])) }));
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  const second = new URL(fetcher.mock.calls[1]?.[0], "https://example.test");
  expect(second.searchParams.getAll("venueId")).toEqual([ids[1], "venue-uk-n200"]);
  expect(host.textContent?.split(",")).toEqual(["present", ...Array(199).fill("absent")]);
});

it("puts the same answers on the pins whatever order the reads answer in", async () => {
  // Four reads of 200 pubs: one answers, one fails, one meets the rate limit once, one is refused as too large.
  const ids = Array.from({ length: 800 }, (_, n) => `venue-uk-n${n}`);
  const read = (id: string) => Math.floor(Number(id.slice(10)) / 200);
  const truth = (id: string) => Number(id.slice(10)) % 3 ? "absent" : "present";
  // Per read: every pub carries the server's answer, or every pub is still unknown.
  const shown = () => {
    const values = host.textContent?.split(",") ?? [];
    return [0, 1, 2, 3].map((group) => {
      const mine = ids.flatMap((id, at) => read(id) === group ? [[id, values[at]] as const] : []);
      if (mine.every(([id, value]) => value === truth(id))) return "answered";
      return mine.every(([, value]) => value === "unknown") ? "unknown" : "mixed";
    });
  };
  vi.useFakeTimers();
  try {
    let choices: number[] = [];
    let orders = 0;
    for (;;) {
      const waiting: { asked: string[]; answer: PromiseWithResolvers<Response>; afterLimit: boolean }[] = [];
      let limited = false;
      let recheckDue = false;
      let answered = false;
      let sentDuringRecheck = 0;
      vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
        if (recheckDue) sentDuringRecheck += 1;
        const answer = Promise.withResolvers<Response>();
        waiting.push({ asked: new URL(String(input), "http://localhost").searchParams.getAll("venueId"), answer, afterLimit: limited });
        return answer.promise;
      });
      await act(async () => root.render(createElement(View, { ids, evidence: new Map() })));
      const widths: number[] = [];
      while (waiting.length || recheckDue) {
        // One read until the view has an answer, two after it, and one at a time after a rate limit.
        expect(waiting.length, `order ${choices.join("")}`).toBeLessThanOrEqual(answered ? 2 : 1);
        expect(waiting.filter((read) => read.afterLimit).length, `order ${choices.join("")}`).toBeLessThanOrEqual(1);
        widths.push(waiting.length + Number(recheckDue));
        const pick = choices[widths.length - 1] ?? 0;
        if (pick === waiting.length) {
          recheckDue = false;
          await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
          continue;
        }
        const [{ asked, answer }] = waiting.splice(pick, 1) as [typeof waiting[number]];
        await act(async () => {
          if (asked.some((id) => read(id) === 1)) answer.reject(new TypeError("connection lost"));
          else if (!limited && asked.includes(ids[400]!)) {
            limited = recheckDue = true;
            answer.resolve(new Response(null, { status: 429, headers: { "Retry-After": "1" } }));
          } else if (asked.length > 100 && asked.some((id) => read(id) === 3)) answer.resolve(new Response(null, { status: 400 }));
          else {
            answered = true;
            answer.resolve(Response.json({ presence: Object.fromEntries(asked.map((id) => [id, truth(id)])) }));
          }
        });
      }
      expect(shown(), `order ${choices.join("")}`).toEqual(["answered", "unknown", "answered", "answered"]);
      // No read leaves while the recheck waits.
      expect(sentDuringRecheck, `order ${choices.join("")}`).toBe(0);
      orders += 1;
      // The next order: change the last choice that still has an untried answer.
      let step = widths.length - 1;
      while (step >= 0 && (choices[step] ?? 0) + 1 >= widths[step]!) step -= 1;
      if (step < 0) break;
      choices = [...Array.from({ length: step }, (_, at) => choices[at] ?? 0), (choices[step] ?? 0) + 1];
      // A new page: no answer in hand and no remembered refusal.
      await act(async () => root.unmount());
      vi.resetModules();
      usePresence = (await import("@/components/map/pubmap/useBasePricePresence")).useBasePricePresence;
      root = createRoot(host);
    }
    expect(orders).toBeGreaterThan(1);
  } finally { vi.useRealTimers(); }
});

it.each(["refused", "answered"] as const)("holds every read behind one recheck after a rate limit, recheck %s", async (recheck) => {
  vi.useFakeTimers();
  try {
    const sent: { asked: string[]; answer: PromiseWithResolvers<Response> }[] = [];
    vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
      const answer = Promise.withResolvers<Response>();
      sent.push({ asked: new URL(String(input), "http://localhost").searchParams.getAll("venueId"), answer });
      return answer.promise;
    });
    const ids = Array.from({ length: 700 }, (_, n) => `venue-uk-n${n}`);
    const answer = (at: number) => act(async () => {
      sent[at]!.answer.resolve(Response.json({ presence: Object.fromEntries(sent[at]!.asked.map((id) => [id, "absent"])) }));
    });
    const refuse = (at: number) => act(async () => {
      sent[at]!.answer.resolve(new Response(null, { status: 429, headers: { "Retry-After": "60" } }));
    });
    const firsts = () => sent.map(({ asked }) => asked[0]);
    await act(async () => root.render(createElement(View, { ids, evidence: new Map() })));
    await answer(0);
    expect(firsts()).toEqual([ids[0], ids[200], ids[400]]);
    // Both reads in flight meet the limit, five seconds apart.
    await refuse(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    await refuse(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(54_999); });
    expect(sent).toHaveLength(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(firsts().slice(3)).toEqual([ids[200]]);
    if (recheck === "refused") {
      await refuse(3);
      await act(async () => { await vi.advanceTimersByTimeAsync(180_000); });
      expect(sent).toHaveLength(4);
      expect(host.textContent).toBe([...Array(200).fill("absent"), ...Array(500).fill("unknown")].join(","));
      return;
    }
    // The limit lifted. The other refused read and the last read follow one at a time.
    await answer(3);
    expect(firsts().slice(4)).toEqual([ids[400]]);
    await answer(4);
    expect(firsts().slice(5)).toEqual([ids[600]]);
    await answer(5);
    expect(host.textContent).toBe(Array(700).fill("absent").join(","));
  } finally { vi.useRealTimers(); }
});

it("sends one read for a view until its first answer, and stops every read when the map goes away", async () => {
  const sent: { asked: string[]; signal: AbortSignal; answer: PromiseWithResolvers<Response> }[] = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const answer = Promise.withResolvers<Response>();
    sent.push({ asked: new URL(String(input), "http://localhost").searchParams.getAll("venueId"), signal: init!.signal!, answer });
    return answer.promise;
  });
  const view = (prefix: string) => Array.from({ length: 500 }, (_, n) => `venue-uk-${prefix}${n}`);
  // A view the reader leaves before its first answer has sent one read.
  await act(async () => root.render(createElement(View, { ids: view("a"), evidence: new Map() })));
  await act(async () => root.render(createElement(View, { ids: view("b"), evidence: new Map() })));
  expect(sent.map(({ asked, signal }) => [asked[0], signal.aborted])).toEqual([["venue-uk-a0", true], ["venue-uk-b0", false]]);
  await act(async () => {
    sent[1]!.answer.resolve(Response.json({ presence: Object.fromEntries(sent[1]!.asked.map((id) => [id, "absent"])) }));
  });
  expect(sent.slice(2).map(({ asked }) => asked[0])).toEqual(["venue-uk-b200", "venue-uk-b400"]);
  await act(async () => root.render(null));
  expect(sent.map(({ signal }) => signal.aborted)).toEqual([true, false, true, true]);
});
