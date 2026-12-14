import confirmedClosures from "@/data/confirmed_pub_closures.json";
import { currentClosure } from "@/lib/closureEvidence.mjs";

// Compare each public surface with the source records, independently of
// the venue loader's closure cache.
export function expectedClosedIds() {
  return new Set(confirmedClosures.filter((row) => currentClosure(row.observedAt)).map((row) => row.venueId));
}
