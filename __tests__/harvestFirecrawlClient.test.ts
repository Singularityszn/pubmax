
import { describe, expect, it, vi } from "vitest";

import {
  createFirecrawlClient,
  createHarvestBudget,
} from "@/lib/harvest/firecrawl";

const noSleep = async () => {};

function okScrape(markdown: string, metadata: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({ success: true, data: { markdown, metadata } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("per-run request budget", () => {
  it("stops sending once the run budget is spent, and says so", async () => {
    const fetchImpl = vi.fn(async () => okScrape("# page"));
    const client = createFirecrawlClient({
      apiKey: "fc-test",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      budget: createHarvestBudget(2),
      sleepImpl: noSleep,
    });
    expect(client).not.toBeNull();

    await client!.scrape("https://example.com/one");
    await client!.scrape("https://example.com/two");
    const third = await client!.scrape("https://example.com/three");

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(third.ok).toBe(false);
    if (third.ok) throw new Error("expected the third scrape to be refused");
    expect(third.failure.reason).toBe("budget-exhausted");
    expect(third.failure.url).toBe("https://example.com/three");
  });

  it("charges retries to the budget, so a retry storm cannot outspend the cap", async () => {
    const fetchImpl = vi.fn(async () => new Response("busy", { status: 429 }));
    const budget = createHarvestBudget(2);
    const client = createFirecrawlClient({
      apiKey: "fc-test",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      budget,
      sleepImpl: noSleep,
    });

    const outcome = await client!.scrape("https://example.com/rate-limited");

    // Two attempts is all the budget allowed, even though three are permitted.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(budget.remaining()).toBe(0);
    expect(outcome.ok).toBe(false);
  });

  it("shares one budget across scrape and search", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith("/search")
        ? new Response(JSON.stringify({ success: true, data: { web: [{ url: "https://a.example" }] } }), { status: 200 })
        : okScrape("# page"),
    );
    const budget = createHarvestBudget(3);
    const client = createFirecrawlClient({
      apiKey: "fc-test",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      budget,
      sleepImpl: noSleep,
    });

    await client!.search("a pub");
    await client!.scrape("https://a.example");
    expect(budget.spent()).toBe(2);
    await client!.search("another pub");
    const refused = await client!.scrape("https://b.example");
    expect(refused.ok).toBe(false);
    if (refused.ok) throw new Error("expected refusal");
    expect(refused.failure.reason).toBe("budget-exhausted");
  });
});

describe("source policy fence", () => {
  it("refuses a URL the harvest policy refuses, before any request or budget spend", async () => {
    const fetchImpl = vi.fn(async () => okScrape("# page"));
    const budget = createHarvestBudget(5);
    const client = createFirecrawlClient({
      apiKey: "fc-test",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      budget,
      sleepImpl: noSleep,
    });

    const outcome = await client!.scrape("http://10.0.0.1/menu");

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error("expected a policy refusal");
    expect(outcome.failure.reason).toBe("policy-refused");
    expect(outcome.failure.attempts).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(budget.spent()).toBe(0);
  });
});

describe("request deadlines", () => {
  it.each(["scrape", "search"] as const)("%s returns a timeout when a transport ignores its aborted signal", async (method) => {
    let signal: AbortSignal | undefined;
    let release!: (response: Response) => void;
    const fetchImpl: typeof fetch = async (_input, init) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => { release = resolve; });
    };
    const budget = createHarvestBudget(1);
    const client = createFirecrawlClient({
      apiKey: "fc-test", fetchImpl, budget, maxAttempts: 1, timeoutMs: 10,
    })!;
    const pending = client[method]("https://example.com/stalled");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const outcome = await Promise.race([
        pending,
        new Promise<"deadline-missed">((resolve) => {
          timer = setTimeout(() => resolve("deadline-missed"), 250);
        }),
      ]);
      expect(outcome).not.toBe("deadline-missed");
      if (outcome === "deadline-missed" || outcome.ok) throw new Error("expected a timeout");
      expect(outcome.failure.reason).toBe("timeout");
      expect(outcome.failure.attempts).toBe(1);
      expect(signal?.aborted).toBe(true);
      expect(budget.spent()).toBe(1);
    } finally {
      clearTimeout(timer);
      release(okScrape("# late response"));
      await pending;
    }
  });
});

// A disposable Firecrawl stand-in on 127.0.0.1, answered by native fetch. Each
// request takes the next handler in order; a request past the list gets a 500.
