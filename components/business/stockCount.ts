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
//    THE SCREEN NEVER GUESSES WHETHER A COUNT WAS SAVED. Each count carries a
//    key for its attempt, and "Retry" sends the same key. The server books a
//    count once for each key: a repeat answers 200 with the line as it is
//    now. So 200 is "the server holds this count" and 409 is "nothing was
//    saved". After a 409 the taps made on the old figure are dropped, the
//    line the server sent shows, and the person sees "Tap again".
// B. A line is replaced only by a line that is not older. A read that was
//    asked for after the line on screen arrived is newer, whatever it brings:
//    a line that was named away and back comes with no count and no moves. An
//    answer, or a read asked for before that, is newer only when it is the
//    same product and pack with a newest move that is not lower: one that
//    comes late changes nothing. A line that became another product starts
//    its moves again, so that test holds for one product and pack at a time.
//    A drink on a tab is a sale on the line, so in service a line's newest
//    move rises often and a read replaces the line. The count on screen is not
//    the line: it stays, with the move it began on. The server never refuses a
//    count for a sale, so that count saves.
// C. A failed read is not an event here. It changes no line, no count that is
//    not saved and no "Retry".

import { STOCK_TENTHS_MAX, stockLineKey, type StockLine } from "@/lib/pubStock";

/** The body of a count: the product and pack counted, the count, the line's newest move when the count began, and the key of this attempt. */
type CountRequest = { key: string; countTenths: number; seen: number; attempt: string };

export type LineCount = {
  /** The line as the server last gave it. */
  line: StockLine;
  /** When `line` arrived, by a read or by an answer. A read asked for after this moment holds a newer line. */
  at: number;
  /** The count on screen that the server does not hold yet, the move it began on, and the key it went out with, once it did. */
  draft: { countTenths: number; seen: number; attempt: string | null } | null;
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
  /** 200 to the request that is out: the server holds that count, from this try or an earlier one. The line is as it is now. `at` is when the answer arrived. */
  | { type: "saved"; line: StockLine | null; at: number }
  /** 409 to the request that is out: nothing was saved, because the line moved after `seen` by more than sales. The line is as it is now. */
  | { type: "refused"; line: StockLine | null; at: number }
  /** 400 to the request that is out: the line is another product or pack now, or it left the list. */
  | { type: "gone" }
  /** No answer to the request that is out, or an answer that says nothing about it: 5xx, 429. */
  | { type: "lost" }
  /** A read of the list brought the line. `began` is when that read was asked for, and `at` is when it arrived. */
  | { type: "read"; line: StockLine; began: number; at: number }
  /** The answer to another write on this line, a delivery or waste, brought the line. `at` is when it arrived. */
  | { type: "line"; line: StockLine; at: number };

export type CountStep = {
  state: LineCount;
  /** Send this count now. */
  send?: CountRequest;
  /** Read the list again, quietly. */
  read?: true;
  /** Start the pause again: the person is still tapping. */
  wait?: true;
};

export const startCount = (line: StockLine, at = 0): LineCount => ({ line, at, draft: null, out: null, failed: false, moved: false, closed: false });

const keyOf = (line: StockLine): string => stockLineKey(line.name, line.pack);
/**
 * What a line holds, in whole tenths. Null when it was never counted. A sale may move a line by a part of a tenth, and
 * `onHandTenths` in lib/pubStock.ts rounds before a screen gets the line. So a count is compared with a whole tenth.
 */
const holds = (line: StockLine): number | null => line.onHandTenths ?? line.countTenths;
/** The count the screen shows for the line. */
export const countShown = (state: LineCount): number => state.draft?.countTenths ?? holds(state.line) ?? 0;

/** RULE B, by the moves. `next` takes the place of `held` unless it is the same product and pack with an older newest move. */
function notOlder(held: StockLine, next: StockLine): boolean {
  return keyOf(held) !== keyOf(next) || next.lastMove >= held.lastMove;
}

/** `attempt` makes the key of a new attempt. It is called once for each count that goes out, and never for a "Retry". */
export function countStep(state: LineCount, event: CountEvent, attempt: () => string): CountStep {
  const { line, draft, out } = state;
  /** The draft may go by itself once: it was never sent, and no request is out. */
  const unsent = draft !== null && out === null && !state.failed;

  switch (event.type) {
    case "tap": {
      if (state.closed || countShown(state) > STOCK_TENTHS_MAX) return { state };
      const countTenths = Math.min(STOCK_TENTHS_MAX, Math.max(0, countShown(state) + event.by));
      // A count begins on the figure the line shows and keeps that move until it saves, whatever a read brings since.
      // A new figure is a new attempt, so it has no key yet.
      return { state: { ...state, draft: { countTenths, seen: draft?.seen ?? line.lastMove, attempt: null }, failed: false, moved: false }, wait: true };
    }
    case "pause":
      return unsent ? sent(state, attempt) : { state };
    case "retry":
      return draft !== null && out === null && state.failed ? sent(state, attempt) : { state };
    case "close":
      // A count that was tapped and not sent yet goes once. After that the page asks for nothing.
      return unsent ? sent({ ...state, closed: true }, attempt) : { state: { ...state, closed: true } };
    case "open":
      return { state: { ...state, closed: false } };
    case "read": {
      // A read asked for after the line on screen arrived is newer, whatever its moves say.
      if (state.closed || (event.began <= state.at && (!notOlder(line, event.line)
        || (line.lastMove === 0 && event.line.lastMove === 0 && keyOf(line) === keyOf(event.line))))) return { state };
      const next = { ...state, line: event.line, at: event.at };
      // The line is another product or pack now: a count of the old one says nothing about it.
      return keyOf(line) !== keyOf(event.line) ? { state: { ...next, draft: null, failed: false, moved: draft !== null } } : { state: next };
    }
    case "line":
      // An answer speaks for the product it was sent for. Only a read says that a line became another product.
      return state.closed || keyOf(line) !== keyOf(event.line) || !notOlder(line, event.line) ? { state } : { state: { ...state, line: event.line, at: event.at } };
    case "saved":
    case "refused":
    case "lost":
    case "gone":
      return out === null ? { state } : answered(state, out, event, attempt);
  }
}

/** Sends the draft as it is: the one place a request starts. A draft that went out before keeps its key. */
function sent(from: LineCount, attempt: () => string): CountStep {
  const draft = { ...from.draft!, attempt: from.draft!.attempt ?? attempt() };
  const request = { key: keyOf(from.line), countTenths: draft.countTenths, seen: draft.seen, attempt: draft.attempt };
  return { state: { ...from, draft, out: request, failed: false }, send: request };
}

/** The second half of `countStep`: what the server said about the one request that was out. */
function answered(state: LineCount, out: CountRequest, event: Extract<CountEvent, { type: "saved" | "refused" | "gone" | "lost" }>, attempt: () => string): CountStep {
  const { line, draft } = state;
  const free = { ...state, out: null, failed: false };
  // The line became another product while the request was out. The answer is about the old one and changes nothing
  // here. A count of the new product was never sent, so it goes now.
  if (keyOf(line) !== out.key) return draft === null ? { state: free } : sent(free, attempt);
  /** Taps made since the request went out: a count that was never sent. */
  const tappedOn = draft !== null && draft.countTenths !== out.countTenths;
  /** Read the list again, quietly. */
  const read = state.closed ? {} : { read: true as const };

  // No answer. The count that was sent waits for "Retry", with the key it went out with. A count tapped since goes
  // once, as any count does.
  if (event.type === "lost") return tappedOn ? sent(free, attempt) : { state: { ...free, draft: draft && { ...draft, attempt: out.attempt }, failed: draft !== null } };
  // Nothing was saved, and the screen shows a line the server does not hold as shown. The read brings it as it is.
  if (event.type === "gone") return { state: { ...free, failed: draft !== null }, ...read };

  // An answer speaks for the product it was sent for, and it takes the line's place only when it is not older.
  const answer = event.line !== null && keyOf(event.line) === out.key ? event.line : null;
  const shown = answer !== null && notOlder(line, answer) ? { ...free, line: answer, at: event.at } : free;
  // With no line in the answer there is nothing to show yet, so the list is read again.
  const more = answer === null ? read : {};
  // 409: nothing was saved. The count and every tap made on it are dropped, and the person sees "Tap again".
  if (event.type === "refused") return { state: { ...shown, draft: null, moved: draft !== null }, ...more };
  // 200: the server holds the count. It may hold more by now, when this is the answer to a "Retry".
  if (!tappedOn) return { state: { ...shown, draft: null }, ...more };
  // Taps made while the request was out counted on from it. They stand only when the line holds exactly that count now.
  if (holds(shown.line) === out.countTenths) return sent({ ...shown, draft: { countTenths: draft.countTenths, seen: shown.line.lastMove, attempt: null } }, attempt);
  return { state: { ...shown, draft: null, moved: true }, ...more };
}
