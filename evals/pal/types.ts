import type { AskTurn } from "@/lib/ask/types";

export type PalEvalPublicCase = {
  id: string;
  query: string;
  cityId?: string;
  turns?: AskTurn[];
};

export type PalEvalAnswerExpectations = {
  // The instant this case is asked, when its data covers another evening than the suite's `now`.
  askedAt?: string;
  expectedTools?: string[];
  anyTools?: string[];
  minCards?: number;
  expectEmpty?: boolean;
  expectDegraded?: boolean;
  answerIncludes?: string[];
  topVenueId?: string;
  venueIds?: string[];
  topPrice?: number;
  priceTolerance?: number;
  priceAnswer?: { venueId: string } & (
    // `estimateGbp` is the venue's zone estimate (lib/zonePriceEstimate.ts).
    // When given, the answer may quote that figure and no other, named as an estimate.
    | { value: null; estimateGbp?: number }
    | { value: number; source: string }
  );
  heritageAnswer?: {
    venueId: string;
    venueName: string;
    facts: Array<{ fact: string; source: string; sourceUrl: string }>;
  };
  hoursAnswer?:
    | { venueId?: string; value: null }
    | { venueId: string; value: string[]; source: string; sourceUrl?: string };
};

export type PalEvalUsage = {
  modelCalls: number;
  modelToolCalls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  costUsd: number;
};

export type PalEvalCaseResult = {
  id: string;
  query: string;
  pass: boolean;
  checks: Array<{ name: string; pass: boolean; detail: string }>;
  inventedVenues: number;
  toolsUsed: string[];
  cardCount: number;
  answer: string;
  transcript: string;
  usage: PalEvalUsage;
};

export type PalEvalScoreboard = {
  runAt: string;
  mode: "deterministic" | "live";
  model?: string;
  totals: {
    cases: number;
    passed: number;
    accuracy: number;
    inventedVenues: number;
    modelCalls: number;
    costUsd: number;
    avgLatencyMs: number;
    avgCostPerCaseUsd: number;
  };
  results: PalEvalCaseResult[];
};
