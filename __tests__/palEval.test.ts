import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadPalEvalSuite } from "@/evals/pal/loadSuite";
import { runPalEvalSuite } from "@/evals/pal/runSuite";
import { defined } from "@/__tests__/helpers/defined";
import { runAsk } from "@/lib/ask/runAsk";
import { gradePalCase } from "@/evals/pal/grade";
import { loadPalEvalVenueIndex } from "@/evals/pal/venueIndex";
import { offlineFetch } from "@/evals/pal/offlineFetch";

beforeEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.TYPESAFE_API_KEY;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Pal eval suite (deterministic)", () => {
  it("asks for the area before claiming wine price absence at an ambiguous pub", async () => {
    const { cases, answerKey, now } = loadPalEvalSuite();
    const caseDef = defined(cases.find((entry) => entry.id === "wine-ship-honest"));
    const body = await runAsk({ query: caseDef.query, cityId: "london", now, skipModel: true, fetchImpl: offlineFetch });
    expect(body.answer).toContain("Name the pub's area");
    expect(body.cards).toEqual([]);
    const grade = gradePalCase(body, defined(answerKey[caseDef.id]), loadPalEvalVenueIndex(process.cwd()));
    expect(grade.checks.filter((check) => !check.pass)).toEqual([]);
  });

  it("passes every committed case against the hidden answer key without touching the network", async () => {
    const networkCalls: string[] = [];
    vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0]) => {
      networkCalls.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      throw new Error("network is off limits to the deterministic gate");
    });

    const scoreboard = await runPalEvalSuite({ mode: "deterministic" });
    const failures = scoreboard.results.filter((result) => !result.pass);
    expect(failures, failures.map((f) => f.id).join(", ")).toEqual([]);
    expect(networkCalls).toEqual([]);
    expect(scoreboard.totals.cases).toBeGreaterThanOrEqual(20);
    expect(scoreboard.totals.inventedVenues).toBe(0);
    expect(scoreboard.totals.accuracy).toBe(1);
    expect(scoreboard.totals.modelCalls).toBe(0);
  });
});
