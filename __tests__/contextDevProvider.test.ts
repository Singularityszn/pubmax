import { describe, expect, it, vi } from "vitest";

import * as contextDev from "@/lib/contextDev";
import type { ContextDevBudget } from "@/lib/contextDev";
import {
  normaliseContextDevEventRow,
  normaliseContextDevExtract,
  runContextDevEventsLane,
} from "@/lib/events/contextDevProvider";
import { contextDevEventSources } from "@/lib/harvest/sourcePolicy";
import {
  DATE_ONLY_TIME_EVIDENCE,
  dedupeEventRowsBySourceId,
  type WhatsOnEventRow,
} from "@/lib/whatson/eventNormalise.mjs";
import { isValidWhatsOnRow } from "@/lib/whatsOn";

vi.mock("@/lib/harvest/sourceRegistry.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/harvest/sourceRegistry")>();
  const { REFUSED_PUBCO_EVENTS_SOURCE, withPubcoEventSources } = await import("@/__tests__/helpers/contextDevEventSourceFixture");
  return { ...actual, HARVEST_SOURCES: [...withPubcoEventSources(actual.HARVEST_SOURCES), REFUSED_PUBCO_EVENTS_SOURCE] };
});

const pubco = contextDevEventSources().find((source) => source.id === "example-pubco-events");
const observedAt = "2026-08-16T09:00:00.000Z";

describe("contextDevEventSources register gate", () => {
  it("lists allowed FIRST-PARTY venue-events pages only", () => {
    const sources = contextDevEventSources();
    expect(sources.some((source) => source.id === "example-pubco-events")).toBe(true);
    expect(sources.every((source) => source.firstParty)).toBe(true);
    expect(sources.every((source) => source.access.allowed)).toBe(true);
  });

  it("never asks Context.dev for a pub group's page the policy refuses", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      url: pubco?.url,
      markdown: { requested: true, success: true, data: "# Events" },
      json: { requested: true, success: true, data: { events: [] } },
    }), { status: 200, headers: { "content-type": "application/json" } }));

    const result = await runContextDevEventsLane({
      observedAt,
      env: { CONTEXT_DEV_API_KEY: "test-key" } as unknown as NodeJS.ProcessEnv,
      callOptions: { fetchImpl: fetchImpl as unknown as typeof fetch },
      log: vi.fn(),
      logError: vi.fn(),
    });

    expect(fetchImpl).toHaveBeenCalled();
    expect(JSON.stringify(fetchImpl.mock.calls)).not.toContain("example-refused-pubco.co.uk");
    expect(result.sourcesRun.map((source) => source.sourceId)).not.toContain("example-refused-pubco-events");
  });
});

describe("normaliseContextDevEventRow", () => {
  it("refuses an off-host event link instead of crediting it to the registered publisher", () => {
    if (!pubco) throw new Error("missing pubco register entry");
    const { row, drop } = normaliseContextDevEventRow(
      {
        title: "Invented quiz",
        placeName: "The Dove",
        kind: "event",
        sourceUrl: "https://example.com/event/quiz",
        startsDate: "2026-08-18",
      },
      pubco,
      { observedAt },
    );
    expect(row).toBeNull();
    expect(drop).toBe("noUrl");
  });

  it("credits the registered page actually scraped", () => {
    if (!pubco) throw new Error("missing pubco register entry");
    const { row } = normaliseContextDevEventRow(
      {
        title: "Live music",
        placeName: "The Dove",
        kind: "music",
        sourceUrl: "https://www.example-pubco.co.uk/pubs/the-dove/event/1",
        startsAt: "2026-08-16T20:00:00Z",
      },
      pubco,
      { observedAt },
    );
    expect(row?.source).toEqual({
      label: "Example Pub Co",
      url: pubco.url,
    });
    expect(isValidWhatsOnRow(row, Date.parse(observedAt))).toBe(true);
  });

  it("keeps date-only rows honest and never invents startsAt", () => {
    if (!pubco) throw new Error("missing pubco register entry");
    const { row } = normaliseContextDevEventRow(
      {
        title: "Comedy night",
        placeName: "The Anchor",
        kind: "event",
        sourceUrl: "https://www.example-pubco.co.uk/pubs/the-anchor/event/2",
        startsDate: "2026-08-17",
      },
      pubco,
      { observedAt },
    );
    expect(row?.startsAt).toBeUndefined();
    expect(row?.startsDate).toBe("2026-08-17");
    expect(row?.timeEvidence).toBe(DATE_ONLY_TIME_EVIDENCE);
  });
});

describe("runContextDevEventsLane", () => {
  async function capturedEvent(markdown: string, event: Record<string, string> | Record<string, string>[]) {
    if (!pubco) throw new Error("missing pubco register entry");
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      url: pubco.url,
      markdown: { requested: true, success: true, data: markdown },
      json: { requested: true, success: true, data: { events: Array.isArray(event) ? event : [event] } },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    return runContextDevEventsLane({
      observedAt,
      env: { CONTEXT_DEV_API_KEY: "test-key" } as unknown as NodeJS.ProcessEnv,
      callOptions: { fetchImpl: fetchImpl as unknown as typeof fetch },
      log: vi.fn(),
      logError: vi.fn(),
    });
  }

  it.each(["£40", "£4.50", "£4,000", "£4.505"])("discards a price prefix in %s", async (price) => {
    const result = await capturedEvent(`Quiz at The Dove on 18 December 2026. Tickets ${price}`, {
      title: "Quiz", placeName: "The Dove", kind: "event", startsDate: "2026-12-18", priceText: "£4",
    });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.priceGbp).toBeUndefined();
  });

  it.each(["19 December", "December 19", "19/12", "19.12.2026", "19 12 2026", "2026-12-19"])(
    "rejects a card with another date represented as %s", async (otherDate) => {
      for (const markdown of [
        `### Quiz\nThe Swan on ${otherDate} at 7pm\nThe Dove on 18 December 2026 at 8pm`,
        `- Quiz\n  The Swan on ${otherDate} at 7pm\n  The Dove on 18 December 2026 at 8pm`,
        `Quiz at The Swan on ${otherDate} at 7pm and The Dove on 18 December 2026 at 8pm`,
      ]) {
        const result = await capturedEvent(markdown, {
          title: "Quiz", placeName: "The Swan", kind: "event", startsAt: "2026-12-18T20:00:00Z",
        });
        expect(result.rows).toEqual([]);
      }
    },
  );

  it("does not publish the ending clock of an event range as its start", async () => {
    const markdown = "Quiz at The Dove on 18 December 2026, 20:00-22:00";
    const result = await capturedEvent(markdown, {
      title: "Quiz", placeName: "The Dove", kind: "event", startsAt: "2026-12-18T22:00:00Z",
    });
    expect(result.rows).toEqual([]);
    const start = await capturedEvent(markdown, {
      title: "Quiz", placeName: "The Dove", kind: "event", startsAt: "2026-12-18T20:00:00Z",
    });
    expect(start.rows).toHaveLength(1);
  });

  it.each(["CET", "PST", "cet", "Europe/Paris", "Eastern Standard Time", "Paris time", "Moscow time", "Chicago time", "ET", "PT", "MSK", "SAST", "eastern time", "EASTERN TIME", "pacific time", "moscow time", "MOSCOW TIME", "central european time", "Central European Time", "lagos time", "Lagos Time"])("refuses unsupported explicit zone %s", async (zone) => {
    const result = await capturedEvent(`Quiz at The Dove on 18 August 2027 at 20:00 ${zone}`, {
      title: "Quiz", placeName: "The Dove", kind: "event", startsAt: "2027-08-18T19:00:00Z",
    });
    expect(result.rows).toEqual([]);
  });

  it.each([
    ["Open mic at The Dove on 18 August 2026 at 20:00.", "2026-08-18T19:00:00Z", "2026-08-18T19:00:00.000Z"],
    ["Open mic at The Dove on 18 December 2026 at 20:00.", "2026-12-18T20:00:00Z", "2026-12-18T20:00:00.000Z"],
    ["Open mic at The Dove on 18 August 2026 at 20:00 +02:00.", "2026-08-18T20:00:00+02:00", "2026-08-18T18:00:00.000Z"],
    ["Open mic at The Dove on 18 August 2026 at 8pm.", "2026-08-18T19:00:00Z", "2026-08-18T19:00:00.000Z"],
    ["Open mic at The Dove on 18 August 2026 at 8:00pm.", "2026-08-18T19:00:00Z", "2026-08-18T19:00:00.000Z"],
  ])("grounds actual instant against stated time: %s", async (markdown, startsAt, expected) => {
    const result = await capturedEvent(markdown, {
      title: "Open mic", placeName: "The Dove", kind: "music", startsAt,
    });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.startsAt).toBe(expected);
  });

  it("refuses a shape-valid event whose facts are absent from scraped page text", async () => {
    if (!pubco) throw new Error("missing pubco register entry");
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      url: pubco.url,
      markdown: { requested: true, success: true, data: "# Events\n\nThe Dove hosts Open mic on 18 August 2026." },
      json: { requested: true, success: true, data: { events: [{
        title: "Invented quiz",
        placeName: "The Dove",
        kind: "event",
        startsDate: "2026-08-18",
      }] } },
    }), { status: 200, headers: { "content-type": "application/json" } }));

    const result = await runContextDevEventsLane({
      observedAt,
      env: { CONTEXT_DEV_API_KEY: "test-key" } as unknown as NodeJS.ProcessEnv,
      callOptions: { fetchImpl: fetchImpl as unknown as typeof fetch },
      log: vi.fn(),
      logError: vi.fn(),
    });

    expect(result.rows).toEqual([]);
    expect(result.failures.some((failure) => failure.sourceId === pubco.id)).toBe(true);
  });

  it("accepts a stated event and strips unstated price and publisher id", async () => {
    if (!pubco) throw new Error("missing pubco register entry");
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      url: pubco.url,
      markdown: { requested: true, success: true, data: "# Events\n\nOpen mic at The Dove on 18 August 2026 at 20:00." },
      json: { requested: true, success: true, data: { events: [{
        title: "Open mic", placeName: "The Dove", kind: "music",
        startsAt: "2026-08-18T19:00:00Z", priceText: "£40", sourceId: "fake-42",
      }] } },
    }), { status: 200, headers: { "content-type": "application/json" } }));

    const result = await runContextDevEventsLane({
      observedAt,
      env: { CONTEXT_DEV_API_KEY: "test-key" } as unknown as NodeJS.ProcessEnv,
      callOptions: { fetchImpl: fetchImpl as unknown as typeof fetch },
      log: vi.fn(),
      logError: vi.fn(),
    });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ title: "Open mic", startsAt: "2026-08-18T19:00:00.000Z" });
    expect(result.rows[0]?.priceGbp).toBeUndefined();
    expect(result.rows[0]?.sourceId).toBe(result.rows[0]?.id);
  });

  it("does not combine a title from one listing with another listing's venue and date", async () => {
    if (!pubco) throw new Error("missing pubco register entry");
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      url: pubco.url,
      markdown: { requested: true, success: true, data:
        "# Events\n\nOpen mic at The Swan on 19 August 2026.\n\nQuiz at The Dove on 18 August 2026." },
      json: { requested: true, success: true, data: { events: [{
        title: "Open mic", placeName: "The Dove", kind: "music", startsDate: "2026-08-18",
      }] } },
    }), { status: 200, headers: { "content-type": "application/json" } }));

    const result = await runContextDevEventsLane({
      observedAt,
      env: { CONTEXT_DEV_API_KEY: "test-key" } as unknown as NodeJS.ProcessEnv,
      callOptions: { fetchImpl: fetchImpl as unknown as typeof fetch },
      log: vi.fn(),
      logError: vi.fn(),
    });

    expect(result.rows).toEqual([]);
    expect(result.failures.some((failure) => failure.sourceId === pubco.id)).toBe(true);
  });

  it("refuses a scrape redirected off the registered publisher host", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({
        url: "https://example.com/unrelated",
        json: {
          requested: true,
          success: true,
          data: { events: [{
            title: "Quiz",
            placeName: "The Dove",
            kind: "event",
            startsDate: "2026-08-18",
          }] },
        },
      }), { status: 200, headers: { "content-type": "application/json" } }),
    );

    const result = await runContextDevEventsLane({
      observedAt,
      env: { CONTEXT_DEV_API_KEY: "test-key" } as unknown as NodeJS.ProcessEnv,
      callOptions: { fetchImpl: fetchImpl as unknown as typeof fetch },
      log: vi.fn(),
      logError: vi.fn(),
    });

    expect(result.rows).toEqual([]);
    expect(result.failures).toHaveLength(contextDevEventSources().length);
  });
});

describe("row identity", () => {
  const duplicatedEvent = {
    title: "Quiz night",
    placeName: "The Dove",
    kind: "event",
    sourceUrl: "https://www.example-pubco.co.uk/pubs/the-dove/event/quiz",
    startsAt: "2026-08-18T19:00:00Z",
  };

  it("keeps two events apart when the page answers a BLANK id", () => {
    if (!pubco) throw new Error("missing pubco register entry");
    const { rows } = normaliseContextDevExtract(
      {
        events: [
          { ...duplicatedEvent, sourceId: "", title: "Quiz night" },
          { ...duplicatedEvent, sourceId: "", title: "Live music" },
        ],
      },
      pubco,
      { observedAt },
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]?.sourceId).not.toBe(rows[1]?.sourceId);
    expect(dedupeEventRowsBySourceId(rows as unknown as WhatsOnEventRow[])).toHaveLength(2);
  });
});

describe("run request budget", () => {
  it("shares ONE budget across the lane and stops sending once it is spent", async () => {
    const fetchImpl = vi.fn(async () => new Response("down", { status: 503 }));
    const budget = contextDev.createContextDevBudget(1);

    const result = await runContextDevEventsLane({
      observedAt,
      env: { CONTEXT_DEV_API_KEY: "test-key" } as unknown as NodeJS.ProcessEnv,
      callOptions: {
        budget,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleepImpl: async () => {},
      },
      log: vi.fn(),
      logError: vi.fn(),
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(budget.remaining()).toBe(0);
    expect(result.status).toBe("failed");
    expect(result.rows).toEqual([]);
    expect(result.failures).toHaveLength(contextDevEventSources().length);
  });

  it("opens a default budget when the caller hands none in, and spends it", async () => {
    const fetchImpl = vi.fn(async () => new Response("down", { status: 503 }));
    const budgetSpy = vi.spyOn(contextDev, "createContextDevBudget");

    await runContextDevEventsLane({
      observedAt,
      env: { CONTEXT_DEV_API_KEY: "test-key" } as unknown as NodeJS.ProcessEnv,
      callOptions: {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleepImpl: async () => {},
      },
      log: vi.fn(),
      logError: vi.fn(),
    });

    expect(budgetSpy).toHaveBeenCalledTimes(1);
    const budget = budgetSpy.mock.results[0]?.value as ContextDevBudget;
    expect(budget.limit).toBe(contextDev.CONTEXT_DEV_RUN_REQUEST_BUDGET);
    // Every request this run sent came out of that one budget, so removing the
    // default - or failing to thread it into the calls - leaves it untouched.
    expect(budget.spent()).toBe(fetchImpl.mock.calls.length);
    expect(budget.spent()).toBeGreaterThan(0);
    budgetSpy.mockRestore();
  });
});
