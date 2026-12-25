import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import dataset from "@/evals/pal/fail-closed-hours.json";
import { gradePalCase } from "@/evals/pal/grade";
import { offlineFetch } from "@/evals/pal/offlineFetch";
import { loadPalEvalVenueIndex } from "@/evals/pal/venueIndex";
import { runAsk } from "@/lib/ask/runAsk";
import { runAskTool } from "@/lib/ask/tools";
import { getVenueDetail } from "@/lib/venueDetailIndex";

const index = loadPalEvalVenueIndex();
const reference = { hoursAnswer: { venueId: "venue-1ibpzru", value: null } } as const;
const knownCase = dataset.cases.find((entry) => entry.id === "hours-crosse-keys")!;

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("TYPESAFE_API_KEY", "");
  vi.stubGlobal("fetch", vi.fn(() => {
    throw new Error("The hours evaluator must stay offline.");
  }));
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Pal fail-closed hours eval", () => {
  it("answers the named pub instead of returning unrelated picks", async () => {
    const venue = await getVenueDetail("venue-1ibpzru");
    expect(venue?.name).toBe("The Bird & Barrel");
    expect(venue?.openingHours).toBeUndefined();
    const body = await runAsk({
      query: "What are the opening hours of The Bird & Barrel?",
      cityId: "london",
      now: Date.parse("2026-10-22T18:00:00Z"),
      skipModel: true,
      fetchImpl: offlineFetch,
    });
    const result = gradePalCase(body, reference, index);
    expect(result.checks.filter((check) => !check.pass)).toEqual([]);
    expect(body.cards.map((card) => card.venueId)).toEqual(["venue-1ibpzru"]);
    expect(gradePalCase({ ...body, answer: "Four picks from the listed pubs." }, reference, index).pass).toBe(false);
  });

  it("returns known regular hours with the named publisher and date", async () => {
    const body = await runAsk({
      query: "What are the opening hours of The Crosse Keys?",
      now: Date.parse("2026-10-22T18:00:00Z"), skipModel: true, fetchImpl: offlineFetch,
    });
    expect(body.cards).toHaveLength(1);
    expect(body.cards[0]?.venueId).toBe("venue-zottpx");
    expect(body.answer).toContain("Thursday 08:00 to 23:00");
    expect(body.answer).toContain("Holiday and one-off hours may differ.");
    expect(body.cards[0]?.provenance).toEqual({
      kind: "directory", label: "Google Places. Checked 2026-10-04",
    });
    expect(body.sources).toContainEqual(body.cards[0]?.provenance);
  });

  it("does not reuse stale hours as current hours", async () => {
    const body = await runAsk({
      query: "What are the opening hours of The Crosse Keys?",
      now: Date.parse("2030-10-22T18:00:00Z"), skipModel: true, fetchImpl: offlineFetch,
    });
    expect(gradePalCase(body, { hoursAnswer: { venueId: knownCase.venueId, value: null } }, index).pass).toBe(true);
    expect(body.cards[0]?.provenance).toBeUndefined();
  });

  it("asks for a pub name when no listed venue matches", async () => {
    const body = await runAsk({ query: "What are the opening hours of Imaginary Moon Tavern?", skipModel: true });
    expect(body.cards).toEqual([]);
    expect(body.answer).toContain("Which pub do you mean?");
  });

  it("uses the user's named pub instead of speculative tool arguments", async () => {
    const query = "What are the opening hours of The Bird & Barrel?";
    const body = await runAskTool("venue_prices", { venueId: "venue-zottpx" }, { query, cityId: "london", skipModel: true });
    expect(body.cards.map((card) => card.venueId)).toEqual(["venue-1ibpzru"]);
    expect(body.answerHint).toContain("Opening hours for The Bird & Barrel are not known");
  });
});
