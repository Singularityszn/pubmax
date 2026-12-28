// The table of `countStep`: one line's count on the Stock screen. Each row is
// one order in which taps, answers and reads can arrive. A row gives the
// events as they arrive, the counts that must be sent for them, in order, and
// what the line shows at the end. Under the table, one seeded random walk
// holds the rules against a small model of the server.

import { describe, expect, it } from "vitest";

import { countShown, countStep, startCount, type CountEvent, type LineCount } from "@/components/business/stockCount";
import { onHandTenths, STOCK_TENTHS_MAX, type StockLine } from "@/lib/pubStock";

/**
 * The Guinness line holding `tenths` with `move` as its newest move. Null is a line that was never counted. Its last
 * count was two packs more, so a rule that reads the last count for what the line holds fails its row.
 */
const line = (tenths: number | null, move: number, more: Partial<StockLine> = {}): StockLine => ({
  id: "9a6e010a-e27c-4d01-9a24-9f063a4bab71", name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 30, tied: false,
  countTenths: tenths === null ? null : tenths + 20, countedAt: tenths === null ? null : "2026-12-27T10:00:00Z", onHandTenths: tenths, lastMove: move, ...more,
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
// Each event of a row arrives one tick after the one before it. The table fills in `at`.
const saved = (now: StockLine | null): CountEvent => ({ type: "saved", line: now, at: 0 });
const refused = (now: StockLine | null): CountEvent => ({ type: "refused", line: now, at: 0 });
/** A read of the list brought the line. It was asked for before the row began, so only its moves say how old it is. */
const read = (now: StockLine): CountEvent => ({ type: "read", line: now, began: 0, at: 0 });
/** A read that was asked for after everything before it in the row. */
const fresh = (now: StockLine): CountEvent => ({ type: "read", line: now, began: -1, at: 0 });
/** A read that was asked for just after the event at `tick` (the first event of a row is at tick 1). */
const asked = (now: StockLine, tick: number): CountEvent => ({ type: "read", line: now, began: tick + 0.5, at: 0 });
/** The answer to a delivery or waste brought the line. */
const moved = (now: StockLine): CountEvent => ({ type: "line", line: now, at: 0 });

/** The event as it arrives at `tick`. */
function timed(event: CountEvent, tick: number): CountEvent {
  if (event.type === "read") return { ...event, began: event.began < 0 ? tick - 0.5 : event.began, at: tick };
  return "at" in event ? { ...event, at: tick } : event;
}
/** Attempt keys in the order they are made: "k1", "k2". */
function attempts(): () => string {
  let made = 0;
  return () => `k${made += 1}`;
}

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
  /** The line's par at the end, when the row changes it. */
  par?: number;
};

const rows: Row[] = [
  {
    name: "a read from before a save on a database without moves cannot undo the answer",
    from: line(30, 0), events: [tap(), pause, saved(line(31, 0)), read(line(30, 0))],
    sends: [[31, 0]], shows: 31, move: 0,
  },
  {
    name: "adding a pack after a large delivery cannot save a smaller count",
    from: line(10050, 6), events: [tap(10), pause],
    sends: [], shows: 10050, move: 6,
  },
  // ── The four findings of the second review ──────────────────────────────────
  {
    name: "finding 1: a count that saved with its answer lost is a saved count after Retry, with no alert: the same key answers 200",
    events: [tap(), pause, lost, retry, saved(line(31, 6)), tap(), pause],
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
    name: "a count with no answer is not sent again by a pause or by a read",
    events: [tap(), pause, lost, pause, read(line(30, 5)), pause],
    sends: [[31, 5]], shows: 31, move: 5, says: "Retry", unsaved: true,
  },
  {
    name: "Retry sends a count with no answer once more, with the key it went out with, and it saves",
    events: [tap(), pause, lost, retry, saved(line(31, 6))],
    sends: [[31, 5], [31, 5]], shows: 31, move: 6,
  },
  {
    name: "a tap away and back while a count is out leaves the same count: with no answer, Retry sends the key it went out with",
    events: [tap(), pause, tap(), tap(-1), lost, retry],
    sends: [[31, 5], [31, 5]], shows: 31, move: 5, unsaved: true,
  },
  {
    name: "Retry does nothing while a count is out or when nothing failed",
    events: [retry, tap(), retry, pause, retry],
    sends: [[31, 5]], shows: 31, move: 5, unsaved: true,
  },
  {
    name: "a 409 is never a saved count, also with the line at exactly that count: another phone counted the same",
    events: [tap(), pause, refused(line(31, 9)), pause],
    sends: [[31, 5]], shows: 31, move: 9, says: "Tap again",
  },
  {
    name: "a 409 to Retry is never a saved count either: the line the server sent shows, with Tap again",
    events: [tap(), pause, lost, retry, refused(line(31, 6)), pause],
    sends: [[31, 5], [31, 5]], shows: 31, move: 6, says: "Tap again",
  },
  {
    name: "taps made while a count was out are dropped when it is refused, also with the line at exactly that count",
    events: [tap(), pause, tap(), refused(line(31, 6)), pause],
    sends: [[31, 5]], shows: 31, move: 6, says: "Tap again",
  },
  {
    name: "third review, finding 1: a delivery lands before a count, taps go on, and the 409 drops them: nothing goes by itself",
    events: [tap(10), pause, tap(10), refused(line(40, 6)), pause],
    sends: [[40, 5]], shows: 40, move: 6, says: "Tap again",
  },
  {
    name: "third review, finding 4: a count saved with its answer lost, then five pints sold: Retry answers 200 and no message shows",
    events: [tap(), pause, lost, retry, saved(line(30, 11))],
    sends: [[31, 5], [31, 5]], shows: 30, move: 11,
  },
  {
    name: "taps made on a count that Retry saved are dropped when the line holds another figure by then",
    events: [tap(), pause, lost, retry, tap(), saved(line(30, 11)), pause],
    sends: [[31, 5], [31, 5]], shows: 30, move: 11, says: "Tap again",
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
    name: "an answer that holds a line of another product is not shown: the count is saved and the list is read again",
    events: [tap(), pause, saved(porter(31, 6))],
    sends: [[31, 5]], reads: 1, shows: 30, move: 5,
  },
  {
    name: "the answer to a delivery that holds a line of another product changes nothing",
    events: [moved(porter(40, 6))],
    sends: [], shows: 30, move: 5,
  },
  {
    name: "a closed page takes no answer to a delivery",
    events: [close, moved(line(40, 6))],
    sends: [], shows: 30, move: 5,
  },
  {
    name: "a count stops at 999 packs",
    from: line(STOCK_TENTHS_MAX - 1, 5),
    events: [tap(), tap(), tap(10), pause],
    sends: [[STOCK_TENTHS_MAX, 5]], shows: STOCK_TENTHS_MAX, move: 5, unsaved: true,
  },
  {
    name: "a server from before the record gives no figure for what a line holds: the line shows its last count",
    from: line(null, 0, { countTenths: 25 }),
    events: [tap(), pause],
    sends: [[26, 0]], shows: 26, move: 0, unsaved: true,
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
    sends: [], shows: 30, move: 5, par: 40,
  },
  {
    name: "third review, finding 3: a line named away and back has no count and no moves, and a read asked for after the line on screen arrived shows it",
    from: line(40, 2),
    events: [fresh(line(null, 0))],
    sends: [], shows: 0, move: 0,
  },
  {
    name: "a read asked for after an answer arrived replaces the answer's line, though its newest move is lower",
    events: [tap(), pause, saved(line(31, 6)), fresh(line(null, 0))],
    sends: [[31, 5]], shows: 0, move: 0,
  },
  {
    name: "a first count is not undone by a read that was asked for while the count was out, before its answer arrived",
    from: line(null, 0),
    events: [tap(), pause, saved(line(1, 1)), asked(line(null, 0), 2)],
    sends: [[1, 0]], shows: 1, move: 1,
  },
  {
    name: "two reads at once: a line is as new as the moment it arrived, so an older line from a read asked for before that changes nothing",
    events: [open, open, asked(line(40, 7), 0), asked(line(30, 6), 1)],
    sends: [], shows: 40, move: 7,
  },
  {
    name: "a delivery is not undone by a read that was asked for before its answer arrived",
    events: [open, moved(line(40, 6)), asked(line(null, 0), 0)],
    sends: [], shows: 40, move: 6,
  },
  {
    name: "a count on a line named away and back stays on screen, and it saves on the line as it is now",
    from: line(40, 2),
    events: [tap(), fresh(line(null, 0)), pause, saved(line(41, 1))],
    sends: [[41, 2]], shows: 41, move: 1,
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
  it.each(rows)("$name", ({ from = line(30, 5), events, sends, reads = 0, shows, move, says, unsaved = false, name2 = "Guinness", par = 30 }) => {
    let state = startCount(from);
    const attempt = attempts();
    const sent: [number, number][] = [];
    const keys: string[] = [];
    let asked = 0;
    let out = false;
    events.forEach((event, index) => {
      if (event.type === "saved" || event.type === "refused" || event.type === "gone" || event.type === "lost") out = false;
      const step = countStep(state, timed(event, index + 1), attempt);
      state = step.state;
      if (step.send) {
        // One request at a time for a line.
        expect(out).toBe(false);
        out = true;
        expect(step.send.key).toBe(`${state.line.name.toLowerCase()}|11 gal keg`);
        // Only "Retry" sends a key a second time, and it sends the count that key went out with.
        if (event.type === "retry") expect([step.send.attempt, step.send.countTenths, step.send.seen]).toEqual([keys.at(-1), ...sent.at(-1)!]);
        else expect(keys).not.toContain(step.send.attempt);
        keys.push(step.send.attempt);
        sent.push([step.send.countTenths, step.send.seen]);
      }
      expect(state.out !== null).toBe(out);
      if (step.read) asked += 1;
    });
    expect(sent).toEqual(sends);
    expect(asked).toBe(reads);
    expect({
      shows: countShown(state), move: state.line.lastMove, says: state.failed ? "Retry" : state.moved ? "Tap again" : undefined,
      unsaved: state.draft !== null, name: state.line.name, par: state.line.parTenths,
    }).toEqual({ shows, move, says, unsaved, name: name2, par });
  });
});

// ── One seeded random walk ─────────────────────────────────────────────────────
// A small model of the server and of the network: a count reaches the server or not, its answer arrives or not, reads
// overlap and land in any order, and another phone books deliveries, waste, sales and counts and names the line away
// and back. The seed is fixed, so a failure is the same every run.

/** A fixed stream of numbers from 0 up to 1 (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One stock line as the server of the model holds it. */
type Server = { name: string; count: number | null; moved: number; lastMove: number; seq: number; notSale: number; keys: Set<string> };

describe("one line's count on a random walk", () => {
  it("sends no count twice without Retry, has one request out at a time, drops no count without a message, and ends on the server's line", () => {
    const rand = seeded(20261228);
    const pick = (n: number) => Math.floor(rand() * n);
    const one = <T,>(of: readonly T[]): T => of[pick(of.length)]!;
    /** How often the walk met each case, so a change to the walk cannot lose one without a red test. */
    const met = { retrySaved: 0, retryNotSaved: 0, refused: 0, sentOnAfterLost: 0 };

    for (let walk = 0; walk < 300; walk += 1) {
      const server: Server = { name: "Guinness", count: 30, moved: 0, lastMove: 5, seq: 5, notSale: 5, keys: new Set() };
      const now = (): StockLine => line(null, server.lastMove, { name: server.name, countTenths: server.count, onHandTenths: onHandTenths(server.count, server.moved) });
      /** Another phone books a move. A sale is a part of a tenth, and it is not a move that makes a count stale. */
      const book = (tenths: number, sale = false) => {
        server.seq += 1;
        server.lastMove = server.seq;
        if (!sale) server.notSale = server.seq;
        server.moved += tenths;
      };
      const counted = (tenths: number, key: string | null) => {
        book(0);
        Object.assign(server, { count: tenths, moved: 0 });
        if (key) server.keys.add(key);
      };
      /** The line becomes `name`: its count, its moves and their keys go. */
      const rename = (name: string) => Object.assign(server, { name, count: null, moved: 0, lastMove: 0, notSale: 0, keys: new Set<string>() });
      /** What `count_pub_stock_line` answers. */
      const answer = (request: { key: string; countTenths: number; seen: number; attempt: string }, tick: number): CountEvent => {
        if (request.key !== `${server.name.toLowerCase()}|11 gal keg`) return gone;
        if (server.keys.has(request.attempt)) return { type: "saved", line: now(), at: tick };
        if (server.notSale > request.seen) return { type: "refused", line: now(), at: tick };
        counted(request.countTenths, request.attempt);
        return { type: "saved", line: now(), at: tick };
      };

      const attempt = attempts();
      let state: LineCount = startCount(now(), 0);
      /** The one request that is out: what the screen sent, and what the server said when it got there. */
      type Flight = { request: NonNullable<LineCount["out"]>; said: CountEvent | null };
      const air: { flight: Flight | null } = { flight: null };
      const reading: { began: number; line: StockLine | null }[] = [];
      /** Each key that went out, with the count it carried. */
      const used = new Map<string, NonNullable<LineCount["out"]>>();
      /** The count that got no answer and still shows "Retry". It may have saved. */
      let unanswered: NonNullable<LineCount["out"]> | null = null;

      const act = (event: CountEvent) => {
        const before = state;
        const step = countStep(state, event, attempt);
        state = step.state;
        const was = air.flight?.request ?? null;
        if (event.type === "saved" || event.type === "refused" || event.type === "gone" || event.type === "lost") air.flight = null;
        if (event.type === "tap") unanswered = null;
        if (event.type === "refused") met.refused += 1;
        if (step.send) {
          // No two requests are out at once for a line.
          expect(air.flight).toBeNull();
          // A count goes out only on a pause, a close, "Retry" or a 200. Two more sends carry a figure that never went
          // out: the taps made on a count that got no answer, and the count of the product the line became while
          // the old product's request was out. Nothing goes out by itself after a 409 or a 400 for the same product.
          const neverSent = was !== null && (step.send.key !== was.key || (event.type === "lost" && step.send.countTenths !== was.countTenths));
          expect(["pause", "close", "retry", "saved"].includes(event.type) || neverSent ? "allowed" : `sent on ${event.type}`).toBe("allowed");
          // No count is sent twice without "Retry", and "Retry" sends the count that got no answer as it went out.
          if (unanswered && event.type === "retry") expect(step.send).toEqual(unanswered);
          if (used.has(step.send.attempt)) expect([event.type, step.send]).toEqual(["retry", used.get(step.send.attempt)]);
          if (event.type === "retry") met[server.keys.has(step.send.attempt) ? "retrySaved" : "retryNotSaved"] += 1;
          if (event.type === "lost") met.sentOnAfterLost += 1;
          used.set(step.send.attempt, step.send);
          unanswered = null;
          air.flight = { request: step.send, said: null };
        } else if (event.type === "lost" && state.failed) unanswered = was;
        expect(state.out !== null).toBe(air.flight !== null);
        // No count is dropped without a message: a count leaves the screen when it saved, or with "Tap again".
        if (before.draft !== null && state.draft === null) {
          const savedAsShown = event.type === "saved" && before.draft.countTenths === before.out?.countTenths;
          expect(savedAsShown || state.moved).toBe(true);
        }
        // A 200 for the count on screen never ends in "Tap again", whatever the line holds by then.
        if (event.type === "saved" && was !== null && was.key === `${before.line.name.toLowerCase()}|11 gal keg` && before.draft?.countTenths === was.countTenths) expect(state.moved).toBe(false);
        // "Retry" shows only for a count that is still on screen.
        if (state.failed) expect(state.draft).not.toBeNull();
      };

      /** The person: a tap, a pause, "Retry", or the page leaves and shows. Someone who sees "Retry" presses it about as often as a stepper. */
      const person = (roll: number) => {
        if (roll < 5) act(state.failed && pick(2) === 0 ? retry : tap(one([1, 1, -1, 10])));
        else if (roll < 7) act(pause);
        else if (roll === 7) act(retry);
        else act(pick(4) === 0 ? close : open);
      };
      /** Another phone: a delivery or waste, a sale, a count, or the line named away or back. */
      const elsewhere = (roll: number) => {
        if (roll === 9) book(one([10, 20, -1, -3]));
        else if (roll === 10) book(-0.113636, true);
        else if (pick(3) === 0) counted(pick(60), null);
        else rename(pick(4) === 0 ? "Porter" : "Guinness");
      };
      /** The network: a read starts, reaches the server or lands, and the count that is out reaches the server, is answered or gets no answer. */
      const network = (roll: number, tick: number) => {
        const flight = air.flight;
        if (roll === 12) reading.push({ began: tick, line: null });
        else if (roll === 13 && reading.length > 0) one(reading).line ??= now();
        else if (roll === 14 && reading.length > 0) {
          const landed = reading.splice(pick(reading.length), 1)[0]!;
          act({ type: "read", line: landed.line ?? now(), began: landed.began, at: tick });
        } else if (roll === 15 && flight !== null && flight.said === null) flight.said = answer(flight.request, tick);
        else if (roll === 16 && flight !== null) {
          // No answer arrives. Half the time the request had reached the server first, so the count may be booked.
          if (flight.said === null && pick(2) === 0) answer(flight.request, tick);
          act(lost);
        } else if (roll >= 17 && flight !== null) act(timed(flight.said ?? answer(flight.request, tick), tick));
        else if (roll === 19) act({ type: "line", line: (book(10), now()), at: tick });
      };

      for (let tick = 1; tick <= 80; tick += 1) {
        const roll = pick(20);
        if (roll < 9) person(roll);
        else if (roll < 12) elsewhere(roll);
        else network(roll, tick);
      }

      // The network settles: the request that is out gets its answer, then one read that was asked for after it lands.
      if (air.flight !== null) act(timed(air.flight.said ?? lost, 90));
      if (air.flight !== null) act(timed(answer(air.flight.request, 91), 91));
      act(open);
      act({ type: "read", line: now(), began: 92, at: 93 });
      expect({ name: state.line.name, holds: state.line.onHandTenths, move: state.line.lastMove }).toEqual({ name: server.name, holds: now().onHandTenths, move: server.lastMove });
    }
    // At this seed the walk meets "Retry" of a count the server had booked 16 times, and each other case more often.
    for (const [what, times] of Object.entries(met)) expect(`${what}: ${times > 0 ? "met" : "never met"}`).toBe(`${what}: met`);
  });
});
