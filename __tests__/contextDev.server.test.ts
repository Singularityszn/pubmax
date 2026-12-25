import { describe, expect, it, vi } from "vitest";

import {
  CONTEXT_DEV_MAX_ATTEMPTS,
  createContextDevBudget,
  scrapeMarkdown,
} from "@/lib/contextDev";

const noSleep = async () => {};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function markdownResponse(markdown: string) {
  return jsonResponse({
    url: "https://www.youngs.co.uk/event-finder",
    markdown: { requested: true, success: true, data: markdown },
  });
}

describe("empty successful SDK responses", () => {
  it.each([
    { response: "204 null", make: () => new Response(null, { status: 204 }) },
    { response: "200 empty JSON", make: () => new Response(null, { status: 200, headers: { "content-type": "application/json", "content-length": "0" } }) },
  ])("classifies $response as EMPTY_BODY without retry", async ({ make }) => {
    const fetchImpl = vi.fn(async () => make());
    const sleeps: number[] = [];
    const result = await scrapeMarkdown("https://www.youngs.co.uk/events", {
      env: { CONTEXT_DEV_API_KEY: "key" } as unknown as NodeJS.ProcessEnv,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: async (ms) => { sleeps.push(ms); },
    });
    expect(result.status).toBe("error");
    if (result.status !== "error") throw new Error("expected error");
    expect(result.error.code).toBe("EMPTY_BODY");
    expect(result.error.retryable).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });
});

describe("scrapeMarkdown", () => {

  it("honours Retry-After on 429", async () => {
    // The wait is 7s, deliberately unequal to CONTEXT_DEV_RETRY_BASE_DELAY_MS *
    // attempt (2000ms), so the assertion proves the header was READ rather than
    // matching the ordinary backoff by coincidence.
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ error: "slow down" }, 429, { "retry-after": "7" }),
      )
      .mockResolvedValueOnce(markdownResponse("ok"));
    const sleeps: number[] = [];
    const result = await scrapeMarkdown("https://www.youngs.co.uk", {
      env: { CONTEXT_DEV_API_KEY: "key" } as unknown as NodeJS.ProcessEnv,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
      maxAttempts: 2,
    });
    expect(result.status).toBe("ok");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleeps[0]).toBe(7000);
  });
});

describe("run request budget", () => {
  it("counts retries against the budget and stops sending once it is spent", async () => {
    const fetchImpl = vi.fn(async () => new Response("down", { status: 503 }));
    const budget = createContextDevBudget(2);
    const result = await scrapeMarkdown("https://www.youngs.co.uk", {
      env: { CONTEXT_DEV_API_KEY: "key" } as unknown as NodeJS.ProcessEnv,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: noSleep,
      maxAttempts: CONTEXT_DEV_MAX_ATTEMPTS,
      budget,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(budget.remaining()).toBe(0);
    expect(result.status).toBe("error");
    if (result.status !== "error") throw new Error("expected error");
    // The ceiling stopped the retry, but the 503 is what an operator can act
    // on, so it stays the answer and the budget rides in the message.
    expect(result.error.code).toBe("PROVIDER_UNAVAILABLE");
    expect(result.error.statusCode).toBe(503);
    expect(result.error.message).toContain("No further attempt was made");
  });

  it("sends nothing at all once a shared budget is spent", async () => {
    const fetchImpl = vi.fn(async () => new Response("down", { status: 503 }));
    const budget = createContextDevBudget(1);
    await scrapeMarkdown("https://www.youngs.co.uk/one", {
      env: { CONTEXT_DEV_API_KEY: "key" } as unknown as NodeJS.ProcessEnv,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: noSleep,
      budget,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const second = await scrapeMarkdown("https://www.youngs.co.uk/two", {
      env: { CONTEXT_DEV_API_KEY: "key" } as unknown as NodeJS.ProcessEnv,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: noSleep,
      budget,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(second.status).toBe("error");
    if (second.status !== "error") throw new Error("expected error");
    expect(second.error.code).toBe("BUDGET_EXHAUSTED");
  });
});
