import "server-only";

import { londonServiceDay, plansTonight, type TonightRead, type TonightStopRow } from "@/lib/businessTonight";
import { admin, selectStore, whereVenueIdIn } from "@/lib/storeBackend";
import { storedVenueIds } from "@/lib/venueAliases";

type Read = (venueId: string, now: number) => Promise<TonightRead>;

/** A night its people set going. A draft, a finished night and a dropped one bring nobody. */
const GOING = ["ready", "active", "ending"];
const MAX_PLANS = 100;

const memoryRead: Read = async () => ({ plans: [] });

type StopRow = {
  position: unknown;
  plans: { start_time: unknown; plan_crew_members: { membership_revoked_at: unknown }[] | null } | null;
};

// The select names every column that leaves the database: a place in the
// order, a start time, and one empty marker for each seat. Nothing that says who.
// `plansTonight` rounds the time and drops the stop number before the answer leaves the server.
const durableRead: Read = async (venueId, now) => {
  const { start, end } = londonServiceDay(now);
  const { data, error } = await whereVenueIdIn(
    admin().from("plan_stops").select("position,plans!inner(start_time,plan_crew_members!plan_crew_members_plan_id_fkey(membership_revoked_at))"),
    await storedVenueIds(venueId),
  )
    .in("plans.status", GOING)
    .gte("plans.start_time", start)
    .lt("plans.start_time", end)
    .limit(MAX_PLANS);
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as unknown as StopRow[]).map((row): TonightStopRow => ({
    position: row.position,
    startTime: row.plans?.start_time,
    people: (row.plans?.plan_crew_members ?? []).filter((seat) => seat.membership_revoked_at === null).length,
  }));
  return { plans: plansTonight(rows, now) };
};

/** Tonight's Plans with a stop at this pub. THROWS on a failed read, so a fault never reads as a quiet night. */
export function readBusinessTonight(venueId: string, now = Date.now()): Promise<TonightRead> {
  return selectStore(memoryRead, durableRead)(venueId, now);
}
