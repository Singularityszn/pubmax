import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import dataset from "@/evals/pal/fail-closed-heritage.json";
import { offlineFetch } from "@/evals/pal/offlineFetch";
import { runAsk } from "@/lib/ask/runAsk";
import { runAskTool } from "@/lib/ask/tools";
import { retrieveHeritageWithStatus } from "@/lib/heritage";
import * as heritage from "@/lib/heritage";
import { GET } from "@/app/api/heritage/route";

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("TYPESAFE_API_KEY", "");
  vi.stubGlobal("fetch", vi.fn(() => {
    throw new Error("Heritage question tests must stay offline.");
  }));
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("typed heritage questions", () => {
  it("reports a failed heritage read instead of saying the story is absent", async () => {
    const read = vi.spyOn(heritage, "retrieveHeritageWithStatus").mockResolvedValueOnce({ status: "degraded", facts: [] });
    try {
      const result = await runAskTool("venue_heritage", { venueId: "venue-eltcmh", venueName: "The Blackfriar" }, {
        query: "Tell me the history of The Blackfriar", cityId: "london", skipModel: true, fetchImpl: offlineFetch,
      });
      expect(result.degraded).toBe(true);
      expect(result.answerHint).toContain("couldn't check");
      expect(result.cards[0]?.note).not.toContain("no fuller story on record");
    } finally {
      read.mockRestore();
    }
  });

  it.each([
    ...[
      { venueName: "The Blackfriar" },
      { name: "The Blackfriar" },
      { venueId: "venue-eltcmh" },
      { venueId: "venue-eltcmh", venueName: "The Blackfriar Arms" },
    ].flatMap((args) => [
      { query: "Tell me the history of The Blackfriar Arms.", args, expectedIds: [], ambiguous: false },
      { query: "Tell me the history of The Blackfriar Arms and The Clachan.", args, expectedIds: [], ambiguous: false },
    ]),
    ...[{}, { venueName: "The Blackfriar" }, { venueId: "venue-eltcmh" }].map((args) => ({
      query: "Tell me the history of The Blackfriar.", args, expectedIds: ["venue-eltcmh"], ambiguous: false,
    })),
    ...[{}, { venueName: "The Lamb" }, { venueId: "venue-1yd70c7" }, { venueId: "venue-uov7ku" }].map((args) => ({
      query: "Tell me the heritage of The Lamb", args, expectedIds: [], ambiguous: true,
    })),
    ...[
      "The Blackfriar Arms and The Clachan",
      "The Clachan and The Blackfriar Arms",
      "The Blackfriar Arms and The Clachan and The Imaginary Copper Narwhal",
    ].flatMap((subject) => [
      {}, { venueName: "The Clachan" }, { venueId: "venue-4pqtn7" },
    ].map((args) => ({
      query: `Tell me the history of ${subject}.`, args, expectedIds: ["venue-4pqtn7"], ambiguous: false,
    }))),
    { query: "Tell me the history of The Clachan.", args: { venueName: "The Imaginary Copper Narwhal" }, expectedIds: [], ambiguous: false },
    { query: "Tell me the history of The Clachan.", args: { venueId: "venue-unknown" }, expectedIds: [], ambiguous: false },
    { query: "Tell me the history of The Lamb and The Clachan.", args: {}, expectedIds: ["venue-4pqtn7"], ambiguous: true },
    { query: "Tell me the history of The Clachan and The Lamb.", args: {}, expectedIds: ["venue-4pqtn7"], ambiguous: true },
    { query: "Tell me the history of The Lamb and The Clachan.", args: { venueId: "venue-1yd70c7" }, expectedIds: [], ambiguous: true },
    { query: "Tell me the history of The Blackfriar and The Clachan.", args: {}, expectedIds: ["venue-eltcmh", "venue-4pqtn7"], ambiguous: false },
  ])("resolves each question subject before model arguments: %j", async ({ query, args, expectedIds, ambiguous }) => {
    const result = await runAskTool("venue_heritage", args, {
      query, cityId: "london", skipModel: true, fetchImpl: offlineFetch,
    });
    expect(result.ok).toBe(expectedIds.length > 0);
    expect(result.cards.map((card) => card.venueId)).toEqual(expectedIds);
    expect(result.proposals.map((proposal) => proposal.kind === "open_venue" ? proposal.venueId : null)).toEqual(expectedIds);
    if (expectedIds.length === 0) expect(result.provenance).toEqual([]);
    if (ambiguous) expect(result.answerHint).toContain("cannot tell which pub");
  });

  it.each([
    { venueName: "The Blackfriar" },
    { venueId: "venue-eltcmh" },
  ])("rejects an unrelated model identity in a compound question: %j", async (args) => {
    const result = await runAskTool("venue_heritage", args, {
      query: "Tell me the history of The Old Bank of England and The Clachan.",
      cityId: "london", skipModel: true, fetchImpl: offlineFetch,
    });
    expect(result.cards).toEqual([]);
    expect(result.proposals).toEqual([]);
    expect(result.provenance).toEqual([]);
  });

  it.each(["The Imaginary Copper Narwhal", "The Blackfriar Arms"])("does not turn unlisted %s into a venue card", async (name) => {
    const response = await runAsk({
      query: `Tell me the history of ${name}.`,
      cityId: "london",
      skipModel: true,
      fetchImpl: offlineFetch,
    });
    expect(response.cards).toEqual([]);
    expect(response.proposals).toEqual([]);
    expect(response.sources).toEqual([]);
    expect(response.answer).toContain("Name a listed pub");
  });

  it.each([
    { venueId: "venue-fudfew", venueName: "Black Lion", expected: "pub in Hammersmith, London" },
    { venueId: "venue-1embrnu", venueName: "Black Lion", expected: null },
    { venueId: "venue-s68ndf", venueName: "Green Man", expected: null },
    { venueId: "venue-xwic8m", venueName: "Green Man", expected: null },
  ])("keeps facts and sources attached to the verified address for $venueId", async ({ venueId, venueName, expected }) => {
    const direct = await retrieveHeritageWithStatus({ venueId, venueName });
    const query = new URLSearchParams({ venueId, venueName });
    const response = await GET(new Request(`http://localhost/api/heritage?${query}`));
    expect(response.status).toBe(200);
    const body = await response.json();
    for (const facts of [direct.facts, body.facts]) {
      expect(facts.some((fact: { sourceRef?: string }) =>
        fact.sourceRef === "https://en.wikipedia.org/wiki/Black_Lion,_Kilburn" ||
        fact.sourceRef === "https://en.wikipedia.org/wiki/Green_Man,_Blackheath",
      )).toBe(false);
      expect(facts.some((fact: { fact: string }) =>
        fact.fact === "pub in Kilburn, London" || fact.fact === "demolished pub in Blackheath, London, England",
      )).toBe(false);
      if (expected) {
        expect(facts).toContainEqual({ source: "wikidata", fact: expected,
          sourceRef: "https://en.wikipedia.org/wiki/Black_Lion,_Hammersmith" });
      }
    }
    const answer = await runAskTool("venue_heritage", { venueId, venueName }, {
      query: `Tell me the history of ${venueName}.`, cityId: "london", skipModel: true, fetchImpl: offlineFetch,
    });
    expect(answer.provenance.some((source) =>
      source.url === "https://en.wikipedia.org/wiki/Black_Lion,_Kilburn" ||
      source.url === "https://en.wikipedia.org/wiki/Green_Man,_Blackheath",
    )).toBe(false);
    expect(answer.cards[0]?.note ?? "").not.toContain("pub in Kilburn, London");
    expect(answer.cards[0]?.note ?? "").not.toContain("demolished pub in Blackheath");
    expect(answer.cards).toEqual([]);
    expect(answer.answerHint).toContain("cannot tell which pub");
  });

  it("does not choose the first of several pubs with the same name", async () => {
    const result = await runAsk({
      query: "Tell me the history of The Crown.", cityId: "london", skipModel: true, fetchImpl: offlineFetch,
    });
    expect(result.cards).toEqual([]);
    expect(result.proposals).toEqual([]);
    expect(result.sources).toEqual([]);
  });

  it.each(dataset.cases)("answers $venueName without guessing its identity", async (entry) => {
    const response = await runAsk({
      query: entry.query,
      cityId: "london",
      skipModel: true,
      now: Date.parse(dataset.now),
      fetchImpl: offlineFetch,
    });

    expect(response.toolsUsed).toContain("venue_heritage");
    expect(response.cards).toHaveLength(1);
    expect(response.cards[0]).toMatchObject({
      venueId: entry.venueId,
      title: entry.venueName,
      price: null,
    });
    expect(response.proposals).toContainEqual(expect.objectContaining({
      kind: "open_venue",
      venueId: entry.venueId,
    }));
    if (entry.facts.length === 0) {
      expect(response.cards[0]?.note).toContain("no fuller story on record");
      expect(response.sources).toEqual([]);
    } else {
      for (const fact of entry.facts) {
        expect(response.cards[0]?.note).toContain(fact.fact);
        expect(response.sources).toContainEqual(expect.objectContaining({
          label: fact.source,
          url: fact.sourceUrl,
        }));
      }
    }
  });
});
