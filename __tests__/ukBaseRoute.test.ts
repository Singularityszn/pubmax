import { promises as fs } from "fs";
import path from "path";

import { beforeEach, describe, expect, it } from "vitest";

import { GET } from "@/app/api/uk-base/[id]/route";
import { resetUkBaseIndexForTests } from "@/lib/ukBaseIndex";
import { parseUkBaseManifest, ukBaseIdFor } from "@/lib/ukBasePubs";
import { defined } from "@/__tests__/helpers/defined";

async function firstCommittedId(): Promise<string> {
  const manifestRaw = await fs.readFile(
    path.join(process.cwd(), "public", "data", "uk_base", "manifest.json"),
    "utf8",
  );
  const manifest = parseUkBaseManifest(JSON.parse(manifestRaw));
  if (!manifest) throw new Error("Committed UK base manifest is malformed");
  const shardRaw = await fs.readFile(
    path.join(process.cwd(), "public", defined(manifest.shards[0]).url.replace(/^\//, "")),
    "utf8",
  );
  const shard = JSON.parse(shardRaw) as { pubs: Array<[string, ...unknown[]]> };
  return ukBaseIdFor(defined(shard.pubs[0])[0]);
}

beforeEach(() => {
  resetUkBaseIndexForTests();
});

describe("GET /api/uk-base/[id]", () => {
  it("returns a committed base pub", async () => {
    const id = await firstCommittedId();
    const res = await GET(new Request(`http://localhost/api/uk-base/${id}`), {
      params: Promise.resolve({ id }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { pub: { id: string; name: string } };
    expect(body.pub.id).toBe(id);
    expect(body.pub.name.length).toBeGreaterThan(0);
  });

  it("returns only the corrected address for Watergates Bar", async () => {
    const id = "venue-uk-n5581329427";
    const res = await GET(new Request(`http://localhost/api/uk-base/${id}`), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(200);
    const { pub } = await res.json();
    expect(pub.id).toBe(id);
    expect(pub.address).toBe("11-15 Watergate Street, Chester, CH1 2LB");
    expect(pub).not.toHaveProperty("sourceAddress");
  });

  // Next already decodes an App Router dynamic param, so `%25` in the path
  // reaches the handler as a literal `%`. A second decodeURIComponent threw
  // `URIError: URI malformed`, which nothing caught: the route answered a
  // bodyless 500 and left the one-envelope law behind. Every malformed param
  // is now the documented 400 with a readable body.
});
