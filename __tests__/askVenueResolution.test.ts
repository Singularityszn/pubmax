import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  VENUE_RESOLUTION_POOL,
} from "@/__tests__/fixtures/typesafe/venueResolutionCases";
import {
  collectVenueNameCandidates,
  INTENDED_VENUE_FLOOR,
  matchVenueByNameKeyless,
  NONE_OPTION,
  pickIntendedVenueOption,
  uniqueExactVenueNameMatch,
  VENUE_RESOLUTION_CANDIDATE_LIMIT,
} from "@/lib/ask/venueResolution";

vi.mock("@/lib/ai/typesafe.server", () => ({
  systemOne: vi.fn(),
}));

import { systemOne } from "@/lib/ai/typesafe.server";
import { matchVenueByName } from "@/lib/ask/venueResolution.server";

const ROOT = process.cwd();
const FIXTURE_PROBS = join(
  ROOT,
  "__tests__/fixtures/typesafe/venue-resolution-probabilities.json",
);

type RecordedCase = {
  id: string;
  query: string;
  expectedId: string | null;
  choice: string;
  probabilities: Record<string, number>;
};

function mockChoice(choice: string, probabilities: Record<string, number>): void {
  vi.mocked(systemOne).mockResolvedValue({
    model: "jev-test",
    usage: { input_tokens: 1, output_tokens: 1 },
    answers: {
      intendedVenue: {
        type: "choice",
        choice,
        confidence: probabilities[choice] ?? 0,
        probabilities,
      },
    },
  });
}

describe("matchVenueByNameKeyless (today's matcher)", () => {
  it("matches exact, then startsWith, then includes, and array order breaks ties", () => {
    expect(matchVenueByNameKeyless(VENUE_RESOLUTION_POOL, "The Railway Bell")?.id).toBe(
      "venue-railway-bell",
    );
    expect(matchVenueByNameKeyless(VENUE_RESOLUTION_POOL, "The Railway")?.id).toBe(
      "venue-railway-bell",
    );
    expect(matchVenueByNameKeyless(VENUE_RESOLUTION_POOL, "Greyhound")?.id).toBe(
      "venue-crown-greyhound",
    );
    expect(matchVenueByNameKeyless(VENUE_RESOLUTION_POOL, "Crown")?.id).toBe(
      "venue-crown-pepper",
    );
  });
});

describe("collectVenueNameCandidates", () => {
  it("collects token-sharing pubs and stays inside the bound", () => {
    const crowns = collectVenueNameCandidates(VENUE_RESOLUTION_POOL, "Crown");
    expect(crowns.length).toBeGreaterThan(1);
    expect(crowns.length).toBeLessThanOrEqual(VENUE_RESOLUTION_CANDIDATE_LIMIT);
    expect(crowns.every((v) => /crown/i.test(v.name))).toBe(true);
  });

  it("ranks an area-qualified query above a same-name twin", () => {
    const hits = collectVenueNameCandidates(VENUE_RESOLUTION_POOL, "angel islington");
    expect(hits[0]?.id).toBe("venue-angel-islington");
  });

  it("returns nothing when the query has no distinctive token", () => {
    expect(collectVenueNameCandidates(VENUE_RESOLUTION_POOL, "the pub")).toEqual([]);
    expect(collectVenueNameCandidates(VENUE_RESOLUTION_POOL, "Soho")).toEqual([]);
  });
});

describe("pickIntendedVenueOption", () => {
  it("stays on none just under the bar, so an inverted comparison fails here", () => {
    const under = INTENDED_VENUE_FLOOR - 0.01;
    expect(pickIntendedVenueOption("c0", { none: 0.2, c0: under, c1: 0.1 })).toBeNull();
    expect(pickIntendedVenueOption(NONE_OPTION, { none: 0.9, c0: 0.05 })).toBeNull();
  });
});

describe("Ask TypeSafe venue resolution on recorded fixtures", () => {
  afterEach(() => {
    vi.mocked(systemOne).mockReset();
    delete process.env.TYPESAFE_API_KEY;
  });

  it("matches fixture labels when systemOne returns recorded probabilities", async () => {
    const doc = JSON.parse(readFileSync(FIXTURE_PROBS, "utf8")) as {
      cases: RecordedCase[];
    };
    for (const caseRow of doc.cases) {
      const uniqueExact = uniqueExactVenueNameMatch(VENUE_RESOLUTION_POOL, caseRow.query);
      if (uniqueExact) continue;
      mockChoice(caseRow.choice, caseRow.probabilities);
      const hit = await matchVenueByName(VENUE_RESOLUTION_POOL, caseRow.query);
      expect(hit?.id ?? null, caseRow.id).toBe(caseRow.expectedId);
    }
  });
});

describe("Ask venue resolution without TypeSafe key", () => {
  afterEach(() => {
    vi.mocked(systemOne).mockReset();
    delete process.env.TYPESAFE_API_KEY;
  });

  it("finds a pub named inside a whole question only when asked to", async () => {
    vi.mocked(systemOne).mockResolvedValue(null);
    const question = "How much is a pint at The Druids Head?";
    await expect(
      matchVenueByName(VENUE_RESOLUTION_POOL, question, { wholeQuestion: true }),
    ).resolves.toMatchObject({ id: "venue-druids-head" });
    await expect(matchVenueByName(VENUE_RESOLUTION_POOL, question)).resolves.toBeNull();
  });
});
