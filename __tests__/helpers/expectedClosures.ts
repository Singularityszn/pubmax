import confirmedClosures from "@/data/confirmed_pub_closures.json";
import { currentClosureRecord } from "@/lib/closureEvidence.mjs";

// Compare each public surface with the source records, independently of
// the venue loader's closure cache.
export function expectedClosedIds() {
  return new Set(confirmedClosures.filter((row) => currentClosureRecord(row)).map((row) => row.venueId));
}
