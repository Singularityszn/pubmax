import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { validateCuratedReviewedLookup } from "../scripts/lib/validateCuratedReviewedLookup.mjs";

it("rejects a reviewed lookup from another publication", () => {
  const directory = mkdtempSync(join(tmpdir(), "reviewed-lookup-"));
  try {
    const original = JSON.stringify({ "venue-one": ["venue-uk-one"] });
    const manifest = { curatedReviewedLookupDigest: createHash("sha256").update(original).digest("hex") };
    writeFileSync(join(directory, "curated-reviewed-keys.json"), original);
    expect(validateCuratedReviewedLookup(directory, manifest)).toEqual([]);
    writeFileSync(join(directory, "curated-reviewed-keys.json"), JSON.stringify({ "venue-other": ["venue-uk-other"] }));
    expect(validateCuratedReviewedLookup(directory, manifest)).toEqual(["curated reviewed lookup does not match the manifest"]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
