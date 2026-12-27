// THE ONE CLIENT READ OF A PLAN (GET /api/plans/[id]).
//
// A plan page shows one Plan on many surfaces: the card, the route, the crew,
// the invite link, the night card. Each one used to send its own request, and
// again when the viewer or the seat settled, so one view sent this heavy read
// seven to nine times. Every surface now asks here, and one view sends it once.
//
// The answer is held for the page, the viewer and the seat that read it, and only
// while a surface is watching. Nothing is held by the clock. A write, a realtime event,
// the poll or a retry asks again with `rereadPlanMember`, and two of them in the
// same moment share one request.

import { readSupabaseSessionSignal } from "@/lib/authProviderRevision";
import { isPlanPreviewProjection } from "@/lib/planPrivacy";
import { fetchPlanSeat, parsePlanCapabilitySnapshot, planCapabilityEvent, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";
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
  /** Settles when a newer read takes this one's place. */
  replaced: Promise<void>;
  replace: () => void;
};

const reads = new Map<string, Read>();
const watchers = new Map<string, { surfaces: number; seatEvents: number; stop: () => void }>();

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

function begin(planId: string): Read {
  let replace = () => {};
  const replaced = new Promise<void>((resolve) => { replace = resolve; });
  const capability = readPlanCapabilitySnapshot(planId);
  const read: Read = {
    page: window.location.pathname, viewer: readSupabaseSessionSignal(), capability, seat: parsePlanCapabilitySnapshot(capability).token,
    seatEvents: watchers.get(planId)?.seatEvents ?? 0,
    sent: false, result: null, request: Promise.resolve({ state: "unavailable" }), replaced, replace,
  };
  read.request = send(planId, read).then((result) => {
    read.result = result;
    // With nobody watching, an answer is only shared while it is on its way.
    if (!watchers.has(planId) && reads.get(planId) === read) reads.delete(planId);
    return result;
  });
  queueMicrotask(() => { read.sent = true; });
  reads.get(planId)?.replace();
  reads.set(planId, read);
  return read;
}

function answeredAsMember(result: PlanMemberResult): boolean {
  return result.state === "received" && Boolean(result.body) && !isPlanPreviewProjection(result.body);
}

/** This view's answer for the viewer and seat here now: the one held, the one on its way, or a new one. */
export function readPlanMember(planId: string): Promise<PlanMemberResult> {
  const read = reads.get(planId);
  if (!read || read.page !== window.location.pathname || read.viewer !== readSupabaseSessionSignal() || read.result?.state === "unavailable") return begin(planId).request;
  const capability = readPlanCapabilitySnapshot(planId);
  const seatEvents = watchers.get(planId)?.seatEvents ?? 0;
  if (read.seatEvents === seatEvents && read.capability === capability) return read.request;
  // A seat that was here has changed or gone. Its answer is not the next seat's.
  if (read.seat) return begin(planId).request;
  const seat = parsePlanCapabilitySnapshot(capability).token;
  if (seat) {
    // A seat arrived. A read that already carried its member cookie returned the member's
    // Plan, so wait for the read that is away, or for a newer one, and then decide.
    if (!read.result) return Promise.race([read.request, read.replaced]).then(() => readPlanMember(planId));
    if (!answeredAsMember(read.result)) return begin(planId).request;
  }
  // No seat before and none now is the same stranger.
  Object.assign(read, { capability, seat, seatEvents });
  return read.request;
}

/** Ask again, after a write, a realtime event, the poll or a retry. Callers in one task share one request. */
export function rereadPlanMember(planId: string): Promise<PlanMemberResult> {
  const read = reads.get(planId);
  if (read && !read.sent && !read.result && read.viewer === readSupabaseSessionSignal()) return read.request;
  return begin(planId).request;
}

/** Keep one Plan's answer while a surface shows it. Call the result when the surface leaves. */
export function watchPlanMember(planId: string): () => void {
  let watched = watchers.get(planId);
  if (!watched) {
    const onSeatEvent = () => { if (watched) watched.seatEvents += 1; };
    window.addEventListener(planCapabilityEvent(planId), onSeatEvent);
    watched = { surfaces: 0, seatEvents: 0, stop: () => window.removeEventListener(planCapabilityEvent(planId), onSeatEvent) };
    watchers.set(planId, watched);
  }
  watched.surfaces += 1;
  const mine = watched;
  return () => {
    mine.surfaces -= 1;
    // An effect that runs again leaves and returns in one task. Only a page that has gone lets the answer go.
    queueMicrotask(() => {
      if (mine.surfaces > 0 || watchers.get(planId) !== mine) return;
      mine.stop();
      watchers.delete(planId);
      if (reads.get(planId)?.result) reads.delete(planId);
    });
  };
}

export function resetPlanMemberReadsForTests(): void {
  reads.clear();
  for (const watched of watchers.values()) watched.stop();
  watchers.clear();
}
