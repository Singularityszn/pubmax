import { minutesUntilClose } from "@/lib/lastOrders";
import { openingHoursAreFresh } from "@/lib/planRouteEvidence";

export const LAST_ORDERS_HOURS_PATH = "/data/last_orders/london_hours.json";

/** A pub must have at least this long left on its sourced hours to be listed. */
const LAST_ORDERS_MIN_MINUTES = 30;

export type LastOrdersPub = {
  venueId: string;
  name: string;
  lat: number;
  lng: number;
  openingHours: string;
  /** The mapper's `check_date:opening_hours`, or null when OSM states none. */
  hoursCheckDate: string | null;
  hoursReadOn?: string | null;
};

export type LastOrdersHoursPack = {
  /** The day the OSM extract was read, YYYY-MM-DD, or null. */
  readOn: string | null;
  pubs: LastOrdersPub[];
};

const DAY = /^\d{4}-\d{2}(?:-\d{2})?$/;

function isPackRow(value: unknown): value is [string, string, number, number, string, string] {
  return (
    Array.isArray(value)
    && value.length === 6
    && typeof value[0] === "string"
    && value[0].startsWith("venue-")
    && typeof value[1] === "string"
    && value[1].length > 0
    && typeof value[2] === "number"
    && Number.isFinite(value[2])
    && typeof value[3] === "number"
    && Number.isFinite(value[3])
    && typeof value[4] === "string"
    && value[4].length > 0
    && typeof value[5] === "string"
  );
}

/** The hours pack, or null when it is not one. A malformed row is dropped. */
export function parseLastOrdersHoursPack(value: unknown): LastOrdersHoursPack | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as { version?: unknown; readOn?: unknown; rows?: unknown };
  if (record.version !== 1 || !Array.isArray(record.rows)) return null;
  const readOn = typeof record.readOn === "string" && DAY.test(record.readOn) ? record.readOn : null;
  const pubs: LastOrdersPub[] = [];
  for (const row of record.rows) {
    if (!isPackRow(row)) continue;
    pubs.push({
      venueId: row[0],
      name: row[1],
      lat: row[2],
      lng: row[3],
      openingHours: row[4],
      hoursCheckDate: DAY.test(row[5]) ? row[5] : null,
      hoursReadOn: readOn,
    });
  }
  return { readOn, pubs };
}

export function lastOrdersClosingAnswer(pub: LastOrdersPub, now: Date) {
  const date = pub.hoursCheckDate ?? pub.hoursReadOn;
  return minutesUntilClose(openingHoursAreFresh(date, now.getTime()) ? pub.openingHours : null, now);
}

/** The map caption while the Last orders filter is on. */
export const LAST_ORDERS_FILTER_CAPTION =
  "Showing pubs with recent OpenStreetMap hours that run at least 30 more minutes.";

/** The map caption when the Last orders hours could not be read. */
export const LAST_ORDERS_FILTER_FAILED =
  "We could not read pub hours, so no pub is shown as open. Turn Last orders off to see every pub.";

/** The map's `?lastOrders=1`: arrive with the Last orders filter on. */
const LAST_ORDERS_MAP_PARAM = "lastOrders";

/** Whether a map address asks for the Last orders filter. */
export function lastOrdersMapRequested(search: string): boolean {
  return new URLSearchParams(search).get(LAST_ORDERS_MAP_PARAM) === "1";
}

/**
 * The map's Last orders filter: every pub whose sourced hours run at least
 * {@link LAST_ORDERS_MIN_MINUTES} more at `now`, or that never closes tonight.
 * Unknown, closed and closing-soon pubs are not in the set, so the filter
 * hides them rather than showing a pin as open on no evidence.
 */
export function lastOrdersOpenVenueIds(pubs: readonly LastOrdersPub[], now: Date): Set<string> {
  const ids = new Set<string>();
  for (const pub of pubs) {
    const answer = lastOrdersClosingAnswer(pub, now);
    if (answer.state === "open-all-night") ids.add(pub.venueId);
    else if (answer.state === "open" && answer.minutesLeft >= LAST_ORDERS_MIN_MINUTES) ids.add(pub.venueId);
  }
  return ids;
}
