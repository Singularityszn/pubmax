import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { pickPubQuizQuestion, type PubQuizListing } from "@/lib/pubQuiz";

describe("pickPubQuizQuestion", () => {
  it("only ever answers with a fact from the committed pack", () => {
    const pack = JSON.parse(
      readFileSync(join(process.cwd(), "public", "data", "heritage_listings.json"), "utf8"),
    ) as { listings: Record<string, PubQuizListing> };
    const listings = Object.values(pack.listings);
    for (let seed = 0; seed < 200; seed += 1) {
      let state = seed + 1;
      const random = () => {
        state = (state * 16807) % 2147483647;
        return (state - 1) / 2147483646;
      };
      const quiz = pickPubQuizQuestion(listings, random)!;
      const source = listings.find((listing) => listing.url === quiz.sourceUrl)!;
      expect(source).toBeDefined();
      expect(quiz.options).toContain(quiz.answer);
      expect([`Grade ${source.grade}`, String(source.listedYear)]).toContain(quiz.answer);
    }
  });
});
