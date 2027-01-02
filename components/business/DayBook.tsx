"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";

import DrinksProfit from "@/components/business/DrinksProfit";
import { useBusinessRead, type BusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import type { DayBook as Book, DayNeed, DayStock, DayTabs } from "@/lib/dayBook";
import { formatMoneyPence } from "@/lib/formatGbp";

import "./businessDay.css";

/** Two phones on one bar stay this close. */
const REFRESH_MS = 20_000;
/** A run of taps on a tab asks for the day once, this long after the last one. */
const SETTLE_MS = 2_000;

type DayRead = BusinessRead<{ book: Book }> & { venueId: string };

/**
 * The pub's day, read again on a timer while Tonight is open, when the count of waiting tables moves, and
 * `soon` after a tab changes.
 */
export function useDayBook(venueId: string, shown: boolean, waiting: number): DayRead & { soon: () => void } {
  const read = useBusinessRead<{ book: Book }>(`/api/business/day?venueId=${encodeURIComponent(venueId)}`, REFRESH_MS, false, !shown);
  const { refresh } = read;
  const timer = useRef<number | null>(null);
  const soon = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(refresh, SETTLE_MS);
  }, [refresh]);
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);
  const counted = useRef(waiting);
  useEffect(() => {
    if (counted.current === waiting) return;
    counted.current = waiting;
    refresh();
  }, [waiting, refresh]);
  return { ...read, venueId, soon };
}

const some = (count: number, one: string, many: string) => (count === 1 ? `1 ${one}` : `${count} ${many}`);
const NEEDS: Record<DayNeed["kind"], (count: number) => string> = {
  "table-requests": (count) => some(count, "table request to answer", "table requests to answer"),
  "tabs-left-open": (count) => some(count, "tab left open overnight", "tabs left open overnight"),
  "stock-below-par": (count) => some(count, "stock line under par", "stock lines under par"),
};
const listed = new Intl.ListFormat("en-GB", { type: "conjunction" });
/** Tenths of a pack as packs, to a hundredth: 0.09, 0.5 or 4. */
const packs = (tenths: number) => Math.round(tenths * 10) / 100;
/** What a stock line did in the day, in words. A move too small to show as a figure is left out, and a line with none has no row. */
const stockRows = (stock: DayStock) => stock.lines.map((line) => ({
  name: `${line.name}, ${line.pack}`,
  moves: ([[packs(line.soldTenths), "sold"], [packs(-line.soldTenths), "returned"], [packs(line.inTenths), "in"], [packs(line.wasteTenths), "wasted"]] as const)
    .filter(([figure]) => figure > 0).map(([figure, word]) => `${figure} ${word}`),
})).filter((row) => row.moves.length > 0);
/** The detail of the day: what sold, what stock moved and what is on. Null for each part with nothing to show. */
function detail({ tabs, stock, nights }: Book) {
  const rows = stock.ready ? stockRows(stock) : [];
  return {
    sold: tabs.ready && (tabs.closed > 0 || tabs.voided > 0) ? tabs : null,
    moved: stock.ready && (rows.length > 0 || stock.counted > 0 || stock.arrivals.orders > 0) ? { stock, rows } : null,
    on: nights.ready && nights.nights.length > 0 ? nights.nights : null,
  };
}

/**
 * The pub's day in one look: what the bar took, what is open, who waits, and what needs a person now.
 * A part that did not answer shows no figure, never a zero. THERE IS NO SECTION WITH NOTHING IN IT, as before the
 * tabs and stock tables exist. Only a first read that is slow keeps its place, so the rest of Tonight does not move. Only the pub's operator ever sees this.
 */
export default function DayBook({ read, onGo }: {
  read: DayRead;
  /** Takes the person to where they act on a need. */
  onGo: (need: DayNeed) => void;
}) {
  const book = read.data?.book;
  const day = book ? <Day book={book} onGo={onGo} /> : read.failed ? (
    <div className="businessRetry" role="status">
      <p>We couldn&apos;t load today.</p>
      <Button shape="pill" type="button" variant="secondary" size="sm" onClick={read.refresh}>Try again</Button>
    </div>
  ) : <p className="businessDayWait" role="status">Checking today…</p>;
  if (book && !shows(book)) return null;
  return (
    <section className="businessDay" aria-labelledby="business-day">
      <h2 id="business-day">Today</h2>
      {day}
      {book?.tabs.ready && <DrinksProfit venueId={read.venueId} today={book.day} />}
    </section>
  );
}

/** The parts of the day that failed, in the words of the line that says so. */
const lostParts = ({ tabs, tables, stock, nights }: Book) => [
  tabs.ready || !tabs.failed ? null : "your takings",
  tables.ready || !tables.failed ? null : "your table requests",
  stock.ready || !stock.failed ? null : "your stock",
  nights.ready || !nights.failed ? null : "what is on",
].filter((part): part is string => part !== null);
const tablesWaiting = ({ tables }: Book) => (tables.ready && tables.waiting !== null && tables.waiting > 0 ? tables.waiting : null);
const nothingNeeds = ({ today, tabs, stock, tables, needs }: Book) => needs.length === 0 && today && tabs.ready && stock.ready && tables.ready;
/** True when the day has a figure, a line or a row to show. */
function shows(book: Book): boolean {
  const { sold, moved, on } = detail(book);
  return book.tabs.ready || tablesWaiting(book) !== null || lostParts(book).length > 0 || book.needs.length > 0 || nothingNeeds(book) || Boolean(sold || moved || on);
}

function Day({ book, onGo }: { book: Book; onGo: (need: DayNeed) => void }) {
  const { tabs, needs } = book;
  const money = (pence: number) => formatMoneyPence(pence, book.currency);
  const lost = lostParts(book);
  const waiting = tablesWaiting(book);
  return (
    <>
      {tabs.ready || waiting !== null ? (
        <dl className="businessDayFigures">
          {tabs.ready ? <div><dt>Takings</dt><dd>{money(tabs.takingsPence)}</dd></div> : null}
          {tabs.ready && tabs.open ? (
            <div>
              <dt>Open tabs</dt>
              <dd>{tabs.open.count}{tabs.open.count > 0 ? <small>{money(tabs.open.pence)}</small> : null}</dd>
            </div>
          ) : null}
          {waiting !== null ? <div><dt>Tables waiting</dt><dd>{waiting}</dd></div> : null}
        </dl>
      ) : null}
      {lost.length > 0 ? <p role="status">We couldn&apos;t load {listed.format(lost)}.</p> : null}
      {needs.length > 0 ? (
        <div className="businessDayNeeds">
          <h3 id="business-day-needs">Needs you</h3>
          <ul aria-labelledby="business-day-needs">
            {needs.map((need) => (
              <li key={need.kind}>
                <button type="button" onClick={() => onGo(need)}>
                  <span>{NEEDS[need.kind](need.count)}</span>
                  <ChevronRight size={ICON_SIZE.inline} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : nothingNeeds(book) ? <p className="businessDayNeeds">Nothing needs you.</p> : null}
      <More book={book} money={money} />
    </>
  );
}

/** The detail behind one disclosure: what sold, what stock moved and what is on. A day with none of them has no disclosure. */
function More({ book, money }: { book: Book; money: (pence: number) => string }) {
  const { sold, moved, on } = detail(book);
  if (!sold && !moved && !on) return null;
  return (
    <details className="businessDayMore">
      <summary>More about today</summary>
      {sold ? <Sold tabs={sold} money={money} /> : null}
      {moved ? <Moved stock={moved.stock} rows={moved.rows} /> : null}
      {on ? (
        <section aria-labelledby="business-day-on">
          <h3 id="business-day-on">On today</h3>
          <ul>
            {on.map((night) => <li key={`${night.kind}|${night.title}`}><span>{night.title}</span>{night.detail ? <small>{night.detail}</small> : null}</li>)}
          </ul>
        </section>
      ) : null}
    </details>
  );
}

function Sold({ tabs, money }: { tabs: DayTabs; money: (pence: number) => string }) {
  const { drinks } = tabs;
  return (
    <section aria-labelledby="business-day-drinks">
      <h3 id="business-day-drinks">Drinks sold</h3>
      <p>
        {tabs.closed > 0 ? `${some(drinks.total, "drink", "drinks")} on ${some(tabs.closed, "closed tab", "closed tabs")}. ` : null}
        {tabs.voided > 0 ? `${some(tabs.voided, "tab", "tabs")} voided. ` : null}
        {drinks.top.reduce((sum, drink) => sum + drink.quantity, 0) < drinks.total ? "These sold most." : null}
      </p>
      {drinks.top.length > 0 ? (
        <ol>
          {drinks.top.map((drink) => (
            <li key={drink.field}><strong>{drink.quantity}</strong><span>{drink.field}</span><span>{money(drink.pence)}</span></li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

function Moved({ stock, rows }: { stock: DayStock; rows: ReturnType<typeof stockRows> }) {
  return (
    <section aria-labelledby="business-day-stock">
      <h3 id="business-day-stock">Stock</h3>
      {rows.length > 0 ? (
        <ul className="businessDayStock">
          {rows.map((row) => (
            <li key={row.name}>
              <span>{row.name}</span>
              {row.moves.map((move) => <small key={move}>{move}</small>)}
            </li>
          ))}
        </ul>
      ) : null}
      {stock.counted > 0 || stock.arrivals.orders > 0 ? (
        <p>
          {stock.counted > 0 ? `${some(stock.counted, "line", "lines")} counted. ` : null}
          {stock.arrivals.orders > 0 ? `${some(stock.arrivals.orders, "order", "orders")} arrived.` : null}
        </p>
      ) : null}
    </section>
  );
}
