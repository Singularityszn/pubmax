"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import StockLineMoves from "@/components/business/StockLineMoves";
import StockList from "@/components/business/StockList";
import StockOrders from "@/components/business/StockOrders";
import StockSetup from "@/components/business/StockSetup";
import StockStepper from "@/components/business/StockStepper";
import { countShown, type LineCount } from "@/components/business/stockCount";
import TillImport from "@/components/business/TillImport";
import { ORDERS_HEADING_ID } from "@/components/business/stockLoop";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { useFocusHome } from "@/components/business/useFocusHome";
import { useStockCounts } from "@/components/business/useStockCounts";
import { useStockLoop } from "@/components/business/useStockLoop";
import { Button } from "@/components/ui/button";
import { formatTenths, stockLineKey, STOCK_LINES_MAX, STOCK_TENTHS_MAX, type BusinessStock as Stock, type StockLine } from "@/lib/pubStock";

import "./stock.css";

/** A request to show one line of the count, or what to order. Each new `turn` is one request. */
export type StockAsk = { id: string | null; turn: number };

/** The pub's stock: count it, see what to order, keep the list. Only the pub's operator ever sees this. */
type StockProps = {
  venueId: string;
  pubName: string;
  ask: StockAsk;
  active?: boolean;
  setup?: { onClose: () => void; onCosts: () => void };
};

export default function BusinessStock(props: StockProps) {
  return <StockSection key={props.venueId} {...props} />;
}

function StockSection({ venueId, pubName, ask, setup, active = true }: StockProps) {
  const { data, failed, refresh, at, began } = useBusinessRead<Stock>(`/api/business/stock?venueId=${encodeURIComponent(venueId)}`, null);
  // A read the person asked for: they changed the list or pressed "Try again". `asked` is true until a read ends.
  // `stale` says that such a read failed and none has worked since, so the list may not show the person's change.
  // The day book sends the person here to act on a figure, and this section stays open behind Tonight through
  // service. That is a read the person asked for too, so the line they land on is not an old one.
  const [own, setOwn] = useState({ endedAt: at, asked: false, stale: false, turn: ask.turn });
  if (own.endedAt !== at) setOwn({ ...own, endedAt: at, asked: false, stale: failed && (own.asked || own.stale) });
  else if (own.turn !== ask.turn) setOwn({ ...own, turn: ask.turn, asked: true });
  // A read that fails keeps the last list, with each count that is not saved and each "Retry".
  const { counts, tap, retry, line: showLine } = useStockCounts(venueId, data?.lines ?? null, began, refresh);
  const lines = useMemo(() => counts.map((count) => count.line), [counts]);
  // Another phone may have counted or taken a delivery, or a save here has landed: the loop reads the stock with the orders.
  const loop = useStockLoop(venueId, refresh, began);
  const area = useFocusHome();
  const { readAgain } = loop;
  const read = useRef(ask.turn);
  useEffect(() => {
    if (read.current === ask.turn) return;
    read.current = ask.turn;
    readAgain();
  }, [ask.turn, readAgain]);
  const reload = () => {
    setOwn((held) => ({ ...held, asked: true }));
    refresh();
  };
  // Only a pub whose list never loaded sees this in place of the screen. A later read that fails keeps the screen:
  // it says so in one line when the person asked for it, and says nothing when they did not.
  if (failed && !data) {
    return (
      <div className="businessRetry" role="status">
        <p>We could not load your stock just now.</p>
        <Button shape="pill" type="button" variant="secondary" onClick={reload}>Try again</Button>
      </div>
    );
  }
  if (!data) return <p role="status">Loading your stock…</p>;
  if (!data.ready) return <p role="status">Stock is not ready yet.</p>;
  const first = lines.length === 0 ? setup : undefined;
  const list = <StockList key="list" venueId={venueId} stock={{ ...data, lines }} onChanged={reload} setup={first} />;
  const reloading = own.asked;
  const till = data.record ? <TillImport venueId={venueId} onSaved={reload} /> : null;
  const orders = (hold: string | null) => <StockOrders active={active} venueId={venueId} lines={lines} stockBegan={began} pubName={pubName} loop={loop} hold={hold} />;
  return (
    <div className="businessStock" ref={area}>
      {setup && <StockSetup lines={lines} ordersReady={loop.orders?.ready} pending={reloading || own.stale || loop.receipts.length > 0 || counts.some((count) => count.draft !== null)} {...setup} />}
      {reloading ? <p role="status" className="businessStockRead">Updating stock…</p> : own.stale ? (
        <div className="businessRetry businessStockRead" role="status">
          <p>We could not load your stock just now.</p>
          <button type="button" className="businessLink" onClick={reload}>Try again</button>
        </div>
      ) : null}
      {first && list}
      {!counts.length && till}
      {counts.length > 0 ? (
        <StockCount till={till} counts={counts} onTap={tap} onRetry={retry} reloading={reloading} orders={orders}
          ask={ask} waiting={reloading || (ask.id === null && loop.orders === null && !loop.ordersFailed)}
          around={data.record ? (line, body) => <StockLineMoves key={stockLineKey(line.name, line.pack)} venueId={venueId} line={line} loop={loop} onLine={showLine}>{body}</StockLineMoves> : null} />
      ) : (loop.orders?.orders.length ?? 0) > 0 ? orders(reloading ? "" : null) : null}
      {!first && list}
    </div>
  );
}

export function StockCount({ till, counts, onTap, onRetry, reloading, around, orders, ask, waiting }: {
  till: ReactNode; counts: LineCount[]; onTap: (id: string, byTenths: number) => void; onRetry: (id: string) => void; reloading: boolean;
  ask: StockAsk;
  active?: boolean;
  /** The read that `ask` asked for is still out, or nobody knows yet what is already ordered. */
  waiting: boolean;
  /** Puts the line's own controls around its count: one word after the name, and what it opens under the count. */
  around: ((line: StockLine, body: ReactNode) => ReactNode) | null;
  /** The orders, under the count. `hold` says why nothing new can be ordered now, and is empty while the list reads again. */
  orders: (hold: string | null) => ReactNode;
}) {
  // A request that came before the count was on screen is still answered. It waits for the read it asked for, so
  // focus lands on the figures as they are now, with "To order" back on screen.
  const section = useRef<HTMLElement>(null);
  const answered = useRef(0);
  useEffect(() => {
    if (answered.current === ask.turn || waiting) return;
    answered.current = ask.turn;
    const place = section.current?.parentElement?.querySelector<HTMLElement>(ask.id ? `[data-line="${ask.id}"]` : `#${ORDERS_HEADING_ID}`) ?? section.current;
    place?.focus();
  });
  const lines = counts.map((count) => count.line);
  const conflicted = lines.length > STOCK_LINES_MAX || new Set(lines.map(line => stockLineKey(line.name, line.pack))).size !== lines.length;
  const outstanding = counts.some((count) => count.draft !== null);
  return (
    <>
    <section className="businessStockCount" aria-labelledby="business-stock-count" ref={section} tabIndex={-1}>
      <h2 id="business-stock-count">Count</h2>
      {till}
      <ul>
        {counts.map((state) => {
          const { line } = state;
          const count = countShown(state);
          const counted = state.draft !== null || line.countTenths !== null;
          const body = (
            <>
              <p>{line.pack} · Par {formatTenths(line.parTenths)}{counted ? "" : " · Not counted"}</p>
              {count > STOCK_TENTHS_MAX ? <p role="status">{formatTenths(count)} packs. You can count up to 999 packs.</p> : <>
              <StockStepper label="Full" value={String(Math.floor(count / 10))} fewer={`One fewer ${line.name}`} more={`One more ${line.name}`}
                atFloor={count < 10} onStep={(by) => onTap(line.id, by * 10)} />
              <StockStepper label="Tenths" value={`.${count % 10}`} fewer={`A tenth less ${line.name}`} more={`A tenth more ${line.name}`}
                atFloor={count === 0 && counted} onStep={(by) => onTap(line.id, by)} />
              </>}
              {state.failed ? <p role="alert">We could not confirm this count. <button type="button" className="businessLink" onClick={() => onRetry(line.id)}>Retry</button></p>
                : state.moved ? <p role="alert">That count did not save. Tap again.</p> : null}
            </>
          );
          return (
            <li key={line.id} id={`stock-count-${line.id}`} data-line={line.id} data-home tabIndex={-1}>
              <span>{line.name}</span>
              {around ? around(line, body) : body}
            </li>
          );
        })}
      </ul>
    </section>
    {orders(reloading ? "" : conflicted ? `Remove duplicate lines or reduce the list to ${STOCK_LINES_MAX} lines before ordering.`
      : outstanding ? "Save all counts before ordering." : null)}
    </>
  );
}
