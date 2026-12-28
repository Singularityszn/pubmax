"use client";

import { useMemo, useState, type ReactNode } from "react";

import StockLineMoves from "@/components/business/StockLineMoves";
import StockList from "@/components/business/StockList";
import StockOrders from "@/components/business/StockOrders";
import StockStepper from "@/components/business/StockStepper";
import { countShown, type LineCount } from "@/components/business/stockCount";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { useFocusHome } from "@/components/business/useFocusHome";
import { useStockCounts } from "@/components/business/useStockCounts";
import { useStockLoop } from "@/components/business/useStockLoop";
import { Button } from "@/components/ui/button";
import { formatTenths, stockLineKey, STOCK_LINES_MAX, STOCK_TENTHS_MAX, type BusinessStock as Stock, type StockLine } from "@/lib/pubStock";

import "./stock.css";

/** The pub's stock: count it, see what to order, keep the list. Only the pub's operator ever sees this. */
export default function BusinessStock({ venueId, pubName }: { venueId: string; pubName: string }) {
  return <StockSection key={venueId} venueId={venueId} pubName={pubName} />;
}

function StockSection({ venueId, pubName }: { venueId: string; pubName: string }) {
  const { data, failed, refresh, at, began } = useBusinessRead<Stock>(`/api/business/stock?venueId=${encodeURIComponent(venueId)}`, null);
  // A read the person asked for: they changed the list or pressed "Try again". `asked` is true until a read ends.
  // `stale` says that such a read failed and none has worked since, so the list may not show the person's change.
  const [own, setOwn] = useState({ endedAt: at, asked: false, stale: false });
  if (own.endedAt !== at) setOwn({ endedAt: at, asked: false, stale: failed && (own.asked || own.stale) });
  // A read that fails keeps the last list, with each count that is not saved and each "Retry".
  const { counts, tap, retry, line: showLine } = useStockCounts(venueId, data?.lines ?? null, began, refresh);
  const lines = useMemo(() => counts.map((count) => count.line), [counts]);
  // Another phone may have counted or taken a delivery, or a save here has landed: the loop reads the stock with the orders.
  const loop = useStockLoop(venueId, refresh, began);
  const area = useFocusHome();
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
  const reloading = own.asked;
  const orders = (hold: string | null) => <StockOrders venueId={venueId} lines={lines} stockBegan={began} pubName={pubName} loop={loop} hold={hold} />;
  return (
    <div className="businessStock" ref={area}>
      {reloading ? <p role="status" className="businessStockRead">Updating stock…</p> : own.stale ? (
        <div className="businessRetry businessStockRead" role="status">
          <p>We could not load your stock just now.</p>
          <button type="button" className="businessLink" onClick={reload}>Try again</button>
        </div>
      ) : null}
      {counts.length > 0 ? (
        <StockCount counts={counts} onTap={tap} onRetry={retry} reloading={reloading} orders={orders}
          around={data.record ? (line, body) => <StockLineMoves key={stockLineKey(line.name, line.pack)} venueId={venueId} line={line} loop={loop} onLine={showLine}>{body}</StockLineMoves> : null} />
      ) : (loop.orders?.orders.length ?? 0) > 0 ? orders(reloading ? "" : null) : null}
      <StockList venueId={venueId} stock={{ ...data, lines }} onChanged={reload} />
    </div>
  );
}

function StockCount({ counts, onTap, onRetry, reloading, around, orders }: {
  counts: LineCount[]; onTap: (id: string, byTenths: number) => void; onRetry: (id: string) => void; reloading: boolean;
  /** Puts the line's own controls around its count: one word after the name, and what it opens under the count. */
  around: ((line: StockLine, body: ReactNode) => ReactNode) | null;
  /** The orders, under the count. `hold` says why nothing new can be ordered now, and is empty while the list reads again. */
  orders: (hold: string | null) => ReactNode;
}) {
  const lines = counts.map((count) => count.line);
  const conflicted = lines.length > STOCK_LINES_MAX || new Set(lines.map(line => stockLineKey(line.name, line.pack))).size !== lines.length;
  const outstanding = counts.some((count) => count.draft !== null);
  return (
    <>
    <section className="businessStockCount" aria-labelledby="business-stock-count">
      <h2 id="business-stock-count">Count</h2>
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
            <li key={line.id} data-home tabIndex={-1}>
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
