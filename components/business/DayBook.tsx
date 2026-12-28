"use client";

import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";

import { useBusinessRead, type BusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import type { DayBook as Book, DayNeed, DayStock, DayTabs } from "@/lib/dayBook";
import { formatMoneyPence } from "@/lib/formatGbp";
import { TABLE_REQUESTS_LIVE } from "@/lib/tableRequests";

import "./businessDay.css";

/** Two phones on one bar stay this close. */
const REFRESH_MS = 20_000;
/** A run of taps on a tab asks for the day once, this long after the last one. */
const SETTLE_MS = 2_000;

type DayRead = BusinessRead<{ book: Book }>;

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
  return { ...read, soon };
}

const some = (count: number, one: string, many: string) => (count === 1 ? `1 ${one}` : `${count} ${many}`);
const NEEDS: Record<DayNeed["kind"], (count: number) => string> = {
  "table-requests": (count) => some(count, "table request to answer", "table requests to answer"),
  "tabs-left-open": (count) => some(count, "tab left open overnight", "tabs left open overnight"),
  "stock-below-par": (count) => some(count, "stock line under par", "stock lines under par"),
};
const listed = new Intl.ListFormat("en-GB", { type: "conjunction" });
/** Tenths of a pack as packs: "0.09", "0.5" or "4". */
const packs = (tenths: number) => String(Math.round(tenths * 10) / 100);

/**
 * The pub's day in one look: what the bar took, what is open, who waits, and what needs a person now.
 * A part that did not answer shows no figure, never a zero. Only the pub's operator ever sees this.
 */
export default function DayBook({ read, onGo }: {
  read: DayRead;
  /** Takes the person to where they act on a need. */
  onGo: (need: DayNeed) => void;
}) {
  const book = read.data?.book;
  return (
    <section className="businessDay" aria-labelledby="business-day">
      <h2 id="business-day">Today</h2>
      {book ? <Day book={book} onGo={onGo} /> : read.failed ? (
        <div className="businessRetry" role="status">
          <p>We could not load today just now.</p>
          <Button shape="pill" type="button" variant="secondary" size="sm" onClick={read.refresh}>Try again</Button>
        </div>
      ) : <p role="status">Loading today…</p>}
    </section>
  );
}

function Day({ book, onGo }: { book: Book; onGo: (need: DayNeed) => void }) {
  const { tabs, stock, tables, needs } = book;
  const money = (pence: number) => formatMoneyPence(pence, book.currency);
  const lost = [
    tabs.ready || !tabs.failed ? null : "your takings",
    tables.ready || !tables.failed ? null : "your table requests",
    stock.ready || !stock.failed ? null : "your stock",
  ].filter((part): part is string => part !== null);
  // Until a drinker can ask for a table, a pub with none waiting has no figure to read.
  const waiting = tables.ready && tables.waiting !== null && (TABLE_REQUESTS_LIVE || tables.waiting > 0) ? tables.waiting : null;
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
      {lost.length > 0 ? <p role="status">We could not load {listed.format(lost)} just now.</p> : null}
      {needs.length > 0 ? (
        <div className="businessDayNeeds">
          <h3 id="business-day-needs">Needs you</h3>
          <ul aria-labelledby="business-day-needs">
            {needs.map((need) => (
              <li key={need.kind}>
                <button type="button" onClick={() => onGo(need)}>
                  <span>{NEEDS[need.kind](need.count)}</span>
                  <ChevronRight size={20} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : book.today && tabs.ready && stock.ready && tables.ready ? <p className="businessDayNeeds">Nothing needs you.</p> : null}
      <More book={book} money={money} />
    </>
  );
}

/** The detail behind one disclosure: what sold, what stock moved and what is on. A day with none of them has no disclosure. */
function More({ book, money }: { book: Book; money: (pence: number) => string }) {
  const { tabs, stock, nights } = book;
  const sold = tabs.ready && (tabs.closed > 0 || tabs.voided > 0) ? tabs : null;
  const moved = stock.ready && (stock.lines.length > 0 || stock.counted > 0 || stock.arrivals.orders > 0) ? stock : null;
  const on = nights.ready && nights.nights.length > 0 ? nights.nights : null;
  if (!sold && !moved && !on) return null;
  return (
    <details className="businessDayMore">
      <summary>More about today</summary>
      {sold ? <Sold tabs={sold} money={money} /> : null}
      {moved ? <Moved stock={moved} /> : null}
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

function Moved({ stock }: { stock: DayStock }) {
  return (
    <section aria-labelledby="business-day-stock">
      <h3 id="business-day-stock">Stock</h3>
      {stock.lines.length > 0 ? (
        <ul className="businessDayStock">
          {stock.lines.map((line) => (
            <li key={`${line.name}|${line.pack}`}>
              <span>{line.name}, {line.pack}</span>
              {line.soldTenths > 0 ? <small>{packs(line.soldTenths)} sold</small> : null}
              {line.soldTenths < 0 ? <small>{packs(-line.soldTenths)} returned</small> : null}
              {line.inTenths > 0 ? <small>{packs(line.inTenths)} in</small> : null}
              {line.wasteTenths > 0 ? <small>{packs(line.wasteTenths)} wasted</small> : null}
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
