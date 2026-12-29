// "Ask the pub for a table" (launch plan 1 Nov 2026, section 7 item 3).
//
//   POST delivery and retry contract:
//   docs/rules/lib-shared-seams-stores-http-freshness-brand.md
//   #a-table-request-is-a-message-to-a-pub-and-only-a-send-counts-as-sent
//   GET ?venueId=<id>&guest=1 -> opening status and the caller’s own replies
//   GET  ?venueId=<id>
//        -> 200 { status, requests, brief }      the pub's verified operator alone
//   PATCH { venueId, id, from, to }
//        -> 200 { request }                      the pub's verified operator alone
//   The area a pub keeps for a request is app/api/business/holds/route.ts.
//
// WHO MAY ASK: a signed-in account with a claimed handle, through the shared
// contribution gate (resolveContributionIdentity), exactly as every other social write asks. The
// requester comes from the SESSION, never the body. A request is a message to
// a real inbox, so every write is durably rate limited per account and address,
// the account's hourly budget fails CLOSED, and one pub has a budget of its
// own.
//
// Sending a request takes no money and reserves no seats. It never echoes a contact: the answer names an
// outcome and nothing else, so neither the operator's address nor the
// person's own contact comes back. And it changes no rank, pin colour, price
// band or order.

import { publicApiError, publicApiErrorFromStatus } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { callerAuthIdentity } from "@/lib/authServer";
import { boundedJson } from "@/lib/boundedRequest.server";
import {
  resolveContributionIdentity,
  type ContributionIdentityResolution,
} from "@/lib/contributionIdentity.server";
import { londonDayKey } from "@/lib/londonHour";
import { operatorBrief } from "@/lib/operatorBrief";
import { operatorProposalsStore } from "@/lib/operatorProposalsStore";
import { earliestHoldDay, matchAtTable, matchesShown, tableHold } from "@/lib/tableHolds";
import { visitReportsStore } from "@/lib/visitReportsStore";
import { log } from "@/lib/log";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";
import { deliverTableRequest } from "@/lib/tableRequestDelivery.server";
import { TABLE_REQUEST_OUTCOMES, TABLE_REQUESTS_LIVE, tableRequestKey, toOperatorTableRequest, validateTableRequest } from "@/lib/tableRequests";
import { guestCancellationClosed, readFloorChange, tableRevision, type GuestTable } from "@/lib/tableService";
import { storedVenueIds } from "@/lib/venueAliases";
import { tableFloor, tableRequestsStore } from "@/lib/tableRequestsStore";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { comparisonPubs, isBusinessVenue } from "@/lib/comparisonPubs.server";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import { isBusinessVenueKind } from "@/lib/venueKindFilters";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";

assertServerEnv();

export const runtime = "nodejs";

/** A crew asks a pub or two for one night. More than this in an hour is a script. */
const ACTOR_HOURLY_LIMIT = 4;
const ACTOR_DAILY_LIMIT = 10;
/** One pub's inbox, whoever is asking. */
const VENUE_HOURLY_LIMIT = 20;
const READ_LIMIT = 30;
const ANSWER_LIMIT = 30;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const READ_WINDOW_MS = 60_000;
const JSON_BODY_MAX_BYTES = 2048;
const VENUE_ID_MAX = 120;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function rateLimited(): Response {
  return publicApiError("Too many table requests. Try again later.", "RATE_LIMITED", 429, {
    retryable: true,
  });
}

type Refusal = Extract<ContributionIdentityResolution, { ok: false }>;

/** The shared gate's refusal, in the house envelope, with its `status` for the gate dialog. */
function gateRefusal(refusal: Refusal): Response {
  const { body, httpStatus } = refusal;
  const code =
    body.code ??
    (body.status === "sign_in_required"
      ? "UNAUTHENTICATED"
      : body.status === "onboarding_required"
        ? "HANDLE_REQUIRED"
        : undefined);
  const options = {
    retryable: httpStatus >= 500,
    ...(body.status ? { compatibilityFields: { status: body.status } } : {}),
  };
  return code
    ? publicApiError(body.error, code, httpStatus, options)
    : publicApiErrorFromStatus(body.error, httpStatus, options);
}

/** Keep the same pub identity for the request, the verified operator and the reply. */
async function requestedPub(
  venueId: string,
): Promise<{ ok: true; venueId: string; name: string } | { ok: false; response: Response }> {
  const national = isNationalBaseVenueId(venueId);
  const lookup = national ? (await comparisonPubs([venueId]))[0] : await lookupCanonicalVenue(venueId);
  if (!lookup || lookup.status === "unavailable") {
    return {
      ok: false,
      response: publicApiError("The pub list is unavailable right now. Try again shortly.", "STORE_UNAVAILABLE", 503, {
        retryable: true,
      }),
    };
  }
  if (lookup.status !== "found" || lookup.venue.retired || !isBusinessVenueKind(lookup.venue.kind)
    || (national && !isBusinessVenue(lookup))) {
    return {
      ok: false,
      response: publicApiError("Pick a pub from the map.", "INVALID_TABLE_REQUEST", 400, {
        details: { field: "venueId" },
      }),
    };
  }
  return { ok: true, venueId: lookup.canonicalId, name: lookup.venue.name };
}

export async function POST(request: Request): Promise<Response> {
  const requester = await resolveContributionIdentity(request);
  if (!requester.ok) return gateRefusal(requester);

  // Burst first, keyed on the account AND the address, like every contribution door.
  const ipHash = hashIp(clientIp(request));
  const burstKey = `table-request:${requester.actor}:${ipHash}`;
  if (await isLimited(burstKey, burstKey)) return rateLimited();

  let body: Record<string, unknown>;
  try {
    const parsed = await boundedJson(request, JSON_BODY_MAX_BYTES);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const validation = validateTableRequest(body, requester.accountId);
  if (!validation.ok) {
    return publicApiError(validation.error, "INVALID_TABLE_REQUEST", 400, {
      details: { field: validation.field },
    });
  }

  // A message to a real inbox: the account's budgets fail CLOSED, so a limiter
  // we cannot reach refuses rather than letting a script mail a pub.
  const hourKey = `table-request-actor-hour:${requester.actor}`;
  const dayKey = `table-request-actor-day:${requester.actor}`;
  if (
    (await isLimited(hourKey, hourKey, ACTOR_HOURLY_LIMIT, HOUR_MS, { failClosed: true })) ||
    (await isLimited(dayKey, dayKey, ACTOR_DAILY_LIMIT, DAY_MS, { failClosed: true }))
  ) {
    return rateLimited();
  }

  const pub = await requestedPub(validation.fields.venueId);
  if (!pub.ok) return pub.response;

  const venueKey = `table-request-venue:${pub.venueId}`;
  if (await isLimited(venueKey, venueKey, VENUE_HOURLY_LIMIT, HOUR_MS)) return rateLimited();

  const delivery = await deliverTableRequest(
    { ...validation.fields, venueId: pub.venueId },
    pub.name,
    tableRequestKey(body.requestKey),
  );
  log("info", "table_request.answered", {
    route: "POST /api/table-requests",
    outcome: delivery.outcome,
    ...(delivery.outcome === "not_sent" ? { reason: delivery.reason } : {}),
  });
  if (delivery.outcome === "uncertain") {
    return publicApiError("Check with the pub before asking again.", "TABLE_DELIVERY_UNCERTAIN", 409, { retryable: false });
  }
  if (delivery.outcome === "changed") {
    return publicApiError("This request has changed. Start a new request.", "TABLE_REQUEST_CHANGED", 409);
  }
  if (delivery.outcome === "retryable") {
    return publicApiError("We could not confirm delivery. Try again.", "DELIVERY_UNAVAILABLE", 503, {
      retryable: true,
    });
  }
  return delivery.outcome === "sent"
    ? jsonNoStore({ outcome: "sent" }, { status: 201 })
    : jsonNoStore({ outcome: "not_sent" }, { status: 200 });
}

/** Only a VERIFIED operator of THIS pub reads or answers its requests. A storage wobble answers
 *  false, so it refuses rather than listing to anybody. */
async function operatedPub(accountId: string, rawVenue: string): ReturnType<typeof requestedPub> {
  const pub = await requestedPub(rawVenue);
  if (!pub.ok || await venueOperatorsStore().isVerifiedOperator(accountId, pub.venueId)) return pub;
  return { ok: false, response: notOperator() };
}

function notOperator() {
  return publicApiError("Only an approved operator of this pub can see its table requests.", "NOT_VERIFIED_OPERATOR", 403);
}

// Revocation can race a queue read or a saved reply. Both contain guest details.
async function operatorReply(accountId: string, venueId: string, response: Response) {
  return await venueOperatorsStore().isVerifiedOperator(accountId, venueId) ? response : notOperator();
}

function tableUnavailable() {
  return publicApiError("We could not check the tables. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
}

async function forGuest(request: Request, rawVenue: string, mineOnly: boolean) {
  const key = `table-guest:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key, READ_LIMIT, READ_WINDOW_MS, { read: true })) return rateLimited();
  if (!rawVenue || rawVenue.length > VENUE_ID_MAX) return publicApiError("Ask for a pub.", "INVALID_REQUEST", 400);
  const pub = await requestedPub(rawVenue);
  if (!pub.ok) return pub.response;
  try {
    const identity = await callerAuthIdentity(request);
    if (mineOnly && !identity) return publicApiError("Sign in to check your tables.", "UNAUTHENTICATED", 401);
    const [floor, ids, mine] = await Promise.all([
      tableFloor.read(pub.venueId).catch(() => null),
      storedVenueIds(pub.venueId),
      identity ? tableRequestsStore().listForRequester(identity.id) : null,
    ]);
    if (floor === undefined && !mine?.requests.some(row => row.reservationRevision !== undefined)) return jsonNoStore({ open: false, requests: [] });
    if (mine?.status === "degraded") return tableUnavailable();
    const open = Boolean(TABLE_REQUESTS_LIVE && floor?.open);
    const now = Date.now();
    const today = earliestHoldDay(now);
    const visible = (mine?.requests ?? []).filter(row => row.delivery === "emailed" && ids.includes(row.venueId) && row.date >= today);
    // Only the extra hour of a screening can outlast guest cancellation.
    const screeningHour = visible.some(({ date, time, reservationUntil }) => !reservationUntil && guestCancellationClosed(date, time, now)
      && (tableHold(date, time, true)?.until ?? 0) > now);
    const matches = screeningHour
      ? await operatorProposalsStore().listAcceptedForVenue(pub.venueId, londonDayKey(now - 86_400_000)).then(matchesShown).catch(() => null)
      : [];
    const requests = visible.map((row): GuestTable => {
      const { id, date, time, partySize, outcome } = row;
      const confirmed = outcome === "accepted" && row.confirmed === true && Boolean(row.areaId);
      const closed = guestCancellationClosed(date, time, now);
      const screening = matches === null || matchAtTable(date, time, matches) !== null;
      const ended = closed && (tableHold(date, time, screening, row.reservationUntil)?.until ?? 0) <= now;
      return { id, date, time, partySize, ...(ended ? { ended: true } : closed ? { cancellationClosed: true } : {}),
        outcome: outcome === "accepted" && !confirmed ? null : outcome, confirmed };
    });
    return jsonNoStore({ open, requests });
  } catch {
    return tableUnavailable();
  }
}

export async function GET(request: Request): Promise<Response> {
  const query = new URL(request.url).searchParams;
  if (query.get("guest") === "1") return forGuest(request, query.get("venueId")?.trim() ?? "", query.get("mine") === "1");
  const identity = await callerAuthIdentity(request);
  if (!identity) {
    return publicApiError("Sign in to see your pub's table requests.", "UNAUTHENTICATED", 401);
  }
  const readKey = `table-request-read:${identity.id}`;
  if (await isLimited(readKey, readKey, READ_LIMIT, READ_WINDOW_MS, { read: true })) return rateLimited();

  const rawVenue = new URL(request.url).searchParams.get("venueId")?.trim() ?? "";
  if (!rawVenue || rawVenue.length > VENUE_ID_MAX) {
    return publicApiError("Ask for a pub.", "INVALID_REQUEST", 400);
  }
  const pub = await operatedPub(identity.id, rawVenue);
  if (!pub.ok) return pub.response;

  const [read, visits, published, floor] = await Promise.all([
    tableRequestsStore().listEmailedForVenue(pub.venueId),
    visitReportsStore().readForVenue(pub.venueId).catch(() => null),
    operatorProposalsStore().listAcceptedForVenue(pub.venueId, londonDayKey(Date.now() - 86_400_000)).catch(() => null),
    tableFloor.read(pub.venueId).catch(() => null),
  ]);
  if (floor === null || (floor === undefined && read.requests.some(row => row.reservationRevision !== undefined)) || (!published && read.requests.some(row => row.areaId !== undefined))) {
    return jsonNoStore({ status: "degraded", requests: [], brief: null });
  }
  const matches = matchesShown(published ?? []);
  const requests = read.status === "ready"
    ? read.requests.map((request) => {
      const shown = toOperatorTableRequest(request, matchAtTable(request.date, request.time, matches));
      return floor === undefined ? { ...shown, privateOnly: true } : shown;
    }) : [];
  const brief = operatorBrief(
    read.status === "ready" ? requests : null,
    visits?.status === "ready" ? visits.reports : null,
    Date.now(),
  );
  return operatorReply(identity.id, pub.venueId, jsonNoStore({ status: read.status, requests, brief, floor }));
}

export async function PATCH(request: Request): Promise<Response> {
  const identity = await callerAuthIdentity(request);
  if (!identity) return publicApiError("Sign in to answer a table request.", "UNAUTHENTICATED", 401);
  const key = `table-request-answer:${identity.id}`;
  if (await isLimited(key, key, ANSWER_LIMIT, READ_WINDOW_MS)) return rateLimited();

  let body: Record<string, unknown>;
  try {
    const parsed = await boundedJson(request, JSON_BODY_MAX_BYTES);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const { venueId, id } = body;
  if ("withdraw" in body || "floor" in body) {
    if (typeof venueId !== "string" || !venueId || venueId.length > VENUE_ID_MAX) return publicApiError("Ask for a pub.", "INVALID_REQUEST", 400);
    const withdrawing = "withdraw" in body;
    const action = withdrawing
      ? typeof body.withdraw === "string" && REQUEST_ID.test(body.withdraw)
        ? { type: "withdraw" as const, id: body.withdraw, requester: identity.id } : null
      : readFloorChange(body.floor);
    if (!action) return publicApiError("Check the table details.", "INVALID_REQUEST", 400);
    const pub = withdrawing ? await requestedPub(venueId) : await operatedPub(identity.id, venueId);
    if (!pub.ok) return pub.response;
    try {
      const command = action.type === "withdraw" ? action : { ...action, operator: identity.id };
      return await tableFloor.change(pub.venueId, command) ? jsonNoStore({ saved: true })
        : publicApiError("Check the latest request and the seats available.", "TABLE_REQUEST_CHANGED", 409);
    } catch {
      return tableUnavailable();
    }
  }
  const revision = tableRevision(body.revision);
  const to = TABLE_REQUEST_OUTCOMES.find((outcome) => outcome === body.to);
  const from = body.from === null ? null : TABLE_REQUEST_OUTCOMES.find((outcome) => outcome === body.from);
  if (typeof venueId !== "string" || !venueId || venueId.length > VENUE_ID_MAX || typeof id !== "string" || !REQUEST_ID.test(id) || !to || from === undefined || revision === null) {
    return publicApiError("Choose a table request.", "INVALID_REQUEST", 400);
  }
  const pub = await operatedPub(identity.id, venueId);
  if (!pub.ok) return pub.response;
  try {
    const answered = await tableRequestsStore().answer(id, pub.venueId, identity.id, from, to, revision);
    return answered
      ? await operatorReply(identity.id, pub.venueId, jsonNoStore({ request: toOperatorTableRequest(answered) }))
      : publicApiError("This request has changed. Look again.", "TABLE_REQUEST_CHANGED", 409);
  } catch (error) {
    log("error", "table_request.answer_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("That did not save. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
