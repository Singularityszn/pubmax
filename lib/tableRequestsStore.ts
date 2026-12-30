// Table requests store - dual backend (process-memory + Supabase
// public.table_requests, migrations 0219, 0241 and 0326).
//
// Delivery lifecycle and visibility:
// docs/rules/lib-shared-seams-stores-http-freshness-brand.md
// #a-table-request-is-a-message-to-a-pub-and-only-a-send-counts-as-sent.
//
// A row holds the requester's name and the contact they chose for the pub to
// reply to, so browser roles hold no grant at all (0219), and the operator
// read returns `OperatorTableRequest`, which never carries the account id.
//
// Sending takes no payment and reserves no seats. Nothing that ranks, colours,
// bands or orders a venue may import it.
//
// A HARD durable write failure THROWS.

import "server-only";

import { randomUUID } from "crypto";

import {
  TABLE_REQUEST_CONTACT_KINDS,
  TABLE_REQUEST_DELIVERIES,
  TABLE_REQUEST_OUTCOMES,
  canAnswerTableRequest,
  transitionTableRequestDelivery,
  type TableRequestDeliveryEvent,
  type TableRequest,
  type TableRequestContactKind,
  type TableRequestDelivery,
  type TableRequestFields,
  type TableRequestOutcome,
} from "@/lib/tableRequests";
import { everyRow } from "@/lib/pubRows.server";
import { londonClockInstant } from "@/lib/londonWallTime";
import { londonDayKey } from "@/lib/londonHour";
import { floorFor, resetFloors, fitsArea, memoryTableStays } from "@/lib/tableServiceStore";
import { earliestHoldDay, keepsArea } from "@/lib/tableHolds";
import {
  admin,
  createDualBackendStore,
  createFailSoftGuard,
  whereVenueIdIn,
} from "@/lib/storeBackend";
import { storedVenueIds } from "@/lib/venueAliases";
import { memoryVenueOperatorStore, venueOperatorsStore } from "@/lib/venueOperatorsStore";
import { memoryAreaSeats, memoryAreaVenue } from "@/lib/venueAreasStore";

const TABLE = "table_requests";
const STORE_TAG = "table-requests";

/** The newest requests, plus any older groups still keeping an area. */
const MAX_TABLE_REQUEST_ROWS = 50;
/** One day's requests and the unanswered ones still to come, at most. Past it the day's read fails: it never counts part of the rows. */
const DAY_REQUESTS_MAX = 500;
/** The account export's read of the requester's own rows, at most. */
const MAX_OWNER_ROWS = 200;

type TableRequestsRead = { status: "ready" | "degraded"; requests: TableRequest[] };

export type TableRequestsStore = {
  findForRequester(id: string, requesterUserId: string): Promise<TableRequest | null>;
  /** Store a request. Given an `id` that is already stored, it changes nothing and returns it. */
  create(fields: TableRequestFields, now?: number, id?: string, initial?: "pending" | "resolving"): Promise<TableRequest>;
  /** Compare the state and revision. Null means the claim was refused. */
  transition(request: TableRequest, event: TableRequestDeliveryEvent, now?: number): Promise<TableRequest | null>;
  /** THROWS on a hard failure. False when the pending state or revision does not match. */
  markEmailed(id: string, now?: number, revision?: number): Promise<boolean>;
  /** Remove a request whose email was not sent. False when there was none. THROWS on a hard failure. */
  discard(id: string): Promise<boolean>;
  /** Record a pub's answer to a request it was sent. Null when the pub, the state or the day refuses it. THROWS on a hard failure. */
  answer(id: string, venueId: string, operator: string, from: TableRequestOutcome | null, to: TableRequestOutcome, revision?: number, now?: number): Promise<TableRequest | null>;
  /**
   * Keep one of the pub's areas for a request it said yes to, or let it go with null. Null when the pub, the
   * answer, the area or the area the tapper saw refuses it. THROWS on a hard failure.
   */
  hold(id: string, venueId: string, operator: string, from: string | null, areaId: string | null, revision?: number): Promise<TableRequest | null>;
  /** Emailed requests for one pub under any of its ids, newest first. Fail-soft (degraded, []). */
  listEmailedForVenue(venueId: string): Promise<TableRequestsRead>;
  /**
   * Every emailed request of one pub that asks for one of `dates`, and, with `openFrom`, every unanswered one that
   * asks for that date or a later one. For a count: THROWS when it cannot be read, or holds more than DAY_REQUESTS_MAX rows.
   */
  listEmailedForDay(venueId: string, dates: readonly string[], openFrom: string | null): Promise<TableRequest[]>;
  /** Every delivered request for this guest and pub in the booking window. */
  listForGuest(requesterUserId: string, venueId: string, since: string): Promise<TableRequest[]>;
  /** The requester's own stored requests, newest first (the account export). Fail-soft (degraded, []). */
  listForRequester(requesterUserId: string, limit?: number): Promise<TableRequestsRead>;
};

function byNewest(left: TableRequest, right: TableRequest): number {
  return right.createdAt.localeCompare(left.createdAt);
}

// ── Memory ───────────────────────────────────────────────────────────────────
const byId = new Map<string, TableRequest>();
export const tableFloor = floorFor(byId);

function currentArea(request: TableRequest): string | null {
  return request.areaId && memoryAreaVenue(request.areaId) ? request.areaId : null;
}

function canReply(held: TableRequest, to: TableRequestOutcome, now: number) {
  if (!canAnswerTableRequest(held.outcome, to, held.date, londonDayKey(now))) return false;
  if (to !== "came" && to !== "missed") return true;
  const start = londonClockInstant(held.date, held.time);
  return start !== null && start <= now;
}

export const memoryTableRequestsStore: TableRequestsStore = {
  async findForRequester(id, requesterUserId) {
    const request = byId.get(id);
    return request?.requesterUserId === requesterUserId ? { ...request, areaId: currentArea(request) } : null;
  },

  async create(fields, now = Date.now(), id = randomUUID(), initial = "pending") {
    const held = byId.get(id);
    if (held) return { ...held };
    const request: TableRequest = {
      ...fields,
      id,
      outcome: null,
      areaId: null,
      delivery: initial,
      revision: 0,
      createdAt: new Date(now).toISOString(),
      deliveredAt: null,
    };
    byId.set(request.id, request);
    return { ...request };
  },

  async transition(request, event, now = Date.now()) {
    const held = byId.get(request.id);
    if (!held || held.requesterUserId !== request.requesterUserId || held.delivery !== request.delivery) return null;
    const next = transitionTableRequestDelivery(held, event, request.revision, now);
    if (next === held) return null;
    const updated = { ...held, ...next };
    byId.set(request.id, updated);
    return { ...updated };
  },

  async markEmailed(id, now = Date.now(), revision = 0) {
    const held = byId.get(id);
    return held ? (await memoryTableRequestsStore.transition({ ...held, revision }, "confirm_sent", now)) !== null : false;
  },

  async discard(id) {
    return byId.delete(id);
  },

  async answer(id, venueId, operator, from, to, revision = 0, now = Date.now()) {
    const held = byId.get(id);
    if (!held || held.delivery !== "emailed" || held.outcome !== from) return null;
    if (!(await storedVenueIds(venueId)).includes(held.venueId)) return null;
    if (!canReply(held, to, now)) return null;
    if ((await memoryVenueOperatorStore.getForAccountVenue(operator, venueId))?.verificationState !== "verified") return null;
    if (byId.get(id) !== held || (held.reservationRevision ?? 0) !== revision) return null;
    const updated = {
      ...held, areaId: keepsArea(to) ? currentArea(held) : null, outcome: to, reservationRevision: revision + Number(to !== from),
      reservationUntil: keepsArea(to) ? held.reservationUntil : undefined,
      confirmed: to === "accepted" && held.confirmed === true && Boolean(currentArea(held)),
    };
    byId.set(id, updated);
    return { ...updated };
  },

  async hold(id, venueId, operator, from, areaId, revision = 0) {
    const stayFor = await memoryTableStays(venueId);
    const venues = await storedVenueIds(venueId);
    if ((await memoryVenueOperatorStore.getForAccountVenue(operator, venueId))?.verificationState !== "verified") return null;
    const held = byId.get(id);
    if (!held || held.delivery !== "emailed" || !keepsArea(held.outcome) || areaId === from) return null;
    if (!venues.includes(held.venueId) || currentArea(held) !== from || (held.reservationRevision ?? 0) !== revision) return null;
    if (areaId !== null && !venues.includes(memoryAreaVenue(areaId) ?? "")) return null;
    if (areaId && (held.confirmed || held.reservationUntil !== undefined || memoryAreaSeats(areaId) !== null)) {
      const stay = stayFor(held);
      if (!stay || !fitsArea(byId, stayFor, areaId, held.partySize, stay.from, stay.until, id)) return null;
    }
    const updated = { ...held, areaId, reservationRevision: revision + 1, confirmed: Boolean(areaId && currentArea(held) && held.confirmed) };
    byId.set(id, updated);
    return { ...updated };
  },

  async listEmailedForVenue(venueId) {
    const venueIds = await storedVenueIds(venueId);
    const since = earliestHoldDay(Date.now());
    const requests = [...byId.values()]
      .filter((request) => venueIds.includes(request.venueId) && request.delivery === "emailed")
      .sort(byNewest)
      .filter((row, index) => index < MAX_TABLE_REQUEST_ROWS
        || (row.date >= since && (row.outcome === null || row.outcome === "waitlisted" || keepsArea(row.outcome))))
      .map((request) => ({ ...request, areaId: currentArea(request) }));
    return { status: "ready", requests };
  },

  async listEmailedForDay(venueId, dates, openFrom) {
    const venueIds = await storedVenueIds(venueId);
    const found = [...byId.values()].filter((request) => venueIds.includes(request.venueId) && request.delivery === "emailed"
      && (dates.includes(request.date) || (openFrom !== null && request.outcome === null && request.date >= openFrom)));
    if (found.length > DAY_REQUESTS_MAX) throw new Error(`More than ${DAY_REQUESTS_MAX} rows`);
    return found.map((request) => ({ ...request, areaId: currentArea(request) }));
  },

  async listForGuest(requesterUserId, venueId, since) {
    const ids = await storedVenueIds(venueId);
    return [...byId.values()]
      .filter(row => row.requesterUserId === requesterUserId && ids.includes(row.venueId) && row.delivery === "emailed" && row.date >= since)
      .sort(byNewest)
      .map(row => ({ ...row, areaId: currentArea(row) }));
  },

  async listForRequester(requesterUserId, limit = MAX_OWNER_ROWS) {
    const requests = [...byId.values()]
      .filter((request) => request.requesterUserId === requesterUserId)
      .sort(byNewest)
      .slice(0, Math.max(1, Math.floor(limit)))
      .map((request) => ({ ...request, areaId: currentArea(request) }));
    return { status: "ready", requests };
  },
};

// ── Supabase ─────────────────────────────────────────────────────────────────
const { guard } = createFailSoftGuard({ tag: STORE_TAG });

function readText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function readContactKind(value: unknown): TableRequestContactKind | null {
  return typeof value === "string" && (TABLE_REQUEST_CONTACT_KINDS as readonly string[]).includes(value)
    ? (value as TableRequestContactKind)
    : null;
}

function readDelivery(value: unknown): TableRequestDelivery | null {
  return typeof value === "string" && (TABLE_REQUEST_DELIVERIES as readonly string[]).includes(value)
    ? (value as TableRequestDelivery)
    : null;
}

function readOutcome(value: unknown): TableRequestOutcome | null {
  return TABLE_REQUEST_OUTCOMES.find((outcome) => outcome === value) ?? null;
}

function fromRow(row: Record<string, unknown>): TableRequest | null {
  const id = readText(row.id);
  const venueId = readText(row.venue_id);
  const requesterUserId = readText(row.requester_user_id);
  const name = readText(row.requester_name);
  const date = readText(row.requested_date);
  const time = readText(row.requested_time);
  const contactKind = readContactKind(row.contact_kind);
  const contactValue = readText(row.contact_value);
  const delivery = readDelivery(row.delivery);
  const createdAt = readText(row.created_at);
  const revision = row.revision ?? 0;
  const deliveredAt = readText(row.delivered_at);
  const partySize = typeof row.party_size === "number" ? row.party_size : Number(row.party_size);
  if (
    !id || !venueId || !requesterUserId || !name || !date || !time ||
    !contactKind || !contactValue || !delivery || !createdAt || !Number.isInteger(partySize) ||
    !Number.isSafeInteger(revision) || (revision as number) < 0 ||
    ((delivery === "emailed") !== (deliveredAt !== null))
  ) {
    return null;
  }
  return {
    id,
    venueId,
    requesterUserId,
    name,
    partySize,
    // PostgREST answers a date column as YYYY-MM-DD and a time as HH:MM:SS.
    date: date.slice(0, 10),
    time: time.slice(0, 5),
    note: readText(row.note),
    contactKind,
    contactValue,
    outcome: readOutcome(row.outcome),
    ...(typeof row.reservation_until === "string" ? { reservationUntil: Date.parse(row.reservation_until) } : {}),
    ...("reservation_confirmed" in row ? { confirmed: row.reservation_confirmed === true } : {}),
    ...(typeof row.reservation_revision === "number" ? { reservationRevision: row.reservation_revision } : {}),
    // The column arrives with 0339. A row read before then has none.
    ...("area_id" in row ? { areaId: readText(row.area_id) } : {}),
    createdAt,
    revision: revision as number,
    ...(delivery === "emailed" ? { delivery, deliveredAt: deliveredAt! } : { delivery, deliveredAt: null }),
  };
}

function toRow(request: TableRequest) {
  return {
    id: request.id,
    venue_id: request.venueId,
    requester_user_id: request.requesterUserId,
    requester_name: request.name,
    party_size: request.partySize,
    requested_date: request.date,
    requested_time: request.time,
    note: request.note,
    contact_kind: request.contactKind,
    contact_value: request.contactValue,
    delivery: request.delivery,
    revision: request.revision,
    created_at: request.createdAt,
    delivered_at: request.deliveredAt,
  };
}

// A missing RPC alone can mean a stale schema cache. Use 0326/0339 only
// when the actual request predates the reservation columns too.
async function privateNote(id: string, venueId: string, operator: string, revision: number) {
  if (revision !== 0) return null;
  const ids = await storedVenueIds(venueId);
  const { data, error } = await admin().from(TABLE).select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || "reservation_revision" in data) return null;
  const row = fromRow(data);
  if (!row || row.delivery !== "emailed" || !ids.includes(row.venueId)) return null;
  return await venueOperatorsStore().isVerifiedOperator(operator, venueId) ? row : null;
}

export const supabaseTableRequestsStore: TableRequestsStore = {
  async findForRequester(id, requesterUserId) {
    return guard({
      context: "find-requester",
      run: async () => {
        const { data, error } = await admin().from(TABLE).select("*")
          .eq("id", id).eq("requester_user_id", requesterUserId).maybeSingle();
        if (error) throw new Error(error.message);
        if (!data) return null;
        const request = fromRow(data as Record<string, unknown>);
        if (!request) throw new Error("table request could not be read");
        return request;
      },
    });
  },

  async create(fields, now = Date.now(), id = randomUUID(), initial = "pending") {
    return guard({
      context: "create",
      // No onError: a hard write failure THROWS.
      run: async () => {
        const request: TableRequest = {
          ...fields,
          id,
          outcome: null,
          delivery: initial,
          revision: 0,
          createdAt: new Date(now).toISOString(),
          deliveredAt: null,
        };
        const { error } = await admin().from(TABLE).insert(toRow(request));
        if (!error) return request;
        // The primary key is the table's only unique key: a retry of a stored request.
        if (error.code !== "23505") throw new Error(error.message);
        const stored = await supabaseTableRequestsStore.findForRequester(id, fields.requesterUserId);
        if (!stored) throw new Error("table request vanished during a retry");
        return stored;
      },
    });
  },

  async transition(request, event, now = Date.now()) {
    const next = transitionTableRequestDelivery(request, event, request.revision, now);
    if (next === request) return null;
    return guard({
      context: "transition",
      run: async () => {
        const { data, error } = await admin().rpc("transition_table_request", {
          p_id: request.id,
          p_requester: request.requesterUserId,
          p_from: request.delivery,
          p_revision: request.revision,
          p_to: next.delivery,
          p_delivered_at: next.deliveredAt,
        });
        if (error) throw new Error(error.message);
        if (!data?.length) return null;
        const updated = fromRow(data[0] as Record<string, unknown>);
        if (!updated) throw new Error("table request transition could not be read");
        return updated;
      },
    });
  },

  async markEmailed(id, now = Date.now(), revision = 0) {
    const { data, error } = await admin().from(TABLE).select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    const request = data ? fromRow(data as Record<string, unknown>) : null;
    return request ? (await supabaseTableRequestsStore.transition({ ...request, revision }, "confirm_sent", now)) !== null : false;
  },

  async discard(id) {
    return guard({
      context: "discard",
      run: async () => {
        const { data, error } = await admin().from(TABLE).delete().eq("id", id).select("id");
        if (error) throw new Error(error.message);
        return (Array.isArray(data) ? data : []).length > 0;
      },
    });
  },

  async answer(id, venueId, operator, from, to, revision = 0) {
    return guard({
      context: "answer",
      run: async () => {
        const args = { p_id: id, p_venue_ids: await storedVenueIds(venueId), p_from: from, p_to: to };
        const current = { ...args, p_operator: operator, p_revision: revision };
        let result = await admin().rpc("answer_table_request", current);
        if (result.error?.code === "PGRST202") {
          const row = await privateNote(id, venueId, operator, revision);
          if (!row || to === "waitlisted" || to === "cancelled" || !canReply(row, to, Date.now())) return null;
          // Generated types describe only the installed six-argument overload.
          result = await admin().rpc("answer_table_request", args as typeof current);
        }
        const { data, error } = result;
        if (error) throw new Error(error.message);
        return data?.length ? fromRow(data[0] as Record<string, unknown>) : null;
      },
    });
  },

  async hold(id, venueId, operator, from, areaId, revision = 0) {
    return guard({
      context: "hold",
      run: async () => {
        const args = { p_id: id, p_venue_ids: await storedVenueIds(venueId), p_from: from, p_area_id: areaId };
        const current = { ...args, p_operator: operator, p_revision: revision };
        let result = await admin().rpc("hold_table_request", current);
        if (result.error?.code === "PGRST202") {
          const row = await privateNote(id, venueId, operator, revision);
          if (!row || row.areaId === undefined) return null;
          // Generated types describe only the installed six-argument overload.
          result = await admin().rpc("hold_table_request", args as typeof current);
        }
        const { data, error } = result;
        if (error) throw new Error(error.message);
        return data?.length ? fromRow(data[0] as Record<string, unknown>) : null;
      },
    });
  },

  async listEmailedForVenue(venueId) {
    return guard<TableRequestsRead>({
      context: "list-venue",
      onError: async () => ({ status: "degraded" as const, requests: [] }),
      message: "venue read failed",
      run: async () => {
        const ids = await storedVenueIds(venueId);
        const emailed = () => whereVenueIdIn(admin().from(TABLE).select("*"), ids).eq("delivery", "emailed");
        const { data, error } = await emailed().order("created_at", { ascending: false }).limit(MAX_TABLE_REQUEST_ROWS);
        if (error) throw new Error(error.message);
        const rows = data ?? [];
        if (rows.length === MAX_TABLE_REQUEST_ROWS) {
          const since = earliestHoldDay(Date.now());
          // Releasing an area must not hide a group that still needs a reply.
          // Include the same active outcomes whether or not they have seats.
          const active = await everyRow((from, to) => emailed()
            .or("outcome.is.null,outcome.in.(waitlisted,accepted,came)").gte("requested_date", since)
            .order("id").range(from, to));
          const seen = new Set(rows.map(row => row.id));
          for (const row of active) {
            if (!seen.has(row.id)) rows.push(row);
            seen.add(row.id);
          }
        }
        const requests = rows.map(row => fromRow(row as Record<string, unknown>))
          .filter((request): request is TableRequest => request !== null && request.delivery === "emailed")
          .sort(byNewest);
        if (rows.some(row => row.area_id && !requests.some(request => request.id === row.id))) throw new Error("Incomplete area holds");
        return { status: "ready" as const, requests };
      },
    });
  },

  // One bounded query. Not fail-soft: a day's count over rows that were not read would be a wrong count.
  async listEmailedForDay(venueId, dates, openFrom) {
    const asked = `requested_date.in.(${dates.join(",")})`;
    const { data, error } = await whereVenueIdIn(admin().from(TABLE).select("*"), await storedVenueIds(venueId)).eq("delivery", "emailed")
      .or(openFrom ? `${asked},and(outcome.is.null,requested_date.gte.${openFrom})` : asked).limit(DAY_REQUESTS_MAX + 1);
    if (error) throw new Error(error.message);
    if (data.length > DAY_REQUESTS_MAX) throw new Error(`More than ${DAY_REQUESTS_MAX} rows`);
    return data.map(row => fromRow(row as Record<string, unknown>)).filter((request): request is TableRequest => request?.delivery === "emailed");
  },

  async listForGuest(requesterUserId, venueId, since) {
    const ids = await storedVenueIds(venueId);
    const rows = await everyRow((from, to) => whereVenueIdIn(admin().from(TABLE).select("*"), ids)
      .eq("requester_user_id", requesterUserId).eq("delivery", "emailed").gte("requested_date", since)
      .order("id").range(from, to));
    return rows.map(row => fromRow(row as Record<string, unknown>))
      .filter((row): row is TableRequest => row?.requesterUserId === requesterUserId && ids.includes(row.venueId)
        && row.delivery === "emailed" && row.date >= since)
      .sort(byNewest);
  },

  async listForRequester(requesterUserId, limit = MAX_OWNER_ROWS) {
    return guard<TableRequestsRead>({
      context: "list-requester",
      onError: async () => ({ status: "degraded" as const, requests: [] }),
      message: "requester read failed",
      run: async () => {
        const { data, error } = await admin()
          .from(TABLE)
          .select("*")
          .eq("requester_user_id", requesterUserId)
          .order("created_at", { ascending: false })
          .limit(Math.max(1, Math.floor(limit)));
        if (error) throw new Error(error.message);
        const requests = (Array.isArray(data) ? data : [])
          .map((row) => fromRow(row as Record<string, unknown>))
          .filter((request): request is TableRequest => request !== null && request.requesterUserId === requesterUserId)
          .sort(byNewest)
          .slice(0, Math.max(1, Math.floor(limit)));
        return { status: "ready" as const, requests };
      },
    });
  },
};

export const tableRequestsStore = createDualBackendStore(
  memoryTableRequestsStore,
  supabaseTableRequestsStore,
);

/** Test-only: clear the in-memory requests and the deduped warnings between cases. */
export function __resetTableRequests(): void {
  byId.clear();
  resetFloors();
}
