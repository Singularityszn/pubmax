import { describe, expect, it, vi } from "vitest";

import {
  contextDevUrlRefusal,
  scrapeMarkdown,
} from "@/lib/contextDev";
import type { RobotsChecker } from "@/lib/harvest/robots";

const KEY = { CONTEXT_DEV_API_KEY: "ctx-key" } as unknown as NodeJS.ProcessEnv;
const noSleep = async () => {};

/** A host the table records a permission for, so the gate needs no live check. */
const PERMITTED = "https://www.youngs.co.uk/event-finder";
/** A host lib/harvest/sourcePolicy.ts refuses outright. */
const REFUSED = "https://www.tobycarvery.co.uk/restaurants/london/menu";
/** A host nobody has written an answer down for. */
const UNRECORDED = "https://www.some-free-house.co.uk/drinks";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function scrapeOutput(data: string) {
  return { url: PERMITTED, markdown: { requested: true, success: true, data } };
}

function allowRobots(): RobotsChecker {
  return async () => ({ allowed: true, reason: "allowed", evidence: "stub" });
}

function refuseRobots(): RobotsChecker {
  return async () => ({
    allowed: false,
    reason: "robots-disallowed",
    evidence: "/robots.txt disallows this path.",
  });
}

describe("the permission gate", () => {
  it("refuses a host sourcePolicy refuses, and sends nothing", async () => {
    const fetchImpl = vi.fn();
    const result = await scrapeMarkdown(REFUSED, {
      env: KEY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      robots: allowRobots(),
      sleepImpl: noSleep,
    });
    expect(result.status).toBe("error");
    if (result.status !== "error") throw new Error("expected error");
    expect(result.error.code).toBe("SOURCE_REFUSED");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses an unrecorded host when no live robots check is supplied", async () => {
    const fetchImpl = vi.fn();
    const result = await scrapeMarkdown(UNRECORDED, {
      env: KEY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: noSleep,
    });
    expect(result.status).toBe("error");
    if (result.status !== "error") throw new Error("expected error");
    expect(result.error.code).toBe("ROBOTS_UNCHECKED");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses an unrecorded host whose robots.txt says no, and spends no credit", async () => {
    const fetchImpl = vi.fn();
    const result = await scrapeMarkdown(UNRECORDED, {
      env: KEY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      robots: refuseRobots(),
      sleepImpl: noSleep,
    });
    expect(result.status).toBe("error");
    if (result.status !== "error") throw new Error("expected error");
    expect(result.error.code).toBe("ROBOTS_REFUSED");
    expect(result.error.message).toContain("robots-disallowed");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reads an unrecorded host once its own robots.txt allows it", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ ...scrapeOutput("# Drinks"), url: UNRECORDED }),
    );
    const result = await scrapeMarkdown(UNRECORDED, {
      env: KEY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      robots: allowRobots(),
      sleepImpl: noSleep,
    });
    expect(result).toEqual({ status: "ok", url: UNRECORDED, markdown: "# Drinks" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("names the refusal without a key present, before any key question", () => {
    expect(contextDevUrlRefusal(REFUSED)?.code).toBe("SOURCE_REFUSED");
    expect(contextDevUrlRefusal(UNRECORDED)?.code).toBe("ROBOTS_UNCHECKED");
    expect(contextDevUrlRefusal(UNRECORDED, { robots: allowRobots() })).toBeNull();
    expect(contextDevUrlRefusal(PERMITTED)).toBeNull();
  });

  it("answers not-configured before it answers refused", async () => {
    await expect(
      scrapeMarkdown(REFUSED, { env: {} as unknown as NodeJS.ProcessEnv }),
    ).resolves.toEqual({ status: "not-configured" });
  });
});

describe("maxAgeMs", () => {
  it("rides the request when the caller names it", async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn<(input: unknown, init?: RequestInit) => Promise<Response>>(async (input) => {
      seen.push(String(input));
      return jsonResponse(scrapeOutput("x"));
    });
    await scrapeMarkdown(PERMITTED, {
      env: KEY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: noSleep,
      maxAgeMs: 0,
    });
    expect(seen[0]).toContain("/web/scrape");
    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toMatchObject({
      url: PERMITTED, formats: { markdown: true }, maxAgeMs: 0,
    });
  });

  it("is absent from the request when the caller names none", async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn<(input: unknown, init?: RequestInit) => Promise<Response>>(async (input) => {
      seen.push(String(input));
      return jsonResponse(scrapeOutput("x"));
    });
    await scrapeMarkdown(PERMITTED, {
      env: KEY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: noSleep,
    });
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).not.toHaveProperty("maxAgeMs");
  });
});

describe("a failed Markdown scrape", () => {
  it("does not accept failed Markdown output from a partial scrape", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({
      url: PERMITTED,
      markdown: { requested: true, success: false, data: "stale text" },
      html: { requested: false, success: null, data: null },
      isPartial: true,
    }));
    const result = await scrapeMarkdown(PERMITTED, {
      env: KEY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: noSleep,
    });
    expect(result.status).toBe("error");
    if (result.status !== "error") throw new Error("expected error");
    expect(result.error.code).toBe("EMPTY_BODY");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
