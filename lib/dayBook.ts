// A pub's day book: one trading day of one pub, so the people who run it see the day in one place. PURE.
//
// TOTALS ONLY. The day book names no person: no drinker, no member of staff, no account and no tab label.
// It holds counts, sums, the names of drinks and products, and the pub's own words for a night it put on.
//
// A TRADING DAY runs from 05:00 on the London clock to the next 05:00, so a tab closed after midnight
// belongs to the night it was poured on. `tradingNightStart` in lib/pubTabs.ts owns the hour.
//
// MONEY COMES FROM CLOSED TABS ONLY. An open tab is not takings yet, and a voided tab sold nothing.
//
// EACH PART STANDS ALONE. A part that could not be read says `ready: false`, and the other parts still
// answer. It never answers zeros for a part it did not read.
//
// "NEEDS YOU" IS BUILT ONLY FROM FACTS IN THE DATA. No guess, no advice and no score. An empty list
// says nothing needs the pub.

import type { SentNight } from "@/lib/businessNights";
import type { BusinessSection } from "@/lib/businessRoute";
import type { PriceCurrency } from "@/lib/formatGbp";
import { londonDayKey } from "@/lib/londonHour";
import { londonClockInstant, londonWallTimeToUtcMs } from "@/lib/londonWallTime";
import type { StockLine, StockMoveKind } from "@/lib/pubStock";
import { drinksSold, tabTotalPence, tradingNightStart, type SoldDrink, type Tab } from "@/lib/pubTabs";
import { keepsArea } from "@/lib/tableHolds";
import type { TableRequestOutcome } from "@/lib/tableRequests";

const DAY_STARTS_HOUR = 5;
/** The most drinks the day's list names. `drinks.total` counts every drink sold. */
export const DAY_TOP_DRINKS = 5;
/** The most stock lines the day's list names: the ones that moved most. */
export const DAY_STOCK_LINES = 8;
/** The most nights and deals the day names. */
export const DAY_NIGHTS = 5;

/** `day` is the London date the trading day starts on. It runs from `from` up to `to`. */
export type TradingDay = { day: string; from: string; to: string };

/** The trading day that starts at 05:00 on a London date. Null when `day` is not a date. */
export function tradingDayOn(day: string): TradingDay | null {
  const [, year, month, date] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)?.map(Number) ?? [];
  if (year === undefined || month === undefined || date === undefined) return null;
  const next = new Date(Date.UTC(year, month - 1, date + 1));
  if (new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10) !== day) return null;
  // Each edge takes the offset of its own morning, so the day the clocks change is 23 or 25 hours long.
  return {
    day,
    from: new Date(londonWallTimeToUtcMs(year, month, date, DAY_STARTS_HOUR)).toISOString(),
    to: new Date(londonWallTimeToUtcMs(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), DAY_STARTS_HOUR)).toISOString(),
  };
}

/** The trading day that `now` is in. Before 05:00 it is still the day before. */
export function tradingDayAt(now: Date): TradingDay {
  return tradingDayOn(londonDayKey(tradingNightStart(now)))!;
}

/** The day a read asks for: the current one when it names none. Null for a date that is not one, or a day that has not begun. */
export function askedTradingDay(asked: string | null, now: Date): TradingDay | null {
  const today = tradingDayAt(now);
  const day = asked === null ? today : tradingDayOn(asked);
  return day && day.day <= today.day ? day : null;
}

/** A part with no answer. `failed` is a read that failed. Otherwise its table is not there yet. */
export type DayPart<T> = ({ ready: true } & T) | { ready: false; failed: boolean };

/** One thing to act on, as one fact. `id` is the one row it is about when there is exactly one, so the screen can go straight to it. */
export type DayNeed = {
  kind: "table-requests" | "tabs-left-open" | "stock-below-par";
  count: number;
  /** Where the pub acts on it. */
  section: BusinessSection;
  id: string | null;
};

export type DayTabs = {
  /** What the tabs closed in the day took, in whole pence. */
  takingsPence: number;
  closed: number;
  voided: number;
  /** The tabs open now. Null for a day that is over. `earlier` are the ones opened before this trading day began, and `earliestId` is the oldest of them. */
  open: { count: number; pence: number; earlier: number; earliestId: string | null } | null;
  /** Every drink on the closed tabs, and the DAY_TOP_DRINKS most sold. */
  drinks: { total: number; top: SoldDrink[] };
};

/** A stock move as the day's totals need it. */
export type DayStockMove = { lineId: string; kind: StockMoveKind; tenths: number; key: string | null; orderId: string | null };
export type DayStockLine = { name: string; pack: string; soldTenths: number; inTenths: number; wasteTenths: number };
/** Amounts are tenths of a pack, to two decimals. Packs of different products are summed as packs. */
export type DayStock = {
  /** What the tabs poured, less what came off them again. */
  soldTenths: number;
  /** Deliveries booked by hand. */
  deliveredTenths: number;
  wasteTenths: number;
  /** Deliveries that an order brought in. */
  arrivals: { orders: number; tenths: number };
  /** Lines counted in the day. */
  counted: number;
  /** The DAY_STOCK_LINES lines that moved most. */
  lines: DayStockLine[];
  /** Counted lines that hold less than their par now. Null for a day that is over. */
  belowPar: { count: number; id: string | null } | null;
};

/** A table request as the day's totals need it: no name and no contact. */
export type DayTableRow = { date: string; time: string; partySize: number; outcome: TableRequestOutcome | null; areaId?: string | null };
export type DayTables = {
  /** Requests still to come that the pub has not answered. Null for a day that is over. */
  waiting: number | null;
  /** The groups the pub said yes to for this day, and how many of them have an area kept. */
  expected: { groups: number; people: number; held: number };
};

export type DayNight = { kind: "event" | "deal"; title: string; detail: string | null };

export type DayBook = TradingDay & {
  /** True for the trading day that is on now. The facts "as of now" come only with it. */
  today: boolean;
  currency: PriceCurrency;
  tabs: DayPart<DayTabs>;
  stock: DayPart<DayStock>;
  tables: DayPart<DayTables>;
  nights: DayPart<{ nights: DayNight[] }>;
  needs: DayNeed[];
};

const within = (at: string | number | null, { from, to }: TradingDay): boolean =>
  at !== null && new Date(at).toISOString() >= from && new Date(at).toISOString() < to;
/** Two decimals. Adding zero turns a negative zero, which a sum of nothing negated gives, into zero. */
const hundredths = (value: number) => Math.round(value * 100) / 100 + 0;

/** `tabs` are the pub's open tabs and the ones closed or voided in the day. */
export function dayTabs(tabs: readonly Tab[], day: TradingDay, today: boolean): DayTabs {
  const closed = tabs.filter((tab) => tab.status === "closed" && within(tab.closedAt, day));
  const open = tabs.filter((tab) => tab.status === "open");
  const earlier = open.filter((tab) => tab.openedAt < day.from).sort((a, b) => a.openedAt.localeCompare(b.openedAt));
  const drinks = drinksSold(closed);
  return {
    takingsPence: drinks.reduce((sum, drink) => sum + drink.pence, 0),
    closed: closed.length,
    voided: tabs.filter((tab) => tab.status === "void" && within(tab.closedAt, day)).length,
    open: today
      ? { count: open.length, pence: open.reduce((sum, tab) => sum + tabTotalPence(tab.lines), 0), earlier: earlier.length, earliestId: earlier[0]?.id ?? null }
      : null,
    drinks: { total: drinks.reduce((sum, drink) => sum + drink.quantity, 0), top: drinks.slice(0, DAY_TOP_DRINKS) },
  };
}

/** A drink that comes off a tab goes back as a `correction` with a tab's key (migration 0347). It is a sale returned. */
const fromTab = (move: DayStockMove) => move.kind === "sale" || (move.kind === "correction" && move.key?.startsWith("tab:") === true);

/** `lines` are the pub's stock lines now, and `moves` are what they took in the day. */
export function dayStock(lines: readonly StockLine[], moves: readonly DayStockMove[], today: boolean): DayStock {
  const sum = (rows: readonly DayStockMove[]) => rows.reduce((total, move) => total + move.tenths, 0);
  const sold = (rows: readonly DayStockMove[]) => -sum(rows.filter(fromTab));
  const brought = (rows: readonly DayStockMove[]) => sum(rows.filter((move) => move.kind === "delivery"));
  const wasted = (rows: readonly DayStockMove[]) => -sum(rows.filter((move) => move.kind === "waste"));
  const arrived = moves.filter((move) => move.kind === "delivery" && move.orderId !== null);
  const low = lines.filter((line) => line.onHandTenths !== null && line.onHandTenths < line.parTenths);
  const moved = lines.map((line) => {
    const own = moves.filter((move) => move.lineId === line.id);
    return { name: line.name, pack: line.pack, soldTenths: hundredths(sold(own)), inTenths: hundredths(brought(own)), wasteTenths: hundredths(wasted(own)) };
  }).filter((line) => line.soldTenths !== 0 || line.inTenths !== 0 || line.wasteTenths !== 0);
  const size = (line: DayStockLine) => Math.abs(line.soldTenths) + line.inTenths + line.wasteTenths;
  return {
    soldTenths: hundredths(sold(moves)),
    deliveredTenths: hundredths(brought(moves.filter((move) => move.orderId === null))),
    wasteTenths: hundredths(wasted(moves)),
    arrivals: { orders: new Set(arrived.map((move) => move.orderId)).size, tenths: hundredths(sum(arrived)) },
    counted: new Set(moves.filter((move) => move.kind === "count").map((move) => move.lineId)).size,
    lines: moved.sort((a, b) => size(b) - size(a) || a.name.localeCompare(b.name)).slice(0, DAY_STOCK_LINES),
    belowPar: today ? { count: low.length, id: low.length === 1 ? low[0]!.id : null } : null,
  };
}

/** `requests` are the pub's table requests. A request with no usable day and time counts for nothing. */
export function dayTables(requests: readonly DayTableRow[], day: TradingDay, now: Date, today: boolean): DayTables {
  const timed = requests.flatMap((request) => {
    const at = londonClockInstant(request.date, request.time);
    return at === null ? [] : [{ ...request, at }];
  });
  const expected = timed.filter((request) => keepsArea(request.outcome) && within(request.at, day));
  return {
    waiting: today ? timed.filter((request) => request.outcome === null && request.at > now.getTime()).length : null,
    expected: {
      groups: expected.length,
      people: expected.reduce((sum, request) => sum + request.partySize, 0),
      held: expected.filter((request) => Boolean(request.areaId)).length,
    },
  };
}

/**
 * The nights and deals the pub has on for the day: one with this date that we show or showed, and, on the day that
 * is on now, a deal with no date that is showing. An opening is a free table, not a night, and is left out.
 */
export function dayNights(nights: readonly SentNight[], day: TradingDay, today: boolean): DayNight[] {
  return nights.flatMap((night): DayNight[] => {
    if (night.kind === "opening") return [];
    const on = night.onDate === null ? today && night.state === "live" : night.onDate === day.day && (night.state === "live" || night.state === "ended");
    return on ? [{ kind: night.kind, title: night.title, detail: night.detail }] : [];
  }).slice(0, DAY_NIGHTS);
}

/** What needs the pub now, from the parts that answered. Each one is a count of rows the pub can open. */
export function dayNeeds(parts: Pick<DayBook, "tabs" | "stock" | "tables">): DayNeed[] {
  const needs: DayNeed[] = [];
  const { tabs, stock, tables } = parts;
  if (tables.ready && tables.waiting) needs.push({ kind: "table-requests", count: tables.waiting, section: "tonight", id: null });
  if (tabs.ready && tabs.open && tabs.open.earlier > 0) {
    needs.push({ kind: "tabs-left-open", count: tabs.open.earlier, section: "tonight", id: tabs.open.earlier === 1 ? tabs.open.earliestId : null });
  }
  if (stock.ready && stock.belowPar && stock.belowPar.count > 0) {
    needs.push({ kind: "stock-below-par", count: stock.belowPar.count, section: "stock", id: stock.belowPar.id });
  }
  return needs;
}
