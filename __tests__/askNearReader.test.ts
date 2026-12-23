import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const modelLoopMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverEnv", () => ({ assertProductionSecrets: () => {} }));
vi.mock("@/lib/ask/modelLoop", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ask/modelLoop")>()),
  runAskModelLoop: modelLoopMock,
}));

import { POST } from "@/app/api/ask/route";
import { withoutReaderDistance } from "@/lib/ask/nearReader";
import { offlineFetch } from "@/evals/pal/offlineFetch";

beforeEach(() => {
  vi.stubGlobal("fetch", offlineFetch);
  modelLoopMock.mockReset().mockResolvedValue(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function post(body: unknown, ip: string): Promise<Response> {
  return POST(new Request("http://localhost/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  }));
}

describe("Ask near the reader", () => {
  const CLAPHAM = { lat: 51.4617, lng: -0.1384 };
  const places = async (body: unknown, ip: string) => {
    const response = await (await post(body, ip)).json();
    return { ...response, near: response.cards.map((card: { place: string }) => card.place) };
  };

  it.each(["pubs near me", "what pubs are near me right now", "cheapest pint near me", "closest pub to me", "how much is a pint near me", "plan a crawl near me", "pubs with food near me tonight"])(
    "answers from the shared position and never from a model: %s", async (query) => {
      vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
      const answer = await places({ query, cityId: "london", near: CLAPHAM }, "203.0.113.200");
      expect(answer.near.length).toBeGreaterThan(1);
      expect(new Set(answer.near)).toEqual(new Set(["Lambeth"]));
      expect(modelLoopMock).not.toHaveBeenCalled();
    },
  );

  it("keeps the position for a follow-up", async () => {
    const answer = await places({ query: "with food", cityId: "london", near: CLAPHAM, turns: [{ role: "user", content: "pubs near me" }] }, "203.0.113.201");
    expect(new Set(answer.near)).toEqual(new Set(["Lambeth"]));
  });

  const afterNearby = (query: string, ip: string) => places({
    query, cityId: "london", near: CLAPHAM,
    turns: [{ role: "user", content: "pubs near me" }, { role: "assistant", content: "4 picks from the listed pubs." }],
  }, ip);

  it.each(["cheaper", "any closer?", "another one", "open now", "under £6"])("keeps the list near the reader when a follow-up refines it: %s", async (query) => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    const answer = await afterNearby(query, "203.0.113.210");
    expect(new Set(answer.near)).toEqual(new Set(["Lambeth"]));
    expect(modelLoopMock).not.toHaveBeenCalled();
  });

  it.each(["Who is Arsenal playing", "is it busy?", "tell me a joke", "what about The Ashes?"])(
    "sends another kind of question down the usual path, without the position: %s", async (query) => {
      vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
      await afterNearby(query, "203.0.113.211");
      expect(modelLoopMock).toHaveBeenCalledOnce();
      expect(modelLoopMock.mock.calls[0]![0].query).toBe(query);
      expect(JSON.stringify(modelLoopMock.mock.calls[0]![0])).not.toMatch(/nearReader|51\.46/);
    },
  );

  it.each([["Is The Alexandra dog friendly?", "The Alexandra"], ["is the alexandra dog friendly?", "The Alexandra"], ["what about Prince of Wales?", "Prince of Wales"], ["Is The Harp dog friendly?", "The Harp"]])(
    "answers about the pub a follow-up names: %s", async (query, name) => {
      const answer = await afterNearby(query, "203.0.113.212");
      expect(answer.cards.map((card: { title: string }) => card.title)).toEqual([name]);
      if (name !== "The Harp") expect(answer.near).toEqual(["Lambeth"]);
      expect(answer.answer).toContain(name);
    },
  );

  it("moves an earlier ask to the reader when they add only near me", async () => {
    const answer = await places({ query: "near me", cityId: "london", near: CLAPHAM, turns: [{ role: "user", content: "pubs in Soho" }] }, "203.0.113.208");
    expect(new Set(answer.near)).toEqual(new Set(["Lambeth"]));
  });

  it("lists pubs that fit the mood nearest first", async () => {
    const answer = await places({ query: "closest cosy pub to me", cityId: "london", near: CLAPHAM }, "203.0.113.209");
    const walks = answer.cards.map((card: { note: string }) => Number(/(\d+) min walk/.exec(card.note)?.[1]));
    expect(walks.length).toBeGreaterThan(1);
    expect(walks).toEqual([...walks].sort((a, b) => a - b));
  });

  it("lists no pub when the reader shares no position", async () => {
    for (const near of [undefined, { lat: 200, lng: 0 }, "51,0"]) {
      const answer = await places({ query: "pubs near me", cityId: "london", near }, "203.0.113.202");
      expect(answer.cards).toEqual([]);
      expect(answer.answer).toContain("I can't see where you are");
    }
  });

  it.each(["I am outside Clapham Common station, where is good for a date", "closest pub to Clapham Common", "pubs nearby clapham common", "pubs near Clapham Common near me"])(
    "lets a named place win over the position: %s", async (query) => {
      const answer = await places({ query, cityId: "london", near: { lat: 51.6, lng: -0.34 } }, "203.0.113.203");
      expect(answer.cards.length).toBeGreaterThan(1);
      for (const card of answer.cards) expect(card.note).toMatch(/from Clapham Common/i);
    },
  );

  it("knows a station typed without its apostrophe", async () => {
    const answer = await places({ query: "pubs nearby kings cross", cityId: "london", near: CLAPHAM }, "203.0.113.207");
    expect(answer.answer).toContain("closest to King's Cross");
  });

  it("claims no more than the walk it searched when a requirement has no match", async () => {
    const answer = await places({ query: "dog friendly pubs near me", cityId: "london", near: CLAPHAM }, "203.0.113.204");
    expect(answer.answer).toContain("No listed pub within a 20 minute walk of you has dogs welcome on record");
  });

  it.each(["opening hours of The Harp near me", "how much is a pint at The Harp near me", "is it raining near me", "cheapest pint nearby the harp", "pubs nearby peckham", "pubs near me peckham", "pubs close by the thames"])(
    "never asks where the reader is for another kind of question: %s", async (query) => {
      const answer = await places({ query, cityId: "london" }, "203.0.113.205");
      expect(answer.answer).not.toContain("I can't see where you are");
    },
  );

  it("keeps no walking times with a stored chat", async () => {
    const answer = await places({ query: "Guinness near me", cityId: "london", near: CLAPHAM }, "203.0.113.206");
    expect(JSON.stringify(answer.cards)).toMatch(/\d+ min walk/);
    expect(JSON.stringify([withoutReaderDistance(answer.cards), answer.answer])).not.toMatch(/\d+ min walk|closest/);
  });
});
