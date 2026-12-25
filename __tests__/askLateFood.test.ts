import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runAsk } from "@/lib/ask/runAsk";
import { resolveLateFoodQuery } from "@/lib/ask/lateFoodQuestion";
import { answerLateFoodQuestion } from "@/lib/ask/lateFoodAnswer.server";
import { invokePubPalAskTool, resolvePubPalToolQuery } from "@/lib/pubPalToolInvoke.server";
import { __resetPubPalToolTurnStore, registerPubPalToolTurn } from "@/lib/pubPalToolTurnStore";
import { offlineFetch } from "@/evals/pal/offlineFetch";

const DECEMBER_REVIEW_NOW = Date.parse("2026-12-17T18:00:00.000Z");
const SOHO_HOURS_SOURCE = "https://balans.co.uk/locations/soho-no-60/";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(DECEMBER_REVIEW_NOW));
  __resetPubPalToolTurnStore();
  for (const key of ["ANTHROPIC_API_KEY", "TYPESAFE_API_KEY", "SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
    vi.stubEnv(key, "");
  }
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => {
    throw new Error("Late-food Ask tests must stay offline.");
  }));
});
afterEach(() => {
  try {
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

async function ask(query: string, now = DECEMBER_REVIEW_NOW, cityId = "london") {
  return runAsk({ query, now, cityId, skipModel: true, fetchImpl: offlineFetch });
}

async function voiceAsk(query: string, turns: { role: "user" | "assistant"; content: string }[] = [], toolName = "search_venues") {
  const conversationId = "conv_latefoodask01";
  await registerPubPalToolTurn(conversationId, {
    query, turns, cityId: "london", ownerId: "11111111-1111-4111-8111-111111111111",
  });
  const { result } = await invokePubPalAskTool({
    toolName, args: { query: "Plan four pubs in Victoria" }, conversationId,
  });
  return {
    cards: result.cards, proposals: result.proposals,
    sources: result.sources, answerHint: result.answerHint,
  };
}

describe("clean late-food questions through Ask", () => {
  it.each([
    { query: "Food at 01:00 on 2026-12-18 near Soho", now: DECEMBER_REVIEW_NOW },
    { query: "Food at 01:00 on 2026-12-25 near Soho", now: Date.parse("2026-12-24T18:00:00.000Z") },
    { query: "Where can I eat in Soho tonight at 1am?", now: DECEMBER_REVIEW_NOW },
    { query: "Food in Soho tonight 1am", now: DECEMBER_REVIEW_NOW },
    { query: "Food in Soho 01:00 on 2026-12-18", now: DECEMBER_REVIEW_NOW },
    { query: "Find restaurants in Soho at 01:00 on 2027-01-02", now: DECEMBER_REVIEW_NOW },
  ])("returns the recorded overnight service: $query", async ({ query, now }) => {
    const response = await ask(query, now);
    expect(response.cards).toHaveLength(1);
    expect(response.cards[0]).toMatchObject({
      key: "late-food-evidence-piccadilly-soho-balans-no-60",
      title: "Balans No.60", venueId: "", price: null,
    });
    expect(response.cards[0]?.note).toMatch(/04:30/);
    expect(response.cards[0]?.note).toMatch(/check|confirm|verify/i);
    expect(response.proposals).toEqual([]);
    expect(response.sources).toContainEqual(expect.objectContaining({ url: SOHO_HOURS_SOURCE }));
    expect(response.sources.some((source) => source.label.includes("2026-12-16"))).toBe(true);
  });

  it.each([
    { query: "Food at 06:00 on 2026-12-18 near Soho", now: DECEMBER_REVIEW_NOW },
    { query: "Food at 01:00 on 2026-12-18 near Victoria", now: DECEMBER_REVIEW_NOW },
    { query: "Food at 01:00 on 2026-12-18 near Shoreditch", now: DECEMBER_REVIEW_NOW },
    { query: "Food in Soho tonight at 1am", now: Date.parse("2026-12-20T18:00:00.000Z") },
    { query: "Food at 01:00 on 2027-01-22 near Soho", now: DECEMBER_REVIEW_NOW },
    { query: "Food at 01:00 on 2027-01-22 near Soho", now: Date.parse("2027-01-21T18:00:00.000Z") },
  ])("does not recommend closed or expired service: $query", async ({ query, now }) => {
    const response = await ask(query, now);
    expect(response.cards).toEqual([]);
    expect(response.proposals).toEqual([]);
    expect(response.sources).toEqual([]);
  });

  it.each([
    { before: "00:29", close: "00:30", day: "2026-12-21", now: Date.parse("2026-12-20T18:00:00.000Z") },
    { before: "04:29", close: "04:30", day: "2026-12-18", now: DECEMBER_REVIEW_NOW },
  ])("uses an exclusive closing boundary on $day", async ({ before, close, day, now }) => {
    const open = await ask(`Food at ${before} on ${day} near Soho`, now);
    const closed = await ask(`Food at ${close} on ${day} near Soho`, now);
    expect(open.cards.map((card) => card.title)).toEqual(["Balans No.60"]);
    expect(closed.cards).toEqual([]);
  });

  it("does not use London service records for another city", async () => {
    const response = await ask("Food at 01:00 on 2026-12-18 near Soho", DECEMBER_REVIEW_NOW, "manchester");
    expect(response.cards).toEqual([]);
    expect(response.sources).toEqual([]);
  });
});

describe("requests outside the agreed late-food parser", () => {
  it.each([
    "Food at The Devonshire in Soho tonight at 1am",
    "Find four pubs with food in Soho tonight at 23:00",
    "Which pubs are serving food in Soho tonight at 1am",
    "Food with outdoor seating in Soho tonight at 1am",
    "Find restaurants serving chips in Soho tonight at 1am",
    ...["Halal", "Kosher", "Dairy-free", "Nut-free", "Mustard-free"].map((food) => `${food} food in Soho tonight at 1am`),
  ])("does not discard unverified requirements from a timed food request: %s", (query) => {
    const response = answerLateFoodQuestion({ query, cityId: "london", now: DECEMBER_REVIEW_NOW });
    expect(response).toMatchObject({ ok: false, cards: [], proposals: [], provenance: [] });
    expect(response?.answerHint).toContain(query);
    expect(response?.answerHint).toMatch(/no current.*record/i);
  });
});

describe("clean late-food clarification context", () => {
  it.each([
    "Find restaurants serving sandwiches near Victoria tonight at 1am",
  ])("does not merge context from a rejected earlier question: %s", (previous) => {
    const turns = [{ role: "user" as const, content: previous }];
    expect(resolveLateFoodQuery("Soho?", turns)).toBe("Soho?");
    expect(resolvePubPalToolQuery({ turnQuery: "Soho?", args: {}, turns })).toBe("Soho?");
  });

  it("retains supported dietary requirements during an area correction", async () => {
    const response = await runAsk({
      query: "Soho?", now: DECEMBER_REVIEW_NOW, cityId: "london", skipModel: true, fetchImpl: offlineFetch,
      turns: [{ role: "user", content: "Vegan food near Victoria tonight at 1am" }],
    });
    expect(response.cards).toEqual([]);
    expect(response.sources).toEqual([]);
    expect(response.answer).toContain("dietary");
  });

  it.each([
    ["Food after midnight near Victoria", "Actually near Soho", "tonight"],
    ["Food after midnight near Soho", "on 2026-12-18"],
  ])("retains a clean question across separate supported field replies: %s", async (...earlier) => {
    const turns = earlier.map((content) => ({ role: "user" as const, content }));
    const response = await voiceAsk("1am", turns);
    expect(response.cards).toEqual([expect.objectContaining({ title: "Balans No.60", venueId: "", price: null })]);
  });
});

describe("late tonight wording", () => {
  const FIRST = "Where can I get food late in Soho tonight?";

  async function bothPaths(query: string, history: string[], now = DECEMBER_REVIEW_NOW) {
    vi.setSystemTime(new Date(now));
    const turns = history.map((content) => ({ role: "user" as const, content }));
    const typed = await runAsk({ query, turns, now, cityId: "london", skipModel: true, fetchImpl: offlineFetch });
    const voice = await voiceAsk(query, turns);
    return [typed, { ...voice, answer: voice.answerHint }];
  }

  it.each(["after midnight", "What about after midnight tonight?", "How about after midnight tonight?"])(
    "replaces an earlier clock with after-midnight service: %s", async (query) => {
      for (const previous of ["Food in Soho tonight at 11pm", FIRST]) {
        for (const response of await bothPaths(query, [previous])) {
          expect(response.cards).toEqual([expect.objectContaining({ title: "Balans No.60", venueId: "", price: null })]);
          expect(response.proposals).toEqual([]);
          expect(response.answer).toContain("01:00 tonight");
          expect(response.sources).toContainEqual(expect.objectContaining({ url: SOHO_HOURS_SOURCE }));
        }
      }
    },
  );
});
