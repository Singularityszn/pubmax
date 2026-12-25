import { describe, it, expect } from "vitest";

import { readFileSync } from "node:fs";
import path from "node:path";

import {
  awardForVenue,
  freshAreaNews,
  type AreaNewsDataset,
  type AreaNewsEntry,
} from "@/lib/areaNews";

import { collectAreaNewsCandidates, matchVenue } from "../scripts/lib/areaNewsMatch.mjs";

const dataset = JSON.parse(
  readFileSync(path.join(process.cwd(), "data", "area_news.json"), "utf8"),
) as AreaNewsDataset;

describe("venueMatch integrity", () => {
  it("only kind:award matches drive the award badge, by exact id", () => {
    const leyton = dataset.entries.find((e) => e.id === "leyton-engineer-camra-award");
    expect(leyton?.venueMatch?.venueId).toBeTruthy();
    const award = awardForVenue(leyton!.venueMatch!.venueId, dataset.entries);
    expect(award?.id).toBe("leyton-engineer-camra-award");
  });

  it("every venueMatch points at a distinct pin (no id shared across facts)", () => {
    const matched = dataset.entries
      .map((e) => e.venueMatch?.venueId)
      .filter((id): id is string => Boolean(id));
    expect(new Set(matched).size).toBe(matched.length);
  });
});

import { __resetAreaNewsCache } from "@/lib/areaNews.server";
import { defined } from "@/__tests__/helpers/defined";

const FIXTURES: AreaNewsEntry[] = [
  { id: "a-open", area: "shoreditch", kind: "opening", title: "A opens", detail: "x.", sourceUrl: "https://a.test", sourceName: "a.test", observedAt: "2026-07-10" },
  { id: "b-award", area: "leyton", kind: "award", title: "B wins", detail: "x.", sourceUrl: "https://b.test", sourceName: "b.test", observedAt: "2026-07-12", venueMatch: { venueId: "venue-b", confidence: "high" } },
  { id: "c-buzz", area: "hackney", kind: "buzz", title: "C buzzes", detail: "x.", sourceUrl: "https://c.test", sourceName: "c.test", observedAt: "2026-07-15" },
];

describe("pure resolvers", () => {
  it("keeps only current facts and orders them newest first", () => {
    const now = Date.parse("2026-08-28T12:00:00Z");
    const entries: AreaNewsEntry[] = [
      { ...defined(FIXTURES[0]), id: "old", observedAt: "2026-08-06" },
      { ...defined(FIXTURES[1]), id: "new", observedAt: "2026-08-27" },
      { ...defined(FIXTURES[2]), id: "boundary", observedAt: "2026-08-07" },
      { ...defined(FIXTURES[0]), id: "future", observedAt: "2026-08-29" },
    ];

    expect(freshAreaNews(entries, { now }).map((entry) => entry.id)).toEqual([
      "new",
      "boundary",
    ]);
  });
});

const VENUES = [
  { id: "venue-1", name: "The Leyton Engineer", borough: "Waltham Forest" },
  { id: "venue-2", name: "The Devonshire", borough: "Westminster" },
  { id: "venue-3", name: "The Devonshire Arms", borough: "Westminster" },
  { id: "venue-4", name: "The George IV", borough: "Westminster" },
  { id: "venue-5", name: "The George", borough: "Westminster" },
  { id: "venue-6", name: "The George", borough: "Bexley" },
];

describe("conservative venue matcher", () => {
  it("prefers the exact same-name pub over a longer same-borough name", () => {
    // "The Devonshire" is exact to venue-2, and only a subset of "The
    // Devonshire Arms" — exact must win, unambiguously.
    expect(matchVenue("The Devonshire", "westminster", VENUES)).toEqual({
      venueId: "venue-2",
      confidence: "high",
    });
  });

  it("refuses a name that isn't in the named borough", () => {
    expect(matchVenue("The George", "camden", VENUES)).toBeNull();
    expect(matchVenue("Some Unknown Tavern", "westminster", VENUES)).toBeNull();
  });

  it("collects both George twins as cheap candidates while keyless still refuses", () => {
    const twins = [
      { id: "venue-x", name: "The George", borough: "Westminster" },
      { id: "venue-5", name: "The George", borough: "Westminster" },
    ];
    const { exact } = collectAreaNewsCandidates("The George", "westminster", twins);
    expect(exact.map((v) => v.id).sort()).toEqual(["venue-5", "venue-x"]);
    expect(matchVenue("The George", "westminster", twins)).toBeNull();
  });
});
