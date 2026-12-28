// The table of `countStep`: one line's count on the Stock screen. Each row is
// one order in which taps, answers and reads can arrive. A row gives the
// events as they arrive, the counts that must be sent for them, in order, and
// what the line shows at the end.

import { describe, expect, it } from "vitest";

import { countShown, countStep, startCount, type CountEvent } from "@/components/business/stockCount";
import type { StockLine } from "@/lib/pubStock";

/** The Guinness line holding `tenths` with `move` as its newest move. Null is a line that was never counted. */
const line = (tenths: number | null, move: number, more: Partial<StockLine> = {}): StockLine => ({
  id: "9a6e010a-e27c-4d01-9a24-9f063a4bab71", name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 30, tied: false,
  countTenths: tenths, countedAt: tenths === null ? null : "2026-12-27T10:00:00Z", onHandTenths: tenths, lastMove: move, ...more,
});
/** The same line after an edit made it another product: its moves start again. */
const porter = (tenths: number | null, move: number) => line(tenths, move, { name: "Porter" });

const tap = (by = 1): CountEvent => ({ type: "tap", by });
const pause: CountEvent = { type: "pause" };
const retry: CountEvent = { type: "retry" };
const close: CountEvent = { type: "close" };
const open: CountEvent = { type: "open" };
const lost: CountEvent = { type: "lost" };
const gone: CountEvent = { type: "gone" };
const saved = (now: StockLine | null): CountEvent => ({ type: "saved", line: now });
const refused = (now: StockLine | null): CountEvent => ({ type: "refused", line: now });
/** A read of the list brought the line. */
const read = (now: StockLine): CountEvent => ({ type: "read", line: now });
/** The answer to a delivery or waste brought the line. */
const moved = (now: StockLine): CountEvent => ({ type: "line", line: now });

type Row = {
  name: string;
  /** The line when the row starts. 3.0 at move 5 when not given. */
  from?: StockLine;
  events: CountEvent[];
  /** Each count sent, in order, as [count, seen]. */
  sends: [number, number][];
  /** How many times the list is read again. */
  reads?: number;
  /** The count on screen at the end, and the newest move the screen holds for the line. */
  shows: number;
  move: number;
  /** The message under the line at the end. */
  says?: "Retry" | "Tap again";
  /** A count is still not saved at the end. */
  unsaved?: boolean;
  /** The product the line is at the end, when it changed. */
  name2?: string;
};

const rows: Row[] = [
  // ── The four findings of the second review ──────────────────────────────────
  {
    name: "finding 1: a count that saved with its answer lost is a saved count after Retry, with no alert",
    events: [tap(), pause, lost, retry, refused(line(31, 6)), tap(), pause],
    sends: [[31, 5], [31, 5], [32, 6]], shows: 32, move: 6, unsaved: true,
  },
  {
    name: "finding 2: a count with no answer keeps its Retry, whatever happens to another line or to a read",
    events: [tap(), pause, lost],
    sends: [[31, 5]], reads: 0, shows: 31, move: 5, says: "Retry", unsaved: true,
  },
  {
    name: "finding 2: a count for a line that is another product now answers 400, reads the list once and keeps its Retry while that read fails",
    events: [tap(), pause, gone],
    sends: [[31, 5]], reads: 1, shows: 31, move: 5, says: "Retry", unsaved: true,
  },
  {
    name: "finding 3: an answer that lands after a newer read does not put the old figure back",
    events: [tap(), pause, read(line(41, 7)), saved(line(31, 6))],
    sends: [[31, 5]], shows: 41, move: 7,
  },
  {
    name: "finding 4: a refused count is never sent again, so another phone's waste stands",
    events: [tap(), pause, tap(), saved(line(31, 6)), refused(line(30, 7)), pause],
    sends: [[31, 5], [32, 6]], shows: 30, move: 7, says: "Tap again",
  },

  // ── The earlier cases ───────────────────────────────────────────────────────
  {
    name: "a later tap keeps the move the count began on, so a delivery that a read brought is not counted over",
    events: [tap(), read(line(50, 6)), tap(), pause, refused(line(50, 6)), tap(), pause],
    sends: [[32, 5], [51, 6]], shows: 51, move: 6, unsaved: true,
  },
  {
    name: "a count that saves during a read shows, and the older read that ends after it changes nothing",
    events: [tap(), pause, saved(line(31, 7)), read(line(30, 5))],
    sends: [[31, 5]], shows: 31, move: 7,
  },
  {
    name: "taps in a burst save in order, one request at a time",
    events: [tap(), pause, tap(), tap(), pause, saved(line(31, 6)), tap(), pause, saved(line(33, 7)), saved(line(34, 8))],
    sends: [[31, 5], [33, 6], [34, 7]], shows: 34, move: 8,
  },
  {
    name: "a page closed with a tap not sent sends one count and then nothing",
    events: [tap(), close, saved(line(31, 6)), pause, read(line(40, 9)), tap()],
    sends: [[31, 5]], reads: 0, shows: 31, move: 6,
  },
  {
    name: "a page closed with a count that got no answer sends nothing more, and a 400 after it reads nothing",
    events: [tap(), pause, close, gone],
    sends: [[31, 5]], reads: 0, shows: 31, move: 5, says: "Retry", unsaved: true,
  },
  {
    name: "a page closed with nothing tapped sends nothing",
    events: [close, pause],
    sends: [], shows: 30, move: 5,
  },
  {
    name: "a page that is on screen again takes taps and reads as before",
    events: [close, open, read(line(40, 6)), tap(), pause],
    sends: [[41, 6]], shows: 41, move: 6, unsaved: true,
  },
  {
    name: "a product or pack change answers 400, the list is read again, and that read drops the count of the old product",
    events: [tap(), pause, gone, read(porter(null, 0))],
    sends: [[31, 5]], reads: 1, shows: 0, move: 0, says: "Tap again", name2: "Porter",
  },

  // ── Rule A: the answer is the line, and nothing is sent twice ────────────────
  {
    name: "a count after this phone's own delivery names the delivery, because its answer brought the line",
    events: [moved(line(40, 6)), tap(), pause, saved(line(41, 7))],
    sends: [[41, 6]], shows: 41, move: 7,
  },
  {
    name: "a count begun before this phone's own delivery is refused once and never sent again",
    events: [tap(), moved(line(40, 6)), pause, refused(line(40, 6)), pause],
    sends: [[31, 5]], shows: 40, move: 6, says: "Tap again",
  },
  {
    name: "a count with no answer is sent again only by Retry: not by a pause, and not by a read",
    events: [tap(), pause, lost, pause, read(line(30, 5)), pause, retry, saved(line(31, 6))],
    sends: [[31, 5], [31, 5]], shows: 31, move: 6,
  },
  {
    name: "Retry does nothing while a count is out or when nothing failed",
    events: [retry, tap(), retry, pause, retry],
    sends: [[31, 5]], shows: 31, move: 5, unsaved: true,
  },
  {
    name: "a first try refused with the line at exactly that count is saved too: another phone counted the same",
    events: [tap(), pause, refused(line(31, 9))],
    sends: [[31, 5]], shows: 31, move: 9,
  },
  {
    name: "taps made while a count was out go on from it when it is refused with the line at exactly that count",
    events: [tap(), pause, tap(), refused(line(31, 6))],
    sends: [[31, 5], [32, 6]], shows: 32, move: 6, unsaved: true,
  },
  {
    name: "taps made while a count was out are dropped when the saved line holds another figure: a delivery landed with it",
    events: [tap(), pause, tap(), saved(line(51, 7)), pause],
    sends: [[31, 5]], shows: 51, move: 7, says: "Tap again",
  },
  {
    name: "taps made while a count was out and got no answer go once, and are dropped when the lost count had saved",
    events: [tap(), pause, tap(), lost, refused(line(31, 6))],
    sends: [[31, 5], [32, 5]], shows: 31, move: 6, says: "Tap again",
  },
  {
    name: "a saved count whose answer holds no line is saved, and the list is read again",
    events: [tap(), pause, saved(null)],
    sends: [[31, 5]], reads: 1, shows: 30, move: 5,
  },
  {
    name: "a refused count whose answer holds no line is dropped, and the list is read again",
    events: [tap(), pause, refused(null)],
    sends: [[31, 5]], reads: 1, shows: 30, move: 5, says: "Tap again",
  },
  {
    name: "a line that was never counted counts from zero and names no move",
    from: line(null, 0),
    events: [tap(-1), pause, saved(line(0, 1))],
    sends: [[0, 0]], shows: 0, move: 1,
  },

  // ── Rule B: a line is replaced only by a line that is not older ──────────────
  {
    name: "an older read changes nothing",
    events: [read(line(40, 7)), read(line(30, 6))],
    sends: [], shows: 40, move: 7,
  },
  {
    name: "an older answer to a delivery changes nothing",
    events: [moved(line(50, 7)), moved(line(40, 6))],
    sends: [], shows: 50, move: 7,
  },
  {
    name: "a read with the same newest move replaces the line: its par or supplier may have changed",
    events: [read(line(30, 5, { parTenths: 40 }))],
    sends: [], shows: 30, move: 5,
  },
  {
    name: "a renamed line replaces the old one though its moves start again from nothing",
    from: line(30, 57),
    events: [read(porter(null, 0))],
    sends: [], shows: 0, move: 0, name2: "Porter",
  },
  {
    name: "an answer about the old product changes nothing after a read brought the new one",
    events: [tap(), pause, read(porter(null, 0)), saved(line(31, 6)), moved(line(51, 7))],
    sends: [[31, 5]], shows: 0, move: 0, says: "Tap again", name2: "Porter",
  },
  {
    name: "a count of the new product waits for the old product's answer, then goes once",
    events: [tap(), pause, read(porter(null, 0)), tap(), pause, gone],
    sends: [[31, 5], [1, 0]], reads: 0, shows: 1, move: 0, unsaved: true, name2: "Porter",
  },

  // ── A sale during service: the server never refuses a count for a sale ──────
  // A drink on a tab is a sale on the line, so the line's newest move rises with each drink. The line is newer,
  // so a read replaces it (rule B). The count on screen is not the line: it stays, with the move it began on.
  {
    name: "a sale lands while a count is not saved yet: the count stays, with the move it began on and no message",
    events: [tap(), read(line(30, 6))],
    sends: [], shows: 31, move: 6, unsaved: true,
  },
  {
    name: "a sale lands while a count is not sent yet: the count goes once with the move it began on, and it saves",
    events: [tap(), read(line(30, 6)), pause, saved(line(31, 7))],
    sends: [[31, 5]], shows: 31, move: 7,
  },
  {
    name: "a sale lands while a count is out: the read changes nothing on screen, and the saved count shows with no message",
    events: [tap(), pause, read(line(30, 6)), saved(line(31, 7))],
    sends: [[31, 5]], shows: 31, move: 7,
  },
  {
    name: "sales land while a count is out and taps go on: the next count goes with the move the answer holds",
    events: [tap(), pause, tap(), read(line(30, 6)), saved(line(31, 8)), saved(line(32, 9))],
    sends: [[31, 5], [32, 8]], shows: 32, move: 9,
  },
  {
    name: "a delivery still makes a count stale: it is refused once, the line shows the delivery, and nothing goes again",
    events: [tap(), read(line(50, 6)), pause, refused(line(50, 6)), pause],
    sends: [[31, 5]], shows: 50, move: 6, says: "Tap again",
  },
];

describe("one line's count on the Stock screen", () => {
  it.each(rows)("$name", ({ from = line(30, 5), events, sends, reads = 0, shows, move, says, unsaved = false, name2 = "Guinness" }) => {
    let state = startCount(from);
    const sent: [number, number][] = [];
    let asked = 0;
    let out = false;
    for (const event of events) {
      if (event.type === "saved" || event.type === "refused" || event.type === "gone" || event.type === "lost") out = false;
      const step = countStep(state, event);
      state = step.state;
      if (step.send) {
        // One request at a time for a line.
        expect(out).toBe(false);
        out = true;
        expect(step.send.key).toBe(`${state.line.name.toLowerCase()}|11 gal keg`);
        sent.push([step.send.countTenths, step.send.seen]);
      }
      expect(state.out !== null).toBe(out);
      if (step.read) asked += 1;
    }
    expect(sent).toEqual(sends);
    expect(asked).toBe(reads);
    expect({ shows: countShown(state), move: state.line.lastMove, says: state.failed ? "Retry" : state.moved ? "Tap again" : undefined, unsaved: state.draft !== null, name: state.line.name })
      .toEqual({ shows, move, says, unsaved, name: name2 });
  });
});
