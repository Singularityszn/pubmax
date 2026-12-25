import { describe, expect, it, vi } from "vitest";

import {
  scrapeMarkdown,
} from "@/lib/contextDev";
import type { RobotsChecker } from "@/lib/harvest/robots";

const KEY = { CONTEXT_DEV_API_KEY: "ctx-key" } as unknown as NodeJS.ProcessEnv;
const noSleep = async () => {};

/** A host lib/harvest/sourcePolicy.ts refuses outright. */
const REFUSED = "https://www.tobycarvery.co.uk/restaurants/london/menu";
/** A host nobody has written an answer down for. */
const UNRECORDED = "https://www.some-free-house.co.uk/drinks";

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
});
