import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function validateCuratedReviewedLookup(directory, manifest) {
  try {
    const lookup = readFileSync(join(directory, "curated-reviewed-keys.json"));
    const digest = createHash("sha256").update(lookup).digest("hex");
    return manifest.curatedReviewedLookupDigest === digest ? [] : ["curated reviewed lookup does not match the manifest"];
  } catch (error) {
    return [`curated reviewed lookup could not be read (${error.message})`];
  }
}
