// Operator facts (launch plan 1 Nov 2026, section 7 item 1; launch review G1).
//
// Moderation and publication follow the operator proposal contract:
// docs/WRITE_SURFACE_CERTIFICATION.md#appapioperator-proposals--reviewed-operator-proposals-route-69.
// This module owns the shape, public projection, display words and reading
// rules. No IO.
//
// Operator-fact separation follows
// docs/rules/lib-venues-areas-listings-and-nights.md.
//
// WHAT SHOWS. Only a published fact: a proposal that is pending or declined has
// none, and a decline after an accept withdraws it. A dated event or offer
// leaves the venue sheet once its night is over. Tonight lists an event dated
// for tonight's London service day, and a deal on the day it is dated for.
// `when` stays the operator's own words ("Thursdays, 8pm") and is never parsed
// into a date or a time.

import type { OperatorProposal, OperatorProposalType } from "@/lib/operatorProposals";
import { londonServiceDayBounds } from "@/lib/whatsOn";
import { OPENING_PREFIX, publishedOpening } from "@/lib/pubOpenings";
import { londonDayKey } from "@/lib/londonHour";

export type OperatorFactKind = OperatorProposalType;

/** The stored fact. It carries the operator's account id, which never leaves the server. */
export type OperatorFact = {
  id: string;
  proposalId: string;
  venueId: string;
  accountId: string;
  kind: OperatorFactKind;
  title: string | null;
  body: string | null;
  /** A correction's detail ("Opening hours"). */
  field: string | null;
  /** The operator's own words for when ("Thursdays, 8pm"). */
  when: string | null;
  /** The one London calendar date an event or offer is on, YYYY-MM-DD. */
  onDate: string | null;
  /** When a moderator's acceptance published it. */
  publishedAt: string;
  /** Set when a later decline took it down. A withdrawn fact is never read. */
  withdrawnAt: string | null;
};

/** What a reader receives: no account id and no proposal id. */
export type PublicOperatorFact = {
  id: string;
  venueId: string;
  kind: OperatorFactKind;
  title: string | null;
  body: string | null;
  field: string | null;
  when: string | null;
  onDate: string | null;
  publishedAt: string;
};

/** The block's heading on the venue sheet. */
export const FROM_THE_PUB_LABEL = "From the pub";

export const OPERATOR_FACT_KIND_LABEL: Record<OperatorFactKind, string> = {
  event: "Event",
  offer: "Offer",
  correction: "Correction",
  response: "Response",
};

/**
 * What a drinker plans a visit around: an event, weekly or for one night, and a
 * deal for one day. It shows in the open block, so the pub fold leaves it out.
 */
export function isPubNight(fact: Pick<PublicOperatorFact, "kind" | "onDate">): boolean {
  return fact.kind === "event" || (fact.kind === "offer" && fact.onDate !== null);
}

/** Dated nights in date order, then the weekly ones in the order given. */
export function pubNightsInOrder<T extends Pick<PublicOperatorFact, "onDate">>(facts: readonly T[]): T[] {
  const dated = facts.filter((fact) => fact.onDate !== null).sort((left, right) => left.onDate!.localeCompare(right.onDate!));
  return [...dated, ...facts.filter((fact) => fact.onDate === null)];
}

/**
 * A dated event or deal as a list of many pubs shows it, with the pub's name and place.
 * `detail` is the pub's own words: a deal's terms or an event's time. It is never parsed.
 */
export type PubDayFact = { id: string; venueId: string; name: string; lat: number; lng: number; title: string; detail: string | null };

/** The two kinds a day's list holds. */
export type PubDayKind = "event" | "offer";

/** At most this many facts on one venue sheet, newest first. */
const OPERATOR_FACTS_SHEET_LIMIT = 5;

/** At most this many facts in Tonight's block. */
const OPERATOR_FACTS_TONIGHT_LIMIT = 6;

const NIGHT_KINDS: ReadonlySet<OperatorFactKind> = new Set(["event", "offer"]);

function text(value: string | undefined): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? trimmed : null;
}

/**
 * The fact an accepted proposal publishes. The id is the caller's, so a store
 * that already holds a fact for this proposal keeps its own.
 */
export function operatorFactFromProposal(
  proposal: Pick<OperatorProposal, "id" | "venueId" | "accountId" | "type" | "payload">,
  input: { id: string; publishedAt: string },
): OperatorFact {
  const night = NIGHT_KINDS.has(proposal.type);
  return {
    id: input.id,
    proposalId: proposal.id,
    venueId: proposal.venueId,
    accountId: proposal.accountId,
    kind: proposal.type,
    title: text(proposal.payload.title),
    body: text(proposal.payload.body),
    field: proposal.type === "correction" ? text(proposal.payload.field) : null,
    when: proposal.type === "event" ? text(proposal.payload.startsAt) : null,
    onDate: night ? text(proposal.payload.onDate) : null,
    publishedAt: input.publishedAt,
    withdrawnAt: null,
  };
}

export function isPublishedOperatorFact(fact: Pick<OperatorFact, "withdrawnAt">): boolean {
  return fact.withdrawnAt === null;
}

/** The public projection. The operator's account id stays on the server. */
export function toPublicOperatorFact(fact: OperatorFact): PublicOperatorFact {
  return {
    id: fact.id,
    venueId: fact.venueId,
    kind: fact.kind,
    title: fact.title,
    body: fact.body,
    field: fact.field,
    when: fact.when,
    onDate: fact.onDate,
    publishedAt: fact.publishedAt,
  };
}

/**
 * Tonight's London service day, YYYY-MM-DD: the evening that started at 16:00,
 * which is still yesterday's until 04:00 (lib/nightServiceHours.ts).
 */
export function operatorServiceDay(now: number): string {
  return londonDayKey(Date.parse(londonServiceDayBounds(now).start));
}

function byNewest(left: { publishedAt: string }, right: { publishedAt: string }): number {
  return right.publishedAt.localeCompare(left.publishedAt);
}

/**
 * What the venue sheet shows: published facts, a dated event or offer only
 * until its night is over, newest first. A later correction of the same detail
 * takes the place of the earlier one.
 */
export function venueSheetOperatorFacts<T extends OperatorFact>(
  facts: readonly T[],
  now: number,
): T[] {
  const today = operatorServiceDay(now);
  return facts
    .filter((fact) => isPublishedOperatorFact(fact))
    .filter((fact) => !fact.body?.startsWith(OPENING_PREFIX) || publishedOpening(fact, now))
    .filter((fact) => fact.onDate === null || fact.onDate >= today)
    .sort(byNewest)
    .filter((fact, at, all) => fact.field === null || all.findIndex((other) => other.field === fact.field) === at)
    .slice(0, OPERATOR_FACTS_SHEET_LIMIT);
}

/**
 * What Tonight shows: published events and offers dated for this London
 * service day, newest first. A fact with no date is a standing word, never
 * tonight's.
 */
export function tonightOperatorFacts<T extends Pick<OperatorFact, "kind" | "onDate" | "publishedAt">>(
  facts: readonly T[],
  now: number,
  limit: number = OPERATOR_FACTS_TONIGHT_LIMIT,
): T[] {
  const today = operatorServiceDay(now);
  return facts
    .filter((fact) => NIGHT_KINDS.has(fact.kind) && fact.onDate === today)
    .sort(byNewest)
    .slice(0, Math.max(0, limit));
}

/** "1 Nov 2026": the day the pub's word was published. Null for an unreadable stamp. */
function operatorFactPublishedDay(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(ms));
}

/** "Sat 7 Nov": the night a dated event or offer is on. Null for no date. */
function operatorFactOnDay(onDate: string | null): string | null {
  if (!onDate) return null;
  const [year, month, day] = onDate.split("-").map(Number);
  if (!year || !month || !day) return null;
  // Noon UTC on the stated date is inside that London day at either offset.
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

/** "Today" on the day itself, and "Sat 7 Nov" for any other day. */
export function operatorFactDayLabel(onDate: string, now: number): string {
  return onDate === londonDayKey(now) ? "Today" : operatorFactOnDay(onDate) ?? onDate;
}

/** The line under a fact that says who said it and when. */
export function operatorFactAddedLine(fact: Pick<PublicOperatorFact, "publishedAt">): string {
  const day = operatorFactPublishedDay(fact.publishedAt);
  return day ? `Added by the pub, ${day}` : "Added by the pub";
}

/** The fact's headline: a correction names its detail, the rest their title. */
export function operatorFactHeadline(
  fact: Pick<PublicOperatorFact, "kind" | "title" | "field">,
): string | null {
  if (fact.kind === "correction") return fact.field;
  return fact.title;
}
