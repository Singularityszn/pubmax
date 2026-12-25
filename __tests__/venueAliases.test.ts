import { afterEach, describe, it, expect } from "vitest";
import { promises as fs } from "fs";
import os from "os";
import path from "path";

import {
  loadVenueAliasResolver,
  resolveCanonicalVenueId,
  resetVenueAliasesForTests,
  setVenueAliasesPathForTests,
} from "@/lib/venueAliases";

async function writeAliasFile(doc: unknown): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "venue-aliases-"));
  const file = path.join(dir, "venue_id_aliases.json");
  await fs.writeFile(file, JSON.stringify(doc));
  return file;
}

afterEach(() => {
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
});
