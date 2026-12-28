import { PUB_PUBLISHED_NOTE, type OperatorProposal } from "@/lib/operatorProposals";
import { OPENING_PREFIX, publishedOpening } from "@/lib/pubOpenings";

/** Why a pub took down its own word. The key is kept with the decision and the words are shown. */
export const PUB_END_REASONS = {
  "run-out": "We’ve run out",
  "wrong-price": "Wrong price",
  off: "It’s off",
  "wrong-details": "Wrong details",
} as const;
export type PubEndReason = keyof typeof PUB_END_REASONS;

/** A decision note that starts with this was the pub's own, and the rest of it is the reason's key. */
const PUB_NOTE = "pub:";

export function isPubEndReason(value: unknown): value is PubEndReason {
  return typeof value === "string" && Object.hasOwn(PUB_END_REASONS, value);
}

export function pubEndReasonsFor(kind: SentNight["kind"]): readonly PubEndReason[] {
  return kind === "deal" ? ["run-out", "wrong-price"] : ["off", "wrong-details"];
}

export function pubEndNote(reason: PubEndReason): string {
  return PUB_NOTE + reason;
}

/**
 * Where one thing the pub sent stands. `missed` is a listing that expired before we checked it.
 * `declined` is our no, and `withdrawn` is the pub's own.
 */
type SentNightState = "waiting" | "live" | "ended" | "missed" | "declined" | "withdrawn";

/** A quiz, a match, an opening or a deal as the pub that sent it reads it. */
export type SentNight = {
  id: string;
  kind: "event" | "deal" | "opening";
  title: string;
  /** The pub's own words for when, or a deal's times and conditions. */
  detail: string | null;
  onDate: string | null;
  state: SentNightState;
  /** Our reason for a no, or the pub's own for ending it. Null when none was given. */
  why: string | null;
};

/** At most this many closed rows stay on the list. Every row the pub can still end stays. */
const CLOSED_ROWS_SHOWN = 3;

export function isOpenSentNight(night: Pick<SentNight, "state">): boolean {
  return night.state === "waiting" || night.state === "live";
}

function sentNight(proposal: OperatorProposal, serviceDay: string, now: number): SentNight | null {
  const { title, body, startsAt, onDate } = proposal.payload;
  if ((proposal.type !== "event" && proposal.type !== "offer") || !title) return null;
  const note = proposal.reviewerNote ?? null;
  const pubReason = note?.startsWith(PUB_NOTE) ? note.slice(PUB_NOTE.length) : null;
  const opening = proposal.type === "offer" && body?.startsWith(OPENING_PREFIX);
  const over = opening
    ? !publishedOpening({ kind: proposal.type, title, body: body ?? null, onDate: onDate ?? null, publishedAt: proposal.reviewedAt ?? proposal.createdAt }, now)
    : onDate !== undefined && onDate < serviceDay;
  const state: SentNightState = proposal.status === "declined" ? (isPubEndReason(pubReason) ? "withdrawn" : "declined")
    : proposal.status === "pending" ? (over ? "missed" : "waiting")
    : over ? "ended" : "live";
  return {
    id: proposal.id,
    kind: opening ? "opening" : proposal.type === "offer" ? "deal" : "event",
    title,
    detail: (proposal.type === "offer" ? body : startsAt) ?? null,
    onDate: onDate ?? null,
    state,
    // A note of the pub's own is a key, never words for a reader.
    why: state === "withdrawn" && isPubEndReason(pubReason) ? PUB_END_REASONS[pubReason] : state === "declined" && note !== PUB_PUBLISHED_NOTE ? note : null,
  };
}

/** What the pub sent, newest first: every row it can still end, then the last `closedShown` that closed. */
export function sentNights(proposals: readonly OperatorProposal[], serviceDay: string, now: number, closedShown = CLOSED_ROWS_SHOWN): SentNight[] {
  const nights = proposals.map((proposal) => sentNight(proposal, serviceDay, now)).filter((night) => night !== null);
  const closed = nights.filter((night) => !isOpenSentNight(night)).slice(0, closedShown);
  return nights.filter((night) => isOpenSentNight(night) || closed.includes(night));
}

/** The line under a row that says where it stands. */
export function sentNightLine({ state, why }: Pick<SentNight, "state" | "why">): string {
  switch (state) {
    case "waiting": return "We’re checking it";
    case "live": return "Showing now";
    case "ended": return "Ended";
    case "missed": return "Not shown. We did not check it in time.";
    case "withdrawn": return `You ended it: ${why}`;
    case "declined": return why ? `Not shown: ${why}` : "Not shown";
  }
}
