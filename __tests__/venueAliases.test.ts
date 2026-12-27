import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { promises as fs } from "fs";
import os from "os";
import path from "path";

import {
  loadVenueAliasResolver,
  lookupCanonicalVenueId,
  requireVenueAliasResolver,
  resolveCanonicalVenueId,
  resetVenueAliasesForTests,
  setVenueAliasesPathForTests,
} from "@/lib/venueAliases";

async function writeAliasFile(doc: unknown): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "venue-aliases-"));
  onTestFinished(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "venue_id_aliases.json");
  await fs.writeFile(file, JSON.stringify(doc));
  return file;
}

afterEach(() => {
  vi.restoreAllMocks();
  resetVenueAliasesForTests();
});

describe("resolveCanonicalVenueId", () => {
  it("maps a merged duplicate id to its canonical id", async () => {
    const file = await writeAliasFile({
      version: 1,
      aliases: { "venue-dupe1": "venue-canon", "venue-dupe2": "venue-canon" },
    });
    setVenueAliasesPathForTests(file);

    expect(await resolveCanonicalVenueId("venue-dupe1")).toBe("venue-canon");
    expect(await resolveCanonicalVenueId("venue-dupe2")).toBe("venue-canon");
    expect((await loadVenueAliasResolver()).status).toBe("ready");
  });

  it("shares a failed read across concurrent lookups and retries with separate published and joined ids", async () => {
    const file = await writeAliasFile({ aliases: { "venue-old": "venue-uk-n1" } });
    const joined = path.join(path.dirname(file), "joined.json");
    await fs.writeFile(joined, JSON.stringify({ joined: { n1: "venue-pub" } }));
    setVenueAliasesPathForTests(file, joined);
    const read = vi.spyOn(fs, "readFile").mockRejectedValueOnce(new Error("read interrupted"));

    await Promise.all([
      expect(lookupCanonicalVenueId("venue-old")).resolves.toEqual({ status: "unavailable" }),
      expect(loadVenueAliasResolver({ joined: false })).resolves.toMatchObject({ status: "unavailable" }),
      expect(requireVenueAliasResolver()).rejects.toThrow("Venue ids unavailable"),
    ]);

    const [direct, published, people, other] = await Promise.all([
      resolveCanonicalVenueId("venue-old"),
      requireVenueAliasResolver({ joined: false }),
      requireVenueAliasResolver(),
      requireVenueAliasResolver(),
    ]);
    expect(direct).toBe("venue-uk-n1");
    expect(published.canonical("venue-old")).toBe("venue-uk-n1");
    expect(people.canonical("venue-old")).toBe("venue-pub");
    expect(other.storedIds("venue-pub").sort()).toEqual(["venue-old", "venue-pub", "venue-uk-n1"]);
    expect(read.mock.calls.map(([name]) => name)).toEqual([file, file, joined]);
  });
});
