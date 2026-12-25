import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import casesFile from "@/__tests__/fixtures/typesafe/ask-router-cases.json";
import { findAskVenueCandidates } from "@/lib/ask/routerCandidates";
import {
  ASK_ROUTER_NONE,
  ASK_ROUTER_TOOL_FLOOR,
  parseAskRouterJudgment,
  publishedAskTool,
} from "@/lib/ask/routerPolicy";
import { routeAskDeterministically } from "@/lib/ask/router";
import { ASK_TOOL_NAMES, isAskToolName } from "@/lib/ask/types";

vi.mock("@/lib/ai/typesafe.server", () => ({
  systemOneOutcome: vi.fn(),
}));

import { systemOneOutcome } from "@/lib/ai/typesafe.server";
import { routeAsk } from "@/lib/ask/routerJudged";

const ROOT = process.cwd();
const PROB_PATH = join(ROOT, "__tests__/fixtures/typesafe/ask-router-probabilities.json");

type FixtureCase = {
  id: string;
  query: string;
  regexTool: string;
  gold: boolean;
};

type RecordedCase = FixtureCase & {
  tool: string;
  toolProbability: number;
  toolConfidence: number;
  venue: string;
  venueProbability: number;
  venueConfidence: number;
  area: string;
  areaProbability: number;
  areaConfidence: number;
  wantsMap: number;
};

const fixtureCases = casesFile.cases as FixtureCase[];
const fixtureVenues = casesFile.venues;

function mockOk(answers: Record<string, unknown>): void {
  vi.mocked(systemOneOutcome).mockResolvedValue({
    status: "ok",
    result: {
      model: "jev-test",
      usage: { input_tokens: 1, output_tokens: 1 },
      answers,
    },
  } as Awaited<ReturnType<typeof systemOneOutcome>>);
}

function choiceAnswer(option: string, probability: number, confidence = probability) {
  return {
    type: "choice",
    choice: option,
    confidence,
    probabilities: { [option]: probability, [ASK_ROUTER_NONE]: Math.max(0, 1 - probability) },
  };
}

describe("Ask router regex fixtures stay gold", () => {
  it("every gold case matches the deterministic router", () => {
    for (const row of fixtureCases.filter((item) => item.gold)) {
      const calls = routeAskDeterministically(row.query);
      expect(isAskToolName(row.regexTool), row.id).toBe(true);
      expect(calls.map((call) => call.name), row.id).toContain(row.regexTool);
    }
  });
});

describe("routeAsk judged path (SDK mocked)", () => {
  afterEach(() => {
    vi.mocked(systemOneOutcome).mockReset();
    delete process.env.TYPESAFE_API_KEY;
  });

  it("falls back to regex on timeout with a drop reason, never throwing", async () => {
    vi.mocked(systemOneOutcome).mockResolvedValue({ status: "failed", reason: "timeout" });
    const result = await routeAsk("Quiz tonight in Soho");
    expect(result.source).toBe("regex");
    expect(result.dropReason).toBe("timeout");
    expect(result.calls[0]?.name).toBe("whats_on");
  });

  it("falls back on a malformed answer", async () => {
    mockOk({
      tool: { type: "choice", choice: "whats_on", confidence: "high", probabilities: {} },
    });
    const result = await routeAsk("Quiz tonight in Soho");
    expect(result).toMatchObject({ source: "regex", dropReason: "malformed-answer" });
  });

  it("takes the judged tool when it clears the floor", async () => {
    mockOk({
      tool: choiceAnswer("venue_heritage", 0.92, 0.88),
      venue: choiceAnswer("the-lamb", 0.9, 0.85),
      area: choiceAnswer(ASK_ROUTER_NONE, 0.8),
      wantsMap: { type: "noul", noul: 0.04 },
    });
    const result = await routeAsk("Tell me the history of The Lamb", {
      venues: fixtureVenues,
    });
    expect(result.source).toBe("judged");
    expect(result.calls[0]?.name).toBe("venue_heritage");
    expect(result.calls[0]?.args).toEqual({ query: "Tell me the history of The Lamb" });
  });
});

describe("candidate finding", () => {
  it("caps venue candidates and prefers substring hits", () => {
    const found = findAskVenueCandidates("history of The Lamb", {
      venues: fixtureVenues,
      nearbyVenues: [{ id: "the-crown", name: "The Crown", area: "Victoria" }],
    });
    expect(found.length).toBeLessThanOrEqual(12);
    expect(found.some((row) => row.id === "the-lamb")).toBe(true);
  });
});

describe("recorded Ask-router probabilities", () => {
  const doc = JSON.parse(readFileSync(PROB_PATH, "utf8")) as {
    recordedAt: string;
    model: string;
    toolFloor: number;
    cases: RecordedCase[];
  };

  it("never routes a gold regex case to a different tool below the floor", () => {
    const gold = doc.cases.filter((item) => item.gold);
    const disagreements = gold.filter((row) => row.tool !== row.regexTool);
    for (const row of gold) {
      const parsed = parseAskRouterJudgment({
        tool: choiceAnswer(row.tool, row.toolProbability, row.toolConfidence),
        venue: choiceAnswer(row.venue, row.venueProbability, row.venueConfidence),
        area: choiceAnswer(row.area, row.areaProbability, row.areaConfidence),
        wantsMap: { type: "noul", noul: row.wantsMap },
      });
      expect(parsed, row.id).not.toBeNull();
      const published = publishedAskTool(parsed!, row.regexTool as (typeof ASK_TOOL_NAMES)[number]);
      if (parsed!.tool !== row.regexTool && parsed!.toolConfidence < ASK_ROUTER_TOOL_FLOOR) {
        expect(published, row.id).toBe(row.regexTool);
      }
      if (parsed!.tool !== row.regexTool && parsed!.toolConfidence >= ASK_ROUTER_TOOL_FLOOR) {
        expect(published, row.id).toBe(parsed!.tool);
      }
    }
    // Floor 0.6 sits above the two low-confidence agreements (0.55, 0.59) and
    // below the two high-confidence disagreements the fixture run recorded.
    expect(disagreements.map((row) => row.id).sort()).toEqual([
      "cocktail-price-lamb",
      "drink-prices-camden",
    ]);
    for (const row of disagreements) {
      expect(row.toolConfidence, row.id).toBeGreaterThanOrEqual(ASK_ROUTER_TOOL_FLOOR);
    }
  });
});
