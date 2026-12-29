// THE ONE CLIENT READ OF A PLAN (GET /api/plans/[id]).
//
// A plan page shows one Plan on many surfaces: the card, the route, the crew,
// the invite link, the night card. Each one used to send its own request, and
// again when the viewer or the seat settled, so one view sent this heavy read
// seven to nine times. A seat change can still require a second, authorised read.
//
// The answer is held for the page, the viewer and the seat that read it, and only
// while a surface is watching. Nothing is held by the clock. A write, a realtime event,
// the poll or a retry asks again with `rereadPlanMember`, and two of them in the
// same moment share one request.

import { readSupabaseSessionSignal } from "@/lib/authProviderRevision";
import { isPlanPreviewProjection } from "@/lib/planPrivacy";
import { PLAN_HTTP_ONLY_SESSION, PLAN_SEAT_UNCHANGED, fetchPlanSeat, parsePlanCapabilitySnapshot, planCapabilityEvent, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";

export type PlanMemberResult =
  | { state: "received"; body: unknown }
  | { state: "unavailable" }
  | { state: "refused"; status: number };

type Read = {
  /** The page that asked. The app shell outlives a page, and the next page reads for itself. */
  page: string;
  viewer: AbortSignal;
  capability: string;
  /** The seat this device held for the read, or "" when the member cookie alone answered. */
  seat: string;
  /** The count of seat events when the read began. The cookie seat's marker is the same for every seat, so the marker alone cannot show a new one. */
  seatEvents: number;
  /** False in the task that began the read. Until it leaves, it still sees every change a caller has heard of. */
  sent: boolean;
  result: PlanMemberResult | null;
  request: Promise<PlanMemberResult>;
};

const reads = new Map<string, Read>();
type Listener = (result: PlanMemberResult) => void;
const watchers = new Map<string, { surfaces: Set<Listener>; seatEvents: number; stop: () => void }>();

async function send(planId: string, read: Read): Promise<PlanMemberResult> {
  try {
    // A seat held on this device speaks for itself. With none, the member cookie answers.
    const response = await fetchPlanSeat(`/api/plans/${planId}`, { cache: "no-store" }, { seat: read.seat || undefined });
    if (!response.ok) {
      discardBody(response);
      const temporary = response.status >= 500 || response.status === 408 || response.status === 429;
      return temporary ? { state: "unavailable" } : { state: "refused", status: response.status };
    }
    const body: unknown = await response.json();
    return read.viewer.aborted ? { state: "unavailable" } : { state: "received", body };
  } catch {
    return { state: "unavailable" };
  }
}

export const PLAN_READ_CHANGED = "pubmax:plan-route-changed";

function begin(planId: string, refresh: boolean, scope: Scope): Read {
  const read: Read = {
    ...scope,
    sent: false, result: null, request: Promise.resolve({ state: "unavailable" }),
  };
  read.request = send(planId, read).then((result) => {
    const current = reads.get(planId);
    if (!current) return { state: "unavailable" } as const;
    if (current !== read && current.result && current.result.state !== "unavailable") {
      // A later read answered first. Its answer is the newer one, and only the same page, viewer and seat may take it.
      const same = !read.viewer.aborted && current.page === read.page && current.viewer === read.viewer
        && current.capability === read.capability && current.seatEvents === read.seatEvents;
      return same ? current.result : ({ state: "unavailable" } as const);
    }
    read.result = result;
    const watched = watchers.get(planId);
    if (refresh && current === read && watched && result.state !== "unavailable"
      && read.viewer === readSupabaseSessionSignal() && read.page === window.location.pathname
      && read.capability === readPlanCapabilitySnapshot(planId) && read.seatEvents === watched.seatEvents) {
      for (const notify of watched.surfaces) notify(result);
      if (result.state === "received" && isPlanPreviewProjection(result.body)) {
        window.dispatchEvent(new CustomEvent(PLAN_READ_CHANGED, { detail: { planId } }));
      }
    }
    // With nobody watching, an answer is only shared while it is on its way.
    if (!watchers.has(planId) && reads.get(planId) === read) reads.delete(planId);
    return result;
  });
  queueMicrotask(() => { read.sent = true; });
  reads.set(planId, read);
  return read;
}

type Scope = Pick<Read, "viewer" | "page" | "capability" | "seatEvents" | "seat">;

function reuse(read: Read | undefined, scope: Scope, refresh: boolean): "replace" | "share" | "restore" {
  if (!read || read.page !== scope.page || read.viewer !== scope.viewer || read.result?.state === "unavailable") return "replace";
  if (read.seatEvents === scope.seatEvents && read.capability === scope.capability) {
    return refresh && (read.sent || read.result) ? "replace" : "share";
  }
  // A completed member GET already used this cookie. A join must never wait on a pending preview.
  if (!refresh && !read.seat && scope.seat === PLAN_HTTP_ONLY_SESSION && read.result?.state === "received"
    && read.result.body && !isPlanPreviewProjection(read.result.body)) return "restore";
  return "replace";
}

function request(planId: string, refresh: boolean): Promise<PlanMemberResult> {
  const read = reads.get(planId);
  const capability = readPlanCapabilitySnapshot(planId);
  const scope = {
    page: window.location.pathname, viewer: readSupabaseSessionSignal(), capability,
    seat: parsePlanCapabilitySnapshot(capability).token, seatEvents: watchers.get(planId)?.seatEvents ?? 0,
  };
  const action = reuse(read, scope, refresh);
  if (!read || action === "replace") return begin(planId, refresh, scope).request;
  if (action === "restore") Object.assign(read, scope);
  return read.request;
}

export function readPlanMember(planId: string): Promise<PlanMemberResult> {
  return request(planId, false);
}

export function rereadPlanMember(planId: string): Promise<PlanMemberResult> {
  return request(planId, true);
}

/** PATCH returns the saved route without the invite token. The next surface needs a complete GET. */
export function invalidatePlanMember(planId: string): void {
  reads.delete(planId);
}

/** Keep one Plan's answer while a surface shows it. Call the result when the surface leaves. */
export function watchPlanMember(planId: string, onRefresh: Listener = () => {}): () => void {
  let watched = watchers.get(planId);
  if (!watched) {
    // A seat check that ends with no seat changed nothing, so the answer that is held or on its way still stands.
    const onSeatEvent = (event: Event) => {
      if (watched && (event as CustomEvent<unknown>).detail !== PLAN_SEAT_UNCHANGED) watched.seatEvents += 1;
    };
    window.addEventListener(planCapabilityEvent(planId), onSeatEvent);
    watched = { surfaces: new Set(), seatEvents: 0, stop: () => window.removeEventListener(planCapabilityEvent(planId), onSeatEvent) };
    watchers.set(planId, watched);
  }
  watched.surfaces.add(onRefresh);
  const mine = watched;
  return () => {
    mine.surfaces.delete(onRefresh);
    // An effect that runs again leaves and returns in one task. Only a page that has gone lets the answer go.
    queueMicrotask(() => {
      if (mine.surfaces.size > 0 || watchers.get(planId) !== mine) return;
      mine.stop();
      watchers.delete(planId);
      reads.delete(planId);
    });
  };
}

export function resetPlanMemberReadsForTests(): void {
  reads.clear();
  for (const watched of watchers.values()) watched.stop();
  watchers.clear();
}
