import "server-only";

import { memoryPlans, planMemory } from "@/lib/planMemory.server";
import { passportDay, type BeenSighting } from "@/lib/profilePassport";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

const PAGE = 500;
const PLANS_AT_ONCE = 100;

type Arrival = {
  id: string;
  plan_id: string;
  actor_member_id: string | null;
  stop_position: number | null;
  venue_id: string | null;
  route_revision: number | null;
  created_at: string;
};
type Completion = { plan_id: string; completed_at: string; route_revision: number; route_snapshot: unknown };
type SnapshotStop = { venueId: string; venueName: string; position: number };

async function readPages<Row extends { id: string }>(
  read: (after: string | undefined) => PromiseLike<{ data: Row[] | null; error: { message: string } | null }>,
): Promise<Row[]> {
  const rows: Row[] = [];
  let after: string | undefined;
  for (;;) {
    const { data, error } = await read(after);
    if (error) throw new Error(error.message);
    if (!data?.length) return rows;
    rows.push(...data);
    const next = data[data.length - 1]!.id;
    if (!next || (after && next <= after)) throw new Error("Plan visit pages did not advance");
    after = next;
  }
}

function snapshotStops(snapshot: unknown): Map<number, SnapshotStop> {
  const stops = (Array.isArray(snapshot) ? snapshot : []) as Array<Partial<SnapshotStop> | null>;
  return new Map(stops.flatMap((stop) =>
    typeof stop?.venueId === "string" && stop.venueId && typeof stop.position === "number"
      ? [[stop.position, { venueId: stop.venueId, venueName: stop.venueName ?? "", position: stop.position }] as const]
      : []));
}

/**
 * When each finished route is first proved to be in force. An arrival with no
 * venue of its own names only a stop number, so it can be placed on the final
 * route only from this instant. No entry means the time of the last edit is unknown.
 */
async function finalRouteStarts(
  db: ReturnType<typeof requireSupabaseAdmin>,
  completions: readonly Completion[],
  arrivals: readonly Arrival[],
): Promise<Map<string, number>> {
  const revisions = new Map(completions.map((row) => [row.plan_id, row.route_revision]));
  const starts = new Map<string, number>();
  const prove = (planId: string, at: number) => {
    if (Number.isFinite(at)) starts.set(planId, Math.min(at, starts.get(planId) ?? Infinity));
  };
  // Every route edit raises the revision, so revision 1 was never edited.
  for (const [planId, revision] of revisions) if (revision === 1) starts.set(planId, -Infinity);
  for (const row of arrivals) {
    if (row.venue_id && row.route_revision === revisions.get(row.plan_id)) prove(row.plan_id, Date.parse(row.created_at));
  }
  const edited = [...revisions.keys()].filter((planId) => revisions.get(planId) !== 1);
  if (!edited.length) return starts;
  const accepted = await readPages((after) => {
    const query = db.from("plan_route_proposals").select("id, plan_id, expected_route_revision, decided_at")
      .in("plan_id", edited).eq("status", "accepted").order("id", { ascending: true }).limit(PAGE);
    return after ? query.gt("id", after) : query;
  });
  for (const row of accepted) {
    if (row.decided_at && row.expected_route_revision + 1 === revisions.get(row.plan_id)) {
      prove(row.plan_id, Date.parse(row.decided_at));
    }
  }
  return starts;
}

/** The seats that tapped "I'm here" on a plan. Throws when they cannot be read. */
export async function readArrivedMembers(planId: string): Promise<Set<string>> {
  if (!isSupabaseConfigured()) {
    const plan = memoryPlans.get(planId);
    const arrivals = new Set(plan?.actions.flatMap((action) => action.type === "arrived" ? [action.id] : []));
    const requests = [...planMemory.actionRequests];
    return new Set(plan?.crew.flatMap(({ id }) => requests.some(([request, made]) =>
      request.startsWith(`${planId}:${id}:`) && arrivals.has(made.actionId)) ? [id] : []));
  }
  const db = requireSupabaseAdmin();
  const rows = await readPages((after) => {
    const query = db.from("plan_actions").select("id, actor_member_id")
      .eq("plan_id", planId).eq("type", "arrived").order("id", { ascending: true }).limit(PAGE);
    return after ? query.gt("id", after) : query;
  });
  return new Set(rows.flatMap((row) => row.actor_member_id ? [row.actor_member_id] : []));
}

/**
 * The pubs a person checked in to on their finished plans, each on the day of
 * the check-in. Hosting, joining, another mate's check-in and the completion's
 * qualifying stop are not a visit by this person.
 */
export async function readOwnPlanVisits(ownerUserId: string): Promise<BeenSighting[]> {
  const db = requireSupabaseAdmin();
  const seats = await readPages((after) => {
    const query = db.from("plan_crew_members").select("id, plan_id")
      .eq("user_id", ownerUserId).order("id", { ascending: true }).limit(PAGE);
    return after ? query.gt("id", after) : query;
  });
  const seatIds = new Set(seats.map((seat) => seat.id));
  const planIds = [...new Set(seats.map((seat) => seat.plan_id))];
  const visits: BeenSighting[] = [];
  for (let offset = 0; offset < planIds.length; offset += PLANS_AT_ONCE) {
    const done = await db.from("plan_completions")
      .select("plan_id, completed_at, route_revision, route_snapshot", { count: "exact" })
      .in("plan_id", planIds.slice(offset, offset + PLANS_AT_ONCE));
    if (done.error) throw new Error(done.error.message);
    if (!done.data || done.count !== done.data.length) throw new Error("Incomplete plan completions");
    const completions = new Map((done.data as Completion[]).map((row) => [row.plan_id, row]));
    if (!completions.size) continue;
    const arrivals: Arrival[] = await readPages((after) => {
      const query = db.from("plan_actions")
        .select("id, plan_id, actor_member_id, stop_position, venue_id, route_revision, created_at")
        .in("plan_id", [...completions.keys()]).eq("type", "arrived").order("id", { ascending: true }).limit(PAGE);
      return after ? query.gt("id", after) : query;
    });
    const own = arrivals.filter((row) => row.actor_member_id && seatIds.has(row.actor_member_id));
    const unplaced = new Set(own.filter((row) => !row.venue_id).map((row) => row.plan_id));
    const starts = unplaced.size
      ? await finalRouteStarts(db, [...completions.values()].filter((row) => unplaced.has(row.plan_id)), arrivals)
      : new Map<string, number>();
    const routes = new Map([...completions].map(([planId, row]) => [planId, snapshotStops(row.route_snapshot)]));
    for (const row of own) {
      const route = routes.get(row.plan_id)!;
      const date = passportDay(row.created_at || completions.get(row.plan_id)!.completed_at);
      if (row.venue_id) {
        // The arrival names its own pub, which a later swap does not change.
        const venueName = [...route.values()].find((stop) => stop.venueId === row.venue_id)?.venueName ?? "";
        visits.push({ venueId: row.venue_id, venueName, date, source: "plan" });
        continue;
      }
      const start = starts.get(row.plan_id);
      const stop = row.stop_position === null ? undefined : route.get(row.stop_position);
      if (stop && start !== undefined && Date.parse(row.created_at) >= start) {
        visits.push({ venueId: stop.venueId, venueName: stop.venueName, date, source: "plan" });
      }
    }
  }
  return visits;
}
