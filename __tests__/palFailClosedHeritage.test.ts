import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import dataset from "@/evals/pal/fail-closed-heritage.json";
import type { PalEvalAnswerExpectations } from "@/evals/pal/types";
import { offlineFetch } from "@/evals/pal/offlineFetch";
import { runAskTool } from "@/lib/ask/tools";
import { gradePalCase } from "@/evals/pal/grade";
import { loadPalEvalVenueIndex } from "@/evals/pal/venueIndex";
import type { AskResponseBody } from "@/lib/ask/types";

const index = loadPalEvalVenueIndex();

const now = Date.parse(dataset.now);
function expectations(entry: typeof dataset.cases[number]): PalEvalAnswerExpectations {
  return { heritageAnswer: { venueId: entry.venueId, venueName: entry.venueName, facts: entry.facts } };
}
async function ask(entry: typeof dataset.cases[number]): Promise<AskResponseBody> {
  const result = await runAskTool("venue_heritage", { venueId: entry.venueId }, {
    query: entry.query, cityId: "london", now, skipModel: true, fetchImpl: offlineFetch,
  });
  return {
    answer: result.answerHint ?? "", cards: result.cards, sources: result.provenance,
    proposals: result.proposals, toolsUsed: [result.tool], status: result.degraded ? "degraded" : "ready",
  };
}

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("TYPESAFE_API_KEY", "");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("The heritage evaluator must stay offline."); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Pal fail-closed heritage eval", () => {

  it.each(dataset.cases)("$id answers through the shared tool without network access", async (entry) => {
    const body = await ask(entry);
    const expected = expectations(entry);
    const result = gradePalCase(body, expected, index);
    expect(result.checks.filter((check) => !check.pass)).toEqual([]);
    if (expected.expectEmpty) {
      expect(body.sources).toEqual([]);
      expect(body.proposals).toEqual([]);
    }
  });
});
