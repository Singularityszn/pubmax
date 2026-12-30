// "Ask the pub for a table" (launch plan 1 Nov 2026, section 7 item 3): the
// PURE leaf. Types, the closed vocabularies, the untrusted-input validator and
// every word a request is sent in. No IO: the store is
// lib/tableRequestsStore.ts, the delivery is lib/tableRequestDelivery.server.ts
// and the one route is app/api/table-requests/route.ts.
//
// Sending is a message, never a confirmation. The pub confirms a request
// by assigning seats. The guest can read the reply, never the private floor.
// No fee, deposit or payment is taken.
//
// IT CHANGES NOTHING ELSE. A request is never read by what ranks, colours,
// bands or orders a venue.
//
// Delivery outcomes and retries are documented in
// docs/rules/lib-shared-seams-stores-http-freshness-brand.md
// #a-table-request-is-a-message-to-a-pub-and-only-a-send-counts-as-sent.

import { isValidEmail, normalizeEmail } from "@/lib/emailAddress";
import { londonWallParts } from "@/lib/londonWallTime";
import { londonCalendarDate } from "@/lib/privateIdentity";
import { cleanText } from "@/lib/textClean";
import { escapeHtml } from "@/lib/escapeHtml";
import { parseTableRequestPartySize, TABLE_REQUEST_MIN_PARTY, TABLE_REQUEST_MAX_PARTY } from "@/lib/tableRequestPartySize";
export { parseTableRequestPartySize, TABLE_REQUEST_MIN_PARTY, TABLE_REQUEST_MAX_PARTY } from "@/lib/tableRequestPartySize";

/** How far ahead a request may ask, in days. A pub does not plan a table further out from an app. */
export const TABLE_REQUEST_MAX_DAYS_AHEAD = 120;

const MAX_NAME = 60;
const MAX_NOTE = 300;
const MAX_VENUE_ID = 120;
const DAY_MS = 24 * 60 * 60 * 1000;

export const TABLE_REQUEST_CONTACT_KINDS = ["email", "phone"] as const;
export type TableRequestContactKind = (typeof TABLE_REQUEST_CONTACT_KINDS)[number];

/** Where a stored request got to. Only `emailed` is ever listed to an operator. */
export const TABLE_REQUEST_DELIVERIES = ["resolving", "pending", "emailed", "not_sent"] as const;
export type TableRequestDelivery = (typeof TABLE_REQUEST_DELIVERIES)[number];

/** What the pub did with the request, then whether the group came. Null means no answer yet. */
export const TABLE_REQUEST_OUTCOMES = ["accepted", "declined", "came", "missed", "waitlisted", "cancelled"] as const;
export type TableRequestOutcome = (typeof TABLE_REQUEST_OUTCOMES)[number];

/** The same rule as `answer_table_request` (0349): nobody has come before the day, or after a no. */
export function canAnswerTableRequest(
  from: TableRequestOutcome | null,
  to: TableRequestOutcome,
  requestedDay: string,
  today: string,
): boolean {
  if (from === "cancelled") return false;
  return to === "accepted" || to === "declined" || to === "waitlisted" || to === "cancelled" || (from !== "declined" && requestedDay <= today);
}

export type TableRequestDeliveryState = { revision: number } & (
  | { delivery: "resolving"; deliveredAt: null }
  | { delivery: "pending"; deliveredAt: null }
  | { delivery: "not_sent"; deliveredAt: null }
  | { delivery: "emailed"; deliveredAt: string }
);
export type TableRequestDeliveryEvent = "begin_send" | "confirm_not_sent" | "confirm_sent";

export function transitionTableRequestDelivery(
  state: TableRequestDeliveryState,
  event: TableRequestDeliveryEvent,
  expectedRevision: number,
  now: number,
): TableRequestDeliveryState {
  if (state.revision !== expectedRevision) return state;
  switch (event) {
    case "begin_send":
      return state.delivery === "resolving"
        ? { delivery: "pending", deliveredAt: null, revision: state.revision + 1 } : state;
    case "confirm_not_sent":
      return state.delivery === "resolving"
        ? { delivery: "not_sent", deliveredAt: null, revision: state.revision + 1 } : state;
    case "confirm_sent":
      return state.delivery === "pending"
        ? { delivery: "emailed", deliveredAt: new Date(now).toISOString(), revision: state.revision + 1 } : state;
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

/** The validated request, with the account bound from the session, never the body. */
export type TableRequestFields = {
  venueId: string;
  requesterUserId: string;
  name: string;
  partySize: number;
  /** London calendar day, YYYY-MM-DD. */
  date: string;
  /** 24-hour clock, HH:MM. */
  time: string;
  note: string | null;
  contactKind: TableRequestContactKind;
  contactValue: string;
};

export type TableRequest = TableRequestFields & {
  id: string;
  /** Independent of email delivery. Every change on the floor invalidates old staff controls. */
  reservationRevision?: number;
  /** Only a capacity-checked confirmation promises a place. Older holds were private notes. */
  confirmed?: boolean;
  reservationUntil?: number;
  outcome: TableRequestOutcome | null;
  /** The area the pub keeps for this group. Absent until the hold column exists (0339). */
  areaId?: string | null;
  createdAt: string;
} & TableRequestDeliveryState;

/**
 * What the operator panel shows for one request. The requester's own name and
 * the contact they chose for the pub to reply to, because replying is the whole
 * point. Never the requester's account id.
 */
export type OperatorTableRequest = {
  privateOnly?: boolean;
  id: string;
  revision?: number;
  name: string;
  partySize: number;
  date: string;
  time: string;
  note: string | null;
  contactKind: TableRequestContactKind;
  contactValue: string;
  /** Only a capacity-checked confirmation promises a place. Older holds were private notes. */
  confirmed?: boolean;
  reservationUntil?: number;
  outcome: TableRequestOutcome | null;
  /** The area the pub keeps for this group. Absent until the pub can keep one. */
  areaId?: string | null;
  /** A match the pub shows while this table is in, in the pub's own published words. */
  fixture: string | null;
  createdAt: string;
};

/**
 * The account export includes stored attempts, even when no email was sent.
 * It contains only the requester's details, never the operator's details.
 * The table request rules linked above own the delivery lifecycle.
 */
export type TableRequestOwnerFields = {
  id: string;
  venueId: string;
  name: string;
  partySize: number;
  date: string;
  time: string;
  note: string | null;
  contactKind: TableRequestContactKind;
  contactValue: string;
  status: TableRequestDelivery;
  outcome: TableRequestOutcome | null;
  createdAt: string;
};

export function tableRequestOwnerFields(request: TableRequest): TableRequestOwnerFields {
  return {
    id: request.id,
    venueId: request.venueId,
    name: request.name,
    partySize: request.partySize,
    date: request.date,
    time: request.time,
    note: request.note,
    contactKind: request.contactKind,
    contactValue: request.contactValue,
    status: request.delivery,
    outcome: request.outcome,
    createdAt: request.createdAt,
  };
}

export function toOperatorTableRequest(request: TableRequest, fixture: string | null = null): OperatorTableRequest {
  return {
    id: request.id,
    name: request.name,
    partySize: request.partySize,
    date: request.date,
    time: request.time,
    note: request.note,
    contactKind: request.contactKind,
    contactValue: request.contactValue,
    outcome: request.outcome,
    revision: request.reservationRevision ?? 0,
    ...(request.reservationUntil === undefined ? {} : { reservationUntil: request.reservationUntil }),
    ...(request.confirmed === undefined ? {} : { confirmed: request.confirmed }),
    ...(request.areaId === undefined ? {} : { areaId: request.areaId }),
    fixture,
    createdAt: request.createdAt,
  };
}

// ── Words ────────────────────────────────────────────────────────────────────

/** A retry key the form mints once per payload. Absent or malformed means none. */
export function tableRequestKey(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9-]{16,128}$/.test(value) ? value : null;
}

/** Every pub starts closed. The server checks the verified operator and opt-in again before delivery. */
export const TABLE_REQUESTS_LIVE: boolean = true;
export const TABLE_REQUEST_ACTION_LABEL = "Tables";
export const TABLE_REQUEST_SEND_LABEL = "Send request";
export const TABLE_REQUEST_FREE_LINE =
  "For 6 to 20 people. Wait for the pub to confirm your table.";
export const TABLE_REQUEST_SENT_LINE =
  "Sent to the pub. Your table is not confirmed yet. Open Tables here to check or cancel.";
export const TABLE_REQUEST_NOT_SENT_LINE = "PUBMAXX did not send this.";
export const TABLE_REQUEST_OPERATOR_HEADING = "Table requests";

// ── Validation ───────────────────────────────────────────────────────────────

export type TableRequestField =
  | "venueId"
  | "name"
  | "partySize"
  | "date"
  | "time"
  | "note"
  | "contact";

export type TableRequestValidation =
  | { ok: true; fields: TableRequestFields }
  | { ok: false; error: string; field: TableRequestField };

function refuse(field: TableRequestField, error: string): TableRequestValidation {
  return { ok: false, error, field };
}

/** A real London calendar day in YYYY-MM-DD, or null. */
function parseRequestDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return raw.trim();
}

/** A 24-hour time in HH:MM, or null. */
function parseRequestTime(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
  return match ? `${match[1]}:${match[2]}` : null;
}

/** E.164 allows 15 digits; a UK local number is 7 at the short end. */
const PHONE_MIN_DIGITS = 7;
const PHONE_MAX_DIGITS = 15;

/**
 * The requester's phone number, or null. A letter, an `@`, a `/` or an emoji
 * refuses the whole value rather than being stripped out of it, because a value
 * we had to edit to make dialable is a value we did not understand.
 */
function parsePhoneNumber(raw: string | null): string | null {
  const value = String(raw ?? "").trim().replace(/^tel:/i, "").trim();
  if (!value) return null;
  if (!/^[+()\-.\s\d]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, "");
  if (digits.length < PHONE_MIN_DIGITS || digits.length > PHONE_MAX_DIGITS) return null;
  const plus = value.startsWith("+") ? "+" : "";
  return `${plus}${digits}`;
}

/** The contact the pub replies to, normalised, or null when it is not one of its kind. */
function parseRequestContact(
  kind: unknown,
  value: unknown,
): { kind: TableRequestContactKind; value: string } | null {
  if (kind === "email") {
    return isValidEmail(value) ? { kind, value: normalizeEmail(value) } : null;
  }
  if (kind === "phone") {
    const phone = parsePhoneNumber(typeof value === "string" ? value : null);
    return phone ? { kind, value: phone } : null;
  }
  return null;
}

/** The London wall clock as HH:MM, which sorts as text against a request's time. */
function londonClock(now: number): string {
  const { hour, minute } = londonWallParts(new Date(now));
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function daysBetween(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(`${toDay}T12:00:00Z`) - Date.parse(`${fromDay}T12:00:00Z`)) / DAY_MS);
}

/**
 * Validate an untrusted request against a server-verified account. Every
 * field is checked here and nowhere else, so the form and the route refuse the
 * same thing in the same words.
 */
export function validateTableRequest(
  raw: Record<string, unknown>,
  requesterUserId: string,
  now: number = Date.now(),
): TableRequestValidation {
  const account = typeof requesterUserId === "string" ? requesterUserId.trim() : "";
  if (!account) return refuse("name", "Sign in to ask for a table.");

  const venueId = typeof raw.venueId === "string" ? raw.venueId.trim() : "";
  if (!venueId || venueId.length > MAX_VENUE_ID) return refuse("venueId", "Pick a pub from the map.");

  const name = cleanText(raw.name, MAX_NAME);
  if (!name) return refuse("name", "Add the name the table is under.");

  const partySize = parseTableRequestPartySize(raw.partySize);
  if (partySize === null) {
    return refuse(
      "partySize",
      `A table request is for ${TABLE_REQUEST_MIN_PARTY} to ${TABLE_REQUEST_MAX_PARTY} people.`,
    );
  }

  const date = parseRequestDate(raw.date);
  if (!date) return refuse("date", "Pick the day you want the table.");
  const ahead = daysBetween(londonCalendarDate(now), date);
  if (ahead < 0) return refuse("date", "That day has gone. Pick today or a later day.");
  if (ahead > TABLE_REQUEST_MAX_DAYS_AHEAD) {
    return refuse("date", `Pick a day in the next ${TABLE_REQUEST_MAX_DAYS_AHEAD} days.`);
  }

  const time = parseRequestTime(raw.time);
  if (!time) return refuse("time", "Pick a time.");
  if (ahead === 0 && time <= londonClock(now)) {
    return refuse("time", "That time has gone. Pick a later time or another day.");
  }

  const note = cleanText(raw.note, MAX_NOTE) || null;

  const contactRaw = raw.contact;
  const contactObject =
    contactRaw && typeof contactRaw === "object" && !Array.isArray(contactRaw)
      ? (contactRaw as Record<string, unknown>)
      : {};
  const contact = parseRequestContact(contactObject.kind, contactObject.value);
  if (!contact) {
    return refuse(
      "contact",
      contactObject.kind === "phone"
        ? "Add a phone number the pub can ring."
        : "Add an email address the pub can reply to.",
    );
  }

  return {
    ok: true,
    fields: {
      venueId,
      requesterUserId: account,
      name,
      partySize,
      date,
      time,
      note,
      contactKind: contact.kind,
      contactValue: contact.value,
    },
  };
}

// ── The message ──────────────────────────────────────────────────────────────

/** "Saturday 14 November", read as a London day. */
export function tableRequestDayLabel(date: string): string {
  const parsed = Date.parse(`${date}T12:00:00Z`);
  if (!Number.isFinite(parsed)) return date;
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Europe/London",
  }).format(new Date(parsed));
}

type MessageInput = Pick<
  TableRequestFields,
  "name" | "partySize" | "date" | "time" | "note" | "contactKind" | "contactValue"
>;

function tableRequestSubject(venueName: string, request: MessageInput): string {
  return `Table for ${request.partySize} at ${venueName}, ${tableRequestDayLabel(request.date)}`;
}

/** The request in plain lines, the same words in the operator email and the person's own email. */
export function tableRequestLines(venueName: string, request: MessageInput): string[] {
  const reply =
    request.contactKind === "email"
      ? `Reply by email to ${request.contactValue}.`
      : `Reply by phone on ${request.contactValue}.`;
  return [
    `Hello ${venueName},`,
    `${request.name} would like a table for ${request.partySize} on ${tableRequestDayLabel(request.date)} at ${request.time}.`,
    ...(request.note ? [`Note: ${request.note}`] : []),
    reply,
  ];
}

/** The footer of the email PUBMAXX sends to a verified operator. */
export const TABLE_REQUEST_OPERATOR_FOOTER =
  "This request came through PUBMAXX. We take no booking and no payment. Reply to the person directly to say yes or no.";

/** The email PUBMAXX sends to a verified operator: plain text and inline-styled HTML. */
export function tableRequestOperatorEmail(
  venueName: string,
  request: MessageInput,
): { subject: string; text: string; html: string } {
  const lines = [...tableRequestLines(venueName, request), TABLE_REQUEST_OPERATOR_FOOTER];
  return {
    subject: tableRequestSubject(venueName, request),
    text: lines.join("\n\n"),
    html: lines
      .map((line) => `<p style="margin:0 0 12px;font-family:Arial,sans-serif;font-size:15px;line-height:1.4">${escapeHtml(line)}</p>`)
      .join(""),
  };
}

/** The pub's own answer, ready to send. The pub sends it. PUBMAXX does not. */
export function tableRequestReply(
  venueName: string,
  request: Pick<TableRequestFields, "name" | "partySize" | "date" | "time">,
  outcome: "accepted" | "declined",
): { subject: string; body: string } {
  const table = `table for ${request.partySize} on ${tableRequestDayLabel(request.date)} at ${request.time}`;
  return {
    subject: `Your table at ${venueName}`,
    body: [
      `Hello ${request.name},`,
      outcome === "accepted" ? `Yes, we have your ${table}.` : `Sorry, we cannot do a ${table}.`,
      venueName,
    ].join("\n\n"),
  };
}

/** The days the date field offers: today through the last day a request may ask for. */
export function tableRequestDateBounds(now: number = Date.now()): { min: string; max: string } {
  const min = londonCalendarDate(now);
  const max = londonCalendarDate(Date.parse(`${min}T12:00:00Z`) + TABLE_REQUEST_MAX_DAYS_AHEAD * DAY_MS);
  return { min, max };
}

const USUAL_TIME = "19:00";

/** What the form starts on: tonight at 19:00, or tomorrow once that has gone. */
export function tableRequestStart(now: number = Date.now()): { date: string; time: string } {
  const today = londonCalendarDate(now);
  const date =
    londonClock(now) < USUAL_TIME ? today : londonCalendarDate(Date.parse(`${today}T12:00:00Z`) + DAY_MS);
  return { date, time: USUAL_TIME };
}
