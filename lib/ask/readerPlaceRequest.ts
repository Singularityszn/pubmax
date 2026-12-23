import { withoutNearReader } from "@/lib/ask/nearReader";
import { coarsenViewerPoint, type LatLngPoint } from "@/lib/geo";
import { requestNearMePosition } from "@/lib/nearMeLocation";

/** A permission prompt left unanswered must not hold the ask for ever. */
const PROMPT_WAIT_MS = 12_000;

/** Whether this ask, or an earlier one it follows up, points at the reader. */
export function mayNeedReaderPoint(query: string, priorAsks: readonly string[]): boolean {
  return [query, ...priorAsks].some((text) => withoutNearReader(text) !== null);
}

/**
 * The reader's coarse position, asked for only when this ask needs it. Null
 * when it does not, or when the browser gives none: the server then says so.
 */
export async function readerPointForAsk(query: string, priorAsks: readonly string[]): Promise<LatLngPoint | null> {
  if (!mayNeedReaderPoint(query, priorAsks) || typeof navigator === "undefined" || !navigator.geolocation) return null;
  const [{ needsReaderPlace }, { refineRoutedAskQuery }] = await Promise.all([
    import("@/lib/ask/readerPlace"), import("@/lib/ask/router"),
  ]);
  if (!needsReaderPlace(refineRoutedAskQuery(query, priorAsks.at(-1), priorAsks))) return null;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), PROMPT_WAIT_MS);
    const settle = (point: LatLngPoint | null) => {
      clearTimeout(timer);
      resolve(point);
    };
    requestNearMePosition(null, ({ lat, lng }) => settle(coarsenViewerPoint({ lat, lng })), () => settle(null));
  });
}
