import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ODBL_ATTRIBUTION,
  ODBL_LICENSE,
  SHARD_SIZE,
  buildExaContentsBody,
  buildExaSearchBody,
  classifyExaHit,
  createExaClient,
  enrichPubWithClient,
  groundedMenuUrls,
  nextShardIndex,
  observationsFromExaOutput,
  observationsFromExaResults,
  persistedShardRowCount,
  writeShardAtomic,
} from "../scripts/lib/ukPubHarvest.mjs";

const tmpDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tmp() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "uk-pub-harvest-"));
  tmpDirs.push(dir);
  return dir;
}

describe("Exa observations", () => {
  const fetchedAt = "2026-08-25T12:00:00.000Z";
  const pub = {
    osmId: "node/42",
    name: "The Test Arms",
    lat: 51.5,
    lng: -0.1,
  };

  it("drops a hit with no https URL and never invents a price or a fact from the pub name", () => {
    expect(classifyExaHit({ title: "The Test Arms" })).toBeNull();
    const observations = observationsFromExaResults(
      pub,
      [{ title: "Guess: pints are £4.20 at The Test Arms" }],
      fetchedAt,
    );
    expect(observations).toEqual([]);
  });
});

describe("Exa client", () => {
  it("backs off on 429 and retries", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("slow down", { status: 429, headers: { "retry-after": "1" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ results: [] }), { status: 200 }));
    const slept: number[] = [];
    const client = createExaClient({
      env: { EXA_API_KEY: "exa-test" } as never,
      fetchImpl,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });
    const payload = await client!.search("The Test Arms");
    expect(payload.results).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(slept[0]).toBeGreaterThan(0);
  });
});

describe("Exa request builders (captain 2026-08-25 guide)", () => {
  it("sets contents.maxAgeHours to 24 for menu and price searches", () => {
    const body = buildExaSearchBody({ query: "The Test Arms drinks menu", purpose: "menu" });
    expect(body.contents.highlights).toBe(true);
    expect(body.contents.maxAgeHours).toBe(24);
  });

  it("sets top-level maxAgeHours 24 on /contents for menu and price pages", () => {
    const body = buildExaContentsBody({
      urls: ["https://thetestarms.example/menu"],
      purpose: "menu",
    });
    expect(body.highlights).toBe(true);
    expect(body.maxAgeHours).toBe(24);
    expect("contents" in body ? body.contents : undefined).toBeUndefined();
  });
});

describe("grounded structured output", () => {
  const fetchedAt = "2026-08-25T12:00:00.000Z";

  it("does not fetch a menu URL with no grounding citation", () => {
    expect(
      groundedMenuUrls({
        content: { menuOrPricePages: ["https://thetestarms.example/menu"] },
        grounding: [],
      }),
    ).toEqual([]);
    expect(
      groundedMenuUrls({
        content: { menuOrPricePages: ["https://thetestarms.example/menu"] },
        grounding: [
          {
            field: "menuOrPricePages[0]",
            citations: [{ url: "https://thetestarms.example/", title: "Home" }],
            confidence: "high",
          },
        ],
      }),
    ).toEqual(["https://thetestarms.example/menu"]);
  });

  it("drops a synthesized field with no citation", () => {
    expect(
      observationsFromExaOutput(
        { history: "Founded in 1066." },
        [{ field: "history", citations: [], confidence: "low" }],
        fetchedAt,
      ),
    ).toEqual([]);
  });
});

describe("checkpointed shards", () => {
  it("resumes from the persisted row count, including a short tail shard", async () => {
    const dir = await tmp();
    await writeShardAtomic(dir, 0, Array.from({ length: SHARD_SIZE }, (_, i) => ({ osmId: `node/${i}` })));
    await writeShardAtomic(dir, 1, [{ osmId: "node/tail-0" }, { osmId: "node/tail-1" }]);
    expect(nextShardIndex(dir)).toBe(2);
    expect(await persistedShardRowCount(dir)).toBe(SHARD_SIZE + 2);
  });
});

describe("fatal Exa errors", () => {
  const fetchedAt = "2026-08-27T00:00:00.000Z";
  const pub = {
    osmId: "node/42",
    name: "The Test Arms",
    amenity: "pub",
    lat: 51.5,
    lng: -0.1,
    addressTags: {},
    website: {
      value: "https://thetestarms.example/",
      sourceUrl: "https://www.openstreetmap.org/node/42",
      fetchedAt,
    },
    socialTags: {},
    license: ODBL_LICENSE,
    attribution: ODBL_ATTRIBUTION,
    sourceUrl: "https://www.openstreetmap.org/node/42",
    fetchedAt,
  };

  it("does not swallow an Exa credits refusal as an empty observation list", async () => {
    const search = vi.fn(async () => {
      throw new Error('Exa 402: {"tag":"NO_MORE_CREDITS"}');
    });
    const contents = vi.fn(async () => {
      throw new Error('Exa 402: {"tag":"NO_MORE_CREDITS"}');
    });
    await expect(
      enrichPubWithClient(pub, { mock: false, search, contents }, fetchedAt),
    ).rejects.toThrow(/NO_MORE_CREDITS|Exa 402/);
  });
});
