import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({
  assertServerEnv: () => {},
  assertProductionSecrets: () => {},
}));

import { POST } from "@/app/api/heritage/route";
import {
  answerHeritage,
  retrieveHeritageWithStatus,
  storedFactSource,
} from "@/lib/heritage";
import { parseOverlayRow } from "@/lib/harvestFold";
import {
  __resetHarvestOverlayStore,
  harvestOverlayStore,
} from "@/lib/harvestOverlayStore";
import { __resetPintDrops } from "@/lib/pintDrops";

// These tests run fully offline: no model, no Supabase, no network.
// They pin two guarantees:
//  1. An answer only ever repeats the facts we retrieved, and says so honestly
//     when there are none.
//  2. The trust boundary: ALL facts come from server-side stores
//     (heritage_cache.json + Supabase, keyed by normalised name). The route no
//     longer accepts a client `context` object, so a forged one is ignored.
beforeEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetHarvestOverlayStore();
  __resetPintDrops();
});

// A malicious client trying to forge "sourced" pub history via a context object
// the API no longer accepts.
const FORGED_CONTEXT = {
  era: "Tudor 1520",
  heritageNote: "Secret Roman haunted crypt beneath the bar since AD 60.",
};

function post(body: unknown): Promise<Response> {
  return POST(
    new Request("http://localhost/api/heritage", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
}

const SOURCED_SOURCES = new Set(["osm", "wikidata", "wikipedia", "seed"]);

describe("retrieveHeritageWithStatus — trust boundary", () => {

  it("rejects unknown stored source labels instead of relabelling them", () => {
    expect(storedFactSource("webbing")).toBeNull();
    expect(storedFactSource("web ")).toBeNull();
    expect(storedFactSource("seed")).toBe("seed");
  });

  it("ignores a forged client context entirely (context is no longer accepted)", async () => {
    const { facts } = await retrieveHeritageWithStatus({
      // "Nowhere Tavern" has no server facts, so with context ignored there are none.
      venueName: "Nowhere Tavern",
      // @ts-expect-error — context is no longer part of the input type; a client
      // that still sends it must be ignored.
      context: FORGED_CONTEXT,
    });
    // The forged claim never becomes a fact...
    expect(facts.some((f) => f.fact.includes("Roman haunted crypt"))).toBe(false);
    // ...and no fact is anything but a server-sourced source (there are none here).
    expect(facts).toHaveLength(0);
    for (const fact of facts) {
      expect(SOURCED_SOURCES.has(fact.source)).toBe(true);
    }
  });

  it("does not combine caller name facts with an OSM-specific request", async () => {
    const { facts } = await retrieveHeritageWithStatus({
      venueId: "node/123",
      venueName: "Prospect of Whitby",
    });

    expect(facts.some((fact) => fact.fact.includes("Grade II* listed"))).toBe(false);
    expect(facts.some((fact) => fact.fact.includes("1520"))).toBe(false);
  });

  it("attaches cited harvest lore by OSM venue id, never by pub name", async () => {
    await harvestOverlayStore().upsertMany([
      parseOverlayRow({
        osmId: "node/123",
        name: "The Red Lion",
        town: "Clapham",
        website: "https://redlion.example/",
        matchedLore: {
          text: "The Red Lion in Clapham has stood on the common since the eighteenth century.",
          citations: ["https://history.example/red-lion-clapham"],
        },
        sources: ["https://redlion.example/"],
      }),
    ]);
    const { facts: byId } = await retrieveHeritageWithStatus({
      venueId: "venue-uk-n123",
      venueName: "Nowhere Tavern",
    });
    expect(byId.some((f) => f.source === "web")).toBe(true);
    expect(byId.some((f) => f.sourceRef === "https://history.example/red-lion-clapham")).toBe(
      true,
    );

    const { facts: byName } = await retrieveHeritageWithStatus({ venueName: "The Red Lion" });
    expect(byName.some((f) => f.source === "web")).toBe(false);
  });
});

describe("answerHeritage (no key — grounded only)", () => {

  it("says it has no fuller story when there are zero facts", async () => {
    const res = await answerHeritage({
      venueName: "Nowhere Tavern",
      question: "What's the story here?",
    });
    expect(res.answer).toContain("no fuller story on record");
    expect(res.citations).toHaveLength(0);
  });
});

describe("POST /api/heritage", () => {
  it("limits requests before reading bounded JSON", async () => {
    expect((await post({ venueName: "x".repeat(70_000), question: "History?" })).status).toBe(413);
    for (let i = 0; i < 9; i += 1) await post({});
    expect((await post({})).status).toBe(429);
  });

  it("ignores a forged `context` in the request body", async () => {
    // A client that still POSTs `context` must not have it echoed as history.
    const res = await post({
      venueName: "Nowhere Tavern",
      question: "How old is this pub?",
      context: FORGED_CONTEXT,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.answer).toContain("no fuller story on record");
    expect(body.answer).not.toContain("Roman");
    expect(body.citations).toHaveLength(0);
  });
});

// The Landlord calls no model: the stored facts answer, whatever model keys
// the deployment holds.
describe("The Landlord without a model", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("answers from the stored facts and sends nothing to any provider", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    const network = vi.fn(async () => {
      throw new Error("The Landlord must not reach the network.");
    });
    vi.stubGlobal("fetch", network);

    const res = await answerHeritage({ venueName: "Prospect of Whitby", question: "How old is this pub?" });

    expect(res.answer).toContain("Here's what's on record");
    expect(res.answer).toContain("1520");
    expect(network).not.toHaveBeenCalled();
  });
});
