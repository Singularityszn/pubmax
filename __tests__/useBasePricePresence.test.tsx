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

it("keeps an overlapping map read in flight and asks only for new or changed pubs beside it", async () => {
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
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0]?.[1].signal.aborted).toBe(false);
  const second = new URL(fetcher.mock.calls[1]?.[0], "https://example.test");
  expect(second.searchParams.getAll("venueId")).toEqual([ids[1], "venue-uk-n200"]);
  await act(async () => {
    first.resolve(Response.json({ presence: Object.fromEntries(ids.map(id => [id, "absent"])) }));
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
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
      const waiting: { asked: string[]; answer: PromiseWithResolvers<Response> }[] = [];
      let limited = false;
      let recheckDue = false;
      vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
        const answer = Promise.withResolvers<Response>();
        waiting.push({ asked: new URL(String(input), "http://localhost").searchParams.getAll("venueId"), answer });
        return answer.promise;
      });
      await act(async () => root.render(createElement(View, { ids, evidence: new Map() })));
      const widths: number[] = [];
      while (waiting.length || recheckDue) {
        expect(waiting.length).toBeLessThanOrEqual(2);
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
          else answer.resolve(Response.json({ presence: Object.fromEntries(asked.map((id) => [id, truth(id)])) }));
        });
      }
      expect(shown(), `order ${choices.join("")}`).toEqual(["answered", "unknown", "answered", "answered"]);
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

it("sends nothing more for a view once the rate limit refused its recheck", async () => {
  vi.useFakeTimers();
  try {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 429, headers: { "Retry-After": "60" } }));
    vi.stubGlobal("fetch", fetcher);
    const ids = Array.from({ length: 500 }, (_, n) => `venue-uk-n${n}`);
    await act(async () => root.render(createElement(View, { ids, evidence: new Map() })));
    expect(fetcher).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(180_000); });
    const asked = fetcher.mock.calls.flatMap(([input]) => new URL(String(input), "http://localhost").searchParams.getAll("venueId"));
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(asked).not.toContain(ids[400]);
    expect(host.textContent).toBe(Array(500).fill("unknown").join(","));
  } finally { vi.useRealTimers(); }
});

it("stops every read in flight when the map goes away", async () => {
  const fetcher = vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined));
  vi.stubGlobal("fetch", fetcher);
  const ids = Array.from({ length: 300 }, (_, n) => `venue-uk-n${n}`);
  await act(async () => root.render(createElement(View, { ids, evidence: new Map() })));
  await act(async () => root.render(null));
  expect(fetcher.mock.calls.map(([, init]) => init?.signal?.aborted)).toEqual([true, true]);
});
