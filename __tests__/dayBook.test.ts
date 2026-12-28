// A pub's day book, pure: the 05:00 trading day on the London clock with both clock changes, money from closed tabs
// only, stock net of what came off a tab, and "Needs you" built from counts of rows the pub can open.

import { describe, expect, it } from "vitest";

import type { SentNight } from "@/lib/businessNights";
import {
  askedTradingDay, DAY_STOCK_LINES, DAY_TOP_DRINKS, dayNeeds, dayNights, dayStock, dayTables, dayTabs, tradingDayAt, tradingDayOn,
  type DayStockMove, type DayTableRow,
} from "@/lib/dayBook";
import type { StockLine } from "@/lib/pubStock";
import type { Tab } from "@/lib/pubTabs";

const DAY = tradingDayOn("2026-12-28")!;
const at = (iso: string) => new Date(iso);

describe("a pub's trading day", () => {
  it("runs from 05:00 to 05:00 on the London clock, and is 23 and 25 hours long when the clocks change", () => {
    expect(DAY).toEqual({ day: "2026-12-28", from: "2026-12-28T05:00:00.000Z", to: "2026-12-29T05:00:00.000Z" });
    // 01:00 on Tuesday is still Monday's trading. 05:00 starts Tuesday's.
    expect(tradingDayAt(at("2026-12-29T01:00:00Z")).day).toBe("2026-12-28");
    expect(tradingDayAt(at("2026-12-29T04:59:59.999Z")).day).toBe("2026-12-28");
    expect(tradingDayAt(at("2026-12-29T05:00:00Z")).day).toBe("2026-12-29");

    // The clocks go forward at 01:00 on Sunday 28 March 2027. Saturday's trading ends at 05:00 summer time, which is 04:00 UTC.
    expect(tradingDayOn("2027-03-27")).toEqual({ day: "2027-03-27", from: "2027-03-27T05:00:00.000Z", to: "2027-03-28T04:00:00.000Z" });
    expect(tradingDayOn("2027-03-28")!.from).toBe("2027-03-28T04:00:00.000Z");
    expect(tradingDayAt(at("2027-03-28T03:59:00Z")).day).toBe("2027-03-27");
    expect(tradingDayAt(at("2027-03-28T04:00:00Z")).day).toBe("2027-03-28");

    // The clocks go back at 02:00 on Sunday 31 October 2027. Saturday's trading starts at 04:00 UTC and ends at 05:00 UTC.
    expect(tradingDayOn("2027-10-30")).toEqual({ day: "2027-10-30", from: "2027-10-30T04:00:00.000Z", to: "2027-10-31T05:00:00.000Z" });
    expect(tradingDayAt(at("2027-10-31T04:30:00Z")).day).toBe("2027-10-30");
    expect(tradingDayAt(at("2027-10-31T05:00:00Z")).day).toBe("2027-10-31");

    // Days leave no gap and share no instant, across a year with both changes.
    for (let day = tradingDayOn("2027-01-01")!; day.day < "2028-01-01";) {
      const next = tradingDayAt(at(day.to));
      expect(next.from).toBe(day.to);
      expect(tradingDayAt(new Date(Date.parse(day.to) - 1)).day).toBe(day.day);
      day = next;
    }
  });

  it("answers today when no day is asked for, an earlier day by its date, and nothing for a day that has not begun or is not a date", () => {
    const now = at("2026-12-29T02:00:00Z");
    expect(askedTradingDay(null, now)?.day).toBe("2026-12-28");
    expect(askedTradingDay("2026-12-28", now)?.day).toBe("2026-12-28");
    expect(askedTradingDay("2026-12-01", now)?.day).toBe("2026-12-01");
    for (const asked of ["2026-12-29", "2027-01-01", "2026-02-30", "2026-13-01", "28-12-2026", "today", ""]) expect(askedTradingDay(asked, now)).toBeNull();
  });
});

const tab = (status: Tab["status"], openedAt: string, closedAt: string | null, lines: [string, number, number][], id = `tab-${openedAt}-${status}`): Tab => ({
  id, label: "Table 4", status, revision: 1, openedAt, closedAt, lines: lines.map(([field, quantity, unitPence]) => ({ field, name: field, quantity, unitPence })),
});

describe("the day's tabs", () => {
  const tabs = [
    tab("closed", "2026-12-28T18:00:00.000Z", "2026-12-28T05:00:00.000Z", [["Stout, pint", 2, 620]]),
    tab("closed", "2026-12-28T19:00:00.000Z", "2026-12-29T04:59:59.999Z", [["Stout, pint", 1, 650], ["House red, 175 ml", 3, 750]]),
    // Closed at 05:00 the next morning: that is the next day's.
    tab("closed", "2026-12-28T20:00:00.000Z", "2026-12-29T05:00:00.000Z", [["Stout, pint", 50, 620]]),
    tab("void", "2026-12-28T20:00:00.000Z", "2026-12-28T21:00:00.000Z", [["Stout, pint", 9, 620]]),
    tab("open", "2026-12-28T22:00:00.000Z", null, [["Stout, pint", 2, 620]]),
    tab("open", "2026-12-27T22:00:00.000Z", null, [["House red, 175 ml", 1, 750]], "left-open"),
  ];

  it("takes money from closed tabs only, shows open tabs apart, and counts a void", () => {
    expect(dayTabs(tabs, DAY, true)).toEqual({
      takingsPence: 2 * 620 + 650 + 3 * 750, closed: 2, voided: 1,
      open: { count: 2, pence: 2 * 620 + 750, earlier: 1, earliestId: "left-open" },
      drinks: { total: 6, top: [
        { field: "House red, 175 ml", name: "House red, 175 ml", quantity: 3, pence: 2250 },
        { field: "Stout, pint", name: "Stout, pint", quantity: 3, pence: 1890 },
      ] },
    });
    // A day that is over has no "open now".
    expect(dayTabs(tabs, DAY, false).open).toBeNull();
    const many = Array.from({ length: DAY_TOP_DRINKS + 3 }, (_, n) => tab("closed", "2026-12-28T18:00:00.000Z", "2026-12-28T19:00:00.000Z", [[`Drink ${n}`, n + 1, 100]], `many-${n}`));
    const sold = dayTabs(many, DAY, true).drinks;
    expect([sold.top.length, sold.top[0]!.name, sold.total]).toEqual([DAY_TOP_DRINKS, `Drink ${DAY_TOP_DRINKS + 2}`, 36]);
  });
});

const line = (id: string, name: string, parTenths: number, onHandTenths: number | null): StockLine => ({
  id, name, supplier: "Fennel & Hart", pack: "11 gal keg", parTenths, tied: false, countTenths: onHandTenths, countedAt: onHandTenths === null ? null : "2026-12-28T10:00:00.000Z",
  onHandTenths, lastMove: 1,
});
const move = (lineId: string, kind: DayStockMove["kind"], tenths: number, key: string | null = `hand-${kind}-0001`, orderId: string | null = null): DayStockMove => ({ lineId, kind, tenths, key, orderId });

describe("the day's stock", () => {
  it("nets what came off a tab from what went on, keeps an order's arrival apart from a delivery by hand, and names lines below par", () => {
    const lines = [line("keg", "Stout", 20, 12), line("wine", "House red", 30, 30), line("new", "Mild", 20, null)];
    const moves = [
      move("keg", "count", 14, null), move("keg", "count", 12, null), move("wine", "count", 30, null),
      move("keg", "sale", -2.27272, "tab:a:b:c"), move("keg", "correction", 0.227272, "tab:a:b:d"),
      // A correction that no tab made is not a sale.
      move("keg", "correction", 5, "import-0001"),
      move("wine", "sale", -6.999999, "tab:a:e:c"),
      move("keg", "delivery", 20), move("wine", "delivery", 60, "order:1", "order-1"), move("keg", "delivery", 10, "order:1", "order-1"),
      move("keg", "delivery", 10, "order:2", "order-2"), move("wine", "waste", -5),
    ];
    expect(dayStock(lines, moves, true)).toEqual({
      soldTenths: 9.05, deliveredTenths: 20, wasteTenths: 5, arrivals: { orders: 2, tenths: 80 }, counted: 2,
      lines: [
        { name: "House red", pack: "11 gal keg", soldTenths: 7, inTenths: 60, wasteTenths: 5 },
        { name: "Stout", pack: "11 gal keg", soldTenths: 2.05, inTenths: 40, wasteTenths: 0 },
      ],
      // A line that was never counted holds no figure, so it is not below par.
      belowPar: { count: 1, id: "keg" },
    });
    expect(dayStock(lines, moves, false).belowPar).toBeNull();
    expect(dayStock([...lines, line("low", "Bitter", 20, 0)], [], true).belowPar).toEqual({ count: 2, id: null });
    const busy = Array.from({ length: DAY_STOCK_LINES + 2 }, (_, n) => line(`l${n}`, `Line ${n}`, 20, 20));
    expect(dayStock(busy, busy.map((row, n) => move(row.id, "waste", -(n + 1))), true).lines.map((row) => row.name).slice(0, 2)).toEqual([`Line ${DAY_STOCK_LINES + 1}`, `Line ${DAY_STOCK_LINES}`]);
    expect(dayStock(busy, busy.map((row) => move(row.id, "waste", -1)), true).lines).toHaveLength(DAY_STOCK_LINES);
  });
});

describe("the day's tables and nights", () => {
  const request = (date: string, time: string, partySize: number, outcome: DayTableRow["outcome"], areaId: string | null = null): DayTableRow => ({ date, time, partySize, outcome, areaId });
  it("counts requests still to come with no answer, and the groups the pub said yes to for this day, after midnight too", () => {
    const requests = [
      request("2026-12-28", "19:30", 6, null), request("2026-12-30", "20:00", 4, null),
      // Its time has passed: it no longer waits for an answer.
      request("2026-12-28", "12:00", 2, null),
      request("2026-12-28", "20:00", 8, "accepted", "area-1"), request("2026-12-29", "01:00", 3, "came"),
      request("2026-12-28", "21:00", 5, "declined"), request("2026-12-29", "19:00", 7, "accepted"), request("2026-12-28", "25:00", 9, "accepted"),
    ];
    expect(dayTables(requests, DAY, at("2026-12-28T18:00:00Z"), true)).toEqual({ waiting: 2, expected: { groups: 2, people: 11, held: 1 } });
    expect(dayTables(requests, DAY, at("2026-12-30T18:00:00Z"), false).waiting).toBeNull();
  });

  it("names a night or deal the pub has on for the day, and never an opening", () => {
    const night = (kind: SentNight["kind"], title: string, onDate: string | null, state: SentNight["state"]): SentNight => ({ id: title, kind, title, detail: "8pm", onDate, state, why: null });
    const sent = [
      night("event", "Quiz", "2026-12-28", "live"), night("event", "Folk night", "2026-12-29", "live"), night("deal", "2 for 1 spritz", null, "live"),
      night("deal", "Pie and a pint", "2026-12-28", "ended"), night("event", "Darts", "2026-12-28", "waiting"), night("event", "Bingo", "2026-12-28", "declined"),
      night("opening", "Table for 6", null, "live"),
    ];
    expect(dayNights(sent, DAY, true).map((row) => row.title)).toEqual(["Quiz", "2 for 1 spritz", "Pie and a pint"]);
    // A deal with no date says nothing about an earlier day.
    expect(dayNights(sent, DAY, false)).toEqual([{ kind: "event", title: "Quiz", detail: "8pm" }, { kind: "deal", title: "Pie and a pint", detail: "8pm" }]);
  });
});

describe("what needs the pub", () => {
  const tabs = dayTabs([], DAY, true);
  const stock = dayStock([], [], true);
  const tables = dayTables([], DAY, at("2026-12-28T18:00:00Z"), true);
  it("is empty when nothing does, and lists only facts from the parts that answered, each with where to act", () => {
    expect(dayNeeds({ tabs: { ready: true, ...tabs }, stock: { ready: true, ...stock }, tables: { ready: true, ...tables } })).toEqual([]);
    const busy = {
      tabs: { ready: true as const, ...tabs, open: { count: 3, pence: 0, earlier: 1, earliestId: "tab-9" } },
      stock: { ready: true as const, ...stock, belowPar: { count: 4, id: null } },
      tables: { ready: true as const, ...tables, waiting: 2 },
    };
    expect(dayNeeds(busy)).toEqual([
      { kind: "table-requests", count: 2, section: "tonight", id: null },
      { kind: "tabs-left-open", count: 1, section: "tonight", id: "tab-9" },
      { kind: "stock-below-par", count: 4, section: "stock", id: null },
    ]);
    expect(dayNeeds({ ...busy, tabs: { ...busy.tabs, open: { count: 3, pence: 0, earlier: 2, earliestId: "tab-9" } } })[1]).toMatchObject({ count: 2, id: null });
    // A part that did not answer needs nothing: no fact, no line.
    expect(dayNeeds({ tabs: { ready: false, failed: true }, stock: { ready: false, failed: false }, tables: { ready: false, failed: true } })).toEqual([]);
    // A day that is over has no "now".
    expect(dayNeeds({ tabs: { ready: true, ...dayTabs([], DAY, false) }, stock: { ready: true, ...dayStock([], [], false) }, tables: { ready: true, ...dayTables([], DAY, at("2026-12-30T18:00:00Z"), false) } })).toEqual([]);
  });
});
