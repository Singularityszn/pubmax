// "Near me" for Night OS Ask and typed Pub Pal: which asks use the reader's
// position, and the one shape that position travels in.

import { withoutNearReader } from "@/lib/ask/nearReader";
import { routeAskDeterministically } from "@/lib/ask/routingPolicy";
import type { AskToolName } from "@/lib/ask/types";
import { defaultKnownAreas, deterministicAreaInText } from "@/lib/concierge/intentPolicy";
import { coarsenViewerPoint, type LatLngPoint } from "@/lib/geo";

const READER_PLACE_TOOLS: ReadonlySet<AskToolName> = new Set(["search_venues", "cheapest_pint_near", "propose_plan"]);

export const READER_PLACE_UNKNOWN = "I can't see where you are. Allow location, or name an area or a station.";

/**
 * True when the records alone answer this ask from where the reader is. A place
 * or area named in the ask wins over the reader's own. These asks never reach a
 * model, so the reader's position never does either.
 */
export function needsReaderPlace(text: string): boolean {
  const rest = withoutNearReader(text);
  if (rest === null || deterministicAreaInText(rest, defaultKnownAreas())) return false;
  const calls = routeAskDeterministically(text);
  return calls.length > 0 && calls.every((call) => READER_PLACE_TOOLS.has(call.name));
}

/** The position a request carries, coarsened again here, or null when it holds none. */
export function readerPointFrom(raw: unknown): LatLngPoint | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { lat, lng } = raw as Record<string, unknown>;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;
  return coarsenViewerPoint({ lat, lng });
}
