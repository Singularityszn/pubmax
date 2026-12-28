// ONE LINE'S COUNT ON THE STOCK SCREEN, with no React and no network in it.
// `countStep` takes what the screen holds for a line and one thing that
// happened, and answers what it holds next and what to ask the server. Its
// second half, what the server said about a count, is `answered` below it.
// `__tests__/stockCount.test.ts` is its table: each row is one order of events.
//
// THREE RULES
// A. The server's answer is the line. A saved count, a refused count and a
//    saved delivery or waste each bring the line as it is now, and the screen
//    shows that line. Nothing here adds to or takes from a saved figure, and
//    no count is ever sent a second time unless the person presses "Retry".
// B. A line is replaced only by a line that is not older: the same product
//    and pack, and a newest move that is not lower. An answer or a read that
//    comes late changes nothing. A line that became another product starts
//    its moves again, so the rule holds for one product and pack at a time.
//    A drink on a tab is a sale on the line, so in service a line's newest
//    move rises often and a read replaces the line. The count on screen is not
//    the line: it stays, with the move it began on. The server never refuses a
//    count for a sale, so that count saves.
// C. A failed read is not an event here. It changes no line, no count that is
//    not saved and no "Retry".

import { STOCK_TENTHS_MAX, stockLineKey, type StockLine } from "@/lib/pubStock";

/** The body of a count: the product and pack counted, the count, and the line's newest move when the count began. */
type CountRequest = { key: string; countTenths: number; seen: number };

export type LineCount = {
  /** The line as the server last gave it. */
  line: StockLine;
  /** The count on screen that the server does not hold yet, and the move it began on. */
  draft: { countTenths: number; seen: number } | null;
  /** The one request with no answer yet. A line has one at a time. */
  out: CountRequest | null;
  /** The draft was sent and no answer came. It shows "Retry". */
  failed: boolean;
  /** Taps were dropped: the line holds another figure than the person counted on. It shows "Tap again". */
  moved: boolean;
  /** The page left the screen. No tap is taken and no read is asked for until it is back. */
  closed: boolean;
};

export type CountEvent =
  /** A press on a stepper, in tenths. */
  | { type: "tap"; by: number }
  /** The tapping paused. */
  | { type: "pause" }
  /** A press on "Retry". */
  | { type: "retry" }
  /** The page leaves the screen. */
  | { type: "close" }
  /** The page is on screen again. */
  | { type: "open" }
  /** 200 to the request that is out, with the line as it is now. */
  | { type: "saved"; line: StockLine | null }
  /** 409 to the request that is out: the line moved after `seen`, by more than sales. The line is as it is now. */
  | { type: "refused"; line: StockLine | null }
  /** 400 to the request that is out: the line is another product or pack now, or it left the list. */
  | { type: "gone" }
  /** No answer to the request that is out, or an answer that says nothing about it: 5xx, 429. */
  | { type: "lost" }
  /** A read of the list brought the line. */
  | { type: "read"; line: StockLine }
  /** The answer to another write on this line, a delivery or waste, brought the line. */
  | { type: "line"; line: StockLine };

export type CountStep = {
  state: LineCount;
  /** Send this count now. */
  send?: CountRequest;
  /** Read the list again, quietly. */
  read?: true;
  /** Start the pause again: the person is still tapping. */
  wait?: true;
};

export const startCount = (line: StockLine): LineCount => ({ line, draft: null, out: null, failed: false, moved: false, closed: false });

const keyOf = (line: StockLine): string => stockLineKey(line.name, line.pack);
/**
 * What a line holds, in whole tenths. Null when it was never counted. A sale may move a line by a part of a tenth, and
 * `onHandTenths` in lib/pubStock.ts rounds before a screen gets the line. So a count is compared with a whole tenth.
 */
const holds = (line: StockLine): number | null => line.onHandTenths ?? line.countTenths;
/** The count the screen shows for the line. */
export const countShown = (state: LineCount): number => state.draft?.countTenths ?? holds(state.line) ?? 0;

/** RULE B. `next` takes the place of `held` unless it is the same product and pack with an older newest move. */
function notOlder(held: StockLine, next: StockLine): boolean {
  return keyOf(held) !== keyOf(next) || next.lastMove >= held.lastMove;
}

export function countStep(state: LineCount, event: CountEvent): CountStep {
  const { line, draft, out } = state;
  /** The draft may go by itself once: it was never sent, and no request is out. */
  const unsent = draft !== null && out === null && !state.failed;

  switch (event.type) {
    case "tap": {
      if (state.closed) return { state };
      const countTenths = Math.min(STOCK_TENTHS_MAX, Math.max(0, countShown(state) + event.by));
      // A count begins on the figure the line shows and keeps that move until it saves, whatever a read brings since.
      return { state: { ...state, draft: { countTenths, seen: draft?.seen ?? line.lastMove }, failed: false, moved: false }, wait: true };
    }
    case "pause":
      return unsent ? sent(state) : { state };
    case "retry":
      return draft !== null && out === null && state.failed ? sent(state) : { state };
    case "close":
      // A count that was tapped and not sent yet goes once. After that the page asks for nothing.
      return unsent ? sent({ ...state, closed: true }) : { state: { ...state, closed: true } };
    case "open":
      return { state: { ...state, closed: false } };
    case "read": {
      if (state.closed || !notOlder(line, event.line)) return { state };
      // The line is another product or pack now: a count of the old one says nothing about it.
      if (keyOf(line) !== keyOf(event.line)) return { state: { ...state, line: event.line, draft: null, failed: false, moved: draft !== null } };
      return { state: { ...state, line: event.line } };
    }
    case "line":
      // An answer speaks for the product it was sent for. Only a read says that a line became another product.
      return state.closed || keyOf(line) !== keyOf(event.line) || !notOlder(line, event.line) ? { state } : { state: { ...state, line: event.line } };
    default:
      return out === null ? { state } : answered(state, out, event);
  }
}

/** Sends the draft as it is: the one place a request starts. */
function sent(from: LineCount): CountStep {
  const request = { key: keyOf(from.line), countTenths: from.draft!.countTenths, seen: from.draft!.seen };
  return { state: { ...from, out: request, failed: false }, send: request };
}

/** The second half of `countStep`: what the server said about the one request that was out. */
function answered(state: LineCount, out: CountRequest, event: Extract<CountEvent, { type: "saved" | "refused" | "gone" | "lost" }>): CountStep {
  const { line, draft } = state;
  const free = { ...state, out: null, failed: false };
  // The line became another product while the request was out. The answer is about the old one and changes nothing
  // here. A count of the new product was never sent, so it goes now.
  if (keyOf(line) !== out.key) return draft === null ? { state: free } : sent(free);
  /** Taps made since the request went out: a count that was never sent. */
  const tappedOn = draft !== null && draft.countTenths !== out.countTenths;
  /** Read the list again, quietly. */
  const read = state.closed ? {} : { read: true as const };

  // No answer. The count that was sent waits for "Retry". A count tapped since goes once, as any count does.
  if (event.type === "lost") return tappedOn ? sent(free) : { state: { ...free, failed: draft !== null } };
  // Nothing was saved, and the screen shows a line the server does not hold as shown. The read brings it as it is.
  if (event.type === "gone") return { state: { ...free, failed: draft !== null }, ...read };

  const answer = event.line !== null && keyOf(event.line) === out.key ? event.line : null;
  const now = answer !== null && notOlder(line, answer) ? answer : line;
  // A refused count whose line holds exactly that count is a saved count: an earlier try saved it and its answer was lost.
  const landed = event.type === "saved" || (answer !== null && holds(answer) === out.countTenths);
  const shown = { ...free, line: now };
  // With no line in the answer there is nothing to show yet, so the list is read again.
  const more = answer === null ? read : {};
  if (!tappedOn) return { state: { ...shown, draft: null, moved: draft !== null && !landed }, ...more };
  // Taps made while the request was out counted on from it. They stand only when the line holds exactly that count now.
  if (landed && holds(now) === out.countTenths) return sent({ ...shown, draft: { countTenths: draft.countTenths, seen: now.lastMove } });
  return { state: { ...shown, draft: null, moved: true }, ...more };
}
