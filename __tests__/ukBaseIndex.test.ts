import { promises as fs } from "fs";
import path from "path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { getUkBaseIdIndex, lookupUkBasePub, lookupUkBasePubs, resetUkBaseIndexForTests } from "@/lib/ukBaseIndex";
import { encodeUkBaseShardHints } from "@/lib/ukBaseShardHints";
import { UK_BASE_ID_PREFIX } from "@/lib/cityVenueIds";
import {
  parseUkBaseManifest,
  ukBaseIdFor,
} from "@/lib/ukBasePubs";
import { defined } from "@/__tests__/helpers/defined";

// The server-side membership index for `venue-uk-…` ids — the thing that lets
// /api/price-submit accept a real base pub without accepting a fabricated id
// on shape alone. Asserted against the committed shard pack, not fixtures, so
// a pack refresh that broke the decode would fail here first.

async function committedManifest() {
  const manifestRaw = await fs.readFile(
    path.join(process.cwd(), "public", "data", "uk_base", "manifest.json"),
    "utf8",
  );
  const manifest = parseUkBaseManifest(JSON.parse(manifestRaw));
  if (!manifest) throw new Error("Committed UK base manifest is malformed");
  return manifest;
}

async function firstCommittedOsmRef(): Promise<string> {
  const manifest = await committedManifest();
  const shardRaw = await fs.readFile(
    path.join(process.cwd(), "public", defined(manifest.shards[0]).url.replace(/^\//, "")),
    "utf8",
  );
  const shard = JSON.parse(shardRaw) as { pubs: Array<[string, ...unknown[]]> };
  return defined(shard.pubs[0])[0];
}

async function withMutatedFirstShard(
  mutate: (body: Record<string, unknown>) => void,
): Promise<Awaited<ReturnType<typeof getUkBaseIdIndex>>> {
  const manifestPath = path.join(
    process.cwd(),
    "public",
    "data",
    "uk_base",
    "manifest.json",
  );
  const manifest = parseUkBaseManifest(
    JSON.parse(await fs.readFile(manifestPath, "utf8")),
  );
  if (!manifest) throw new Error("Committed UK base manifest is malformed");
  const shardPath = path.join(
    process.cwd(),
    "public",
    defined(manifest.shards[0]).url.replace(/^\//, ""),
  );
  const realReadFile = fs.readFile.bind(fs);
  const readSpy = vi.spyOn(fs, "readFile").mockImplementation(
    async (...args: Parameters<typeof fs.readFile>) => {
      const raw = await realReadFile(...args);
      if (String(args[0]) !== shardPath || typeof raw !== "string") return raw;
      const body = JSON.parse(raw) as Record<string, unknown>;
      mutate(body);
      return JSON.stringify(body);
    },
  );

  try {
    return await getUkBaseIdIndex();
  } finally {
    readSpy.mockRestore();
  }
}

beforeEach(() => {
  resetUkBaseIndexForTests();
});

describe("getUkBaseIdIndex", () => {
  it("answers has() for a real shard row's id", async () => {
    const osmRef = await firstCommittedOsmRef();
    const result = await getUkBaseIdIndex();
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.ids.has(ukBaseIdFor(osmRef))).toBe(true);
  });

  it("rejects a well-formed id that no shard carries", async () => {
    const result = await getUkBaseIdIndex();
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.ids.has(`${UK_BASE_ID_PREFIX}n0000000000`)).toBe(false);
  });

  it("reports unavailable when a shard silently drops a malformed or missing row", async () => {
    expect(
      await withMutatedFirstShard((body) => {
        const pubs = body.pubs as unknown[];
        pubs[0] = ["n-broken", "", "", 51.5, -0.1];
      }),
    ).toEqual({ status: "unavailable" });

    resetUkBaseIndexForTests();
    expect(
      await withMutatedFirstShard((body) => {
        const pubs = body.pubs as unknown[];
        pubs.pop();
      }),
    ).toEqual({ status: "unavailable" });
  });
});

describe("lookupUkBasePub", () => {
  it("retries a damaged cell and never treats one pub or a batch as proof of full membership", async () => {
    const prefix = "/data/uk_base/packs/1234567890abcdef/";
    const manifest = JSON.stringify({
      version: 1, urlPrefix: prefix,
      shards: [
        { id: "first", count: 2, bbox: [-5, 50, -4, 51] },
        { id: "second", count: 1, bbox: [-4, 50, -3, 51] },
      ],
    });
    const row = (ref: string) => [ref, "The Bell", "", 50.5, -4.5, ""];
    const first = JSON.stringify({ version: 1, cell: "first", pubs: [row("n1"), row("n2")] });
    const second = JSON.stringify({ version: 1, cell: "second", pubs: [row("n3")] });
    const encode = (other: string) =>
      encodeUkBaseShardHints(manifest, (url) => url === prefix + "first.json" ? first : other);
    const hints = encode(second);
    expect(() => encode(second.replace("n3", "n1"))).toThrow("Duplicate");
    let firstCell = first.replace("n2", "n4");
    let otherCell: string | null = second;
    const read = fs.readFile.bind(fs);
    const spy = vi.spyOn(fs, "readFile").mockImplementation(async (...args: Parameters<typeof fs.readFile>) => {
      const file = String(args[0]);
      if (file.endsWith("/data/uk_base/manifest.json")) return manifest;
      if (file.endsWith(prefix + "first.json")) return firstCell;
      if (file.endsWith(prefix + "second.json")) {
        if (!otherCell) throw new Error("unavailable");
        return otherCell;
      }
      return read(...args);
    });
    try {
      resetUkBaseIndexForTests(hints);
      expect(await lookupUkBasePubs([])).toEqual(new Map());
      expect(spy).not.toHaveBeenCalled();

      const pair = ["venue-uk-n2", "venue-uk-n1"];
      expect([...(await lookupUkBasePubs(pair)).values()]).toEqual([
        { status: "unavailable" }, { status: "unavailable" },
      ]);
      firstCell = first;
      otherCell = null;
      resetUkBaseIndexForTests(hints);
      spy.mockClear();
      const batch = await lookupUkBasePubs([...pair, "venue-uk-n2"]);
      expect([...batch.values()]).toMatchObject([
        { status: "ready", pub: { id: "venue-uk-n2" } },
        { status: "ready", pub: { id: "venue-uk-n1" } },
      ]);
      expect(spy.mock.calls.map(([file]) => String(file)).filter((file) => file.includes("/data/uk_base/")))
        .toEqual([expect.stringMatching(/\/manifest\.json$/), expect.stringMatching(/\/first\.json$/)]);
      expect(await getUkBaseIdIndex()).toEqual({ status: "unavailable" });
      expect((await lookupUkBasePubs(pair)).get("venue-uk-n1")).toEqual({ status: "unavailable" });
      otherCell = second;
      const recovered = await lookupUkBasePubs(["venue-uk-n1", "venue-uk-n4"]);
      expect([...recovered.values()]).toMatchObject([
        { status: "ready", pub: { id: "venue-uk-n1" } }, { status: "missing" },
      ]);

      firstCell = first.replace("n2", "n4");
      resetUkBaseIndexForTests(hints);
      expect(await lookupUkBasePub("venue-uk-n1")).toEqual({ status: "unavailable" });
      expect(await getUkBaseIdIndex()).toEqual({ status: "unavailable" });
      expect((await lookupUkBasePubs(["venue-uk-n4"])).get("venue-uk-n4")).toEqual({ status: "unavailable" });
      firstCell = first;
      expect(await lookupUkBasePub("venue-uk-n4")).toEqual({ status: "missing" });

      resetUkBaseIndexForTests(hints);
      otherCell = null;
      expect(await lookupUkBasePub("venue-uk-n1")).toMatchObject({ status: "ready", pub: { id: "venue-uk-n1" } });
      expect(await getUkBaseIdIndex()).toEqual({ status: "unavailable" });
      expect(await lookupUkBasePub("venue-uk-n4")).toEqual({ status: "unavailable" });

      resetUkBaseIndexForTests(Buffer.from("corrupt"));
      otherCell = second.replace("n3", "n1");
      expect(await getUkBaseIdIndex()).toEqual({ status: "unavailable" });
      expect(await lookupUkBasePub("venue-uk-n1")).toEqual({ status: "unavailable" });
      otherCell = second;
      expect(await lookupUkBasePub("venue-uk-n4")).toEqual({ status: "missing" });
      expect(await getUkBaseIdIndex()).toEqual({
        status: "ready", ids: new Set(["venue-uk-n1", "venue-uk-n2", "venue-uk-n3"]),
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("treats a pub verified permanently closed as missing", async () => {
    const osmRef = await firstCommittedOsmRef();
    expect(await lookupUkBasePub(ukBaseIdFor(osmRef), new Set([osmRef]))).toEqual({
      status: "missing",
    });
  });
});
