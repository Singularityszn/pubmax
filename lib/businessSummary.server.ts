import "server-only";

import { businessWindow, summariseBusiness, type BusinessSummary, type VenueCountRow } from "@/lib/businessSummary";
import { londonWallTimeToUtcMs } from "@/lib/londonWallTime";
import { WANT_TO_VISIT_LIST } from "@/lib/savedListPolicy";
import { admin, selectStore, whereVenueIdIn } from "@/lib/storeBackend";
import { storedVenueIds } from "@/lib/venueAliases";
import { isVenueSignal } from "@/lib/venueSignals";

type Read = (venueId: string, now: number) => Promise<BusinessSummary>;
type CountResult = { count: number | null; error: { message: string } | null };

const none = { current: 0, previous: 0 };
const memoryRead: Read = async (_venueId, now) => summariseBusiness({ rows: [], since: null, wanted: none, planned: none, came: none, visits: none, now });

function londonMidnightIso(day: string): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(londonWallTimeToUtcMs(year, month, date, 0)).toISOString();
}

function counted({ count, error }: CountResult): number {
  if (error || count === null) throw new Error(error?.message ?? "count missing");
  return count;
}

const durableRead: Read = async (venueId, now) => {
  const ids = await storedVenueIds(venueId);
  const window = businessWindow(now);
  const currentStart = londonMidnightIso(window.current);
  const previousStart = londonMidnightIso(window.previous);
  const wanted = () => whereVenueIdIn(
    admin().from("saved_pubs").select("id", { count: "exact", head: true }).eq("list_type", WANT_TO_VISIT_LIST), ids);
  const planned = () => whereVenueIdIn(
    admin().from("plan_stops").select("id,plans!inner(created_at)", { count: "exact", head: true }), ids);
  const visits = () => whereVenueIdIn(
    admin().from("pub_visits").select("visit_day", { count: "exact", head: true }), ids);
  const [counts, first, wantedNow, wantedBefore, plannedNow, plannedBefore, groups, visitsNow, visitsBefore] = await Promise.all([
    whereVenueIdIn(admin().from("venue_daily_counts").select("count_day,signal,total"), ids).gte("count_day", window.previous),
    admin().from("venue_daily_counts").select("count_day").order("count_day").limit(1),
    wanted().gte("created_at", currentStart),
    wanted().gte("created_at", previousStart).lt("created_at", currentStart),
    planned().gte("plans.created_at", currentStart),
    planned().gte("plans.created_at", previousStart).lt("plans.created_at", currentStart),
    whereVenueIdIn(admin().from("table_requests").select("party_size,requested_date").eq("outcome", "came"), ids)
      .gte("requested_date", window.previous),
    visits().gte("visit_day", window.current),
    visits().gte("visit_day", window.previous).lt("visit_day", window.current),
  ]);
  const failure = counts.error ?? first.error ?? groups.error;
  if (failure) throw new Error(failure.message);
  const people = (current: boolean) => (groups.data ?? [])
    .filter((group) => (group.requested_date >= window.current) === current)
    .reduce((total, group) => total + group.party_size, 0);
  const rows = (counts.data ?? []).flatMap((row): VenueCountRow[] =>
    isVenueSignal(row.signal) ? [{ day: row.count_day, signal: row.signal, total: row.total }] : []);
  return summariseBusiness({
    rows,
    since: first.data?.[0]?.count_day ?? null,
    wanted: { current: counted(wantedNow), previous: counted(wantedBefore) },
    planned: { current: counted(plannedNow), previous: counted(plannedBefore) },
    came: { current: people(true), previous: people(false) },
    visits: { current: counted(visitsNow), previous: counted(visitsBefore) },
    now,
  });
};

/** One pub's own figures. THROWS on a failed read, so a fault never reads as a quiet week. */
export function readBusinessSummary(venueId: string, now = Date.now()): Promise<BusinessSummary> {
  return selectStore(memoryRead, durableRead)(venueId, now);
}
