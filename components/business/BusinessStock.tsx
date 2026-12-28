"use client";

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import StockLineMoves from "@/components/business/StockLineMoves";
import StockList from "@/components/business/StockList";
import StockOrders from "@/components/business/StockOrders";
import StockStepper from "@/components/business/StockStepper";
import { changeStock } from "@/components/business/stockChange";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { useFocusHome } from "@/components/business/useFocusHome";
import { useStockLoop } from "@/components/business/useStockLoop";
import { Button } from "@/components/ui/button";
import { formatTenths, stockLineKey, STOCK_LINES_MAX, STOCK_TENTHS_MAX, type BusinessStock as Stock, type StockLine } from "@/lib/pubStock";
import { discardBody } from "@/lib/responseBody";

import "./stock.css";

/** A count is sent once the tapping pauses, so ten taps are one save. */
const SAVE_AFTER_MS = 500;

/** The pub's stock: count it, see what to order, keep the list. Only the pub's operator ever sees this. */
export default function BusinessStock({ venueId, pubName }: { venueId: string; pubName: string }) {
  return <StockSection key={venueId} venueId={venueId} pubName={pubName} />;
}

function StockSection({ venueId, pubName }: { venueId: string; pubName: string }) {
  const { data, failed, refresh, change, at } = useBusinessRead<Stock>(`/api/business/stock?venueId=${encodeURIComponent(venueId)}`, null);
  // The first read is asked for. So is each read that starts while `reloadAt` is the time of the last one.
  const [reloadAt, setReloadAt] = useState<number | null>(0);
  // A read that nobody asked for fails quietly: a phone often wakes before its signal does, and the screen keeps its
  // list and each count that is not saved yet. A failed read that was asked for says so until a read succeeds.
  const [ended, setEnded] = useState({ at: 0, loud: false });
  if (ended.at !== at) setEnded({ at, loud: failed && (ended.loud || reloadAt === ended.at) });
  const reading = useRef(false);
  useLayoutEffect(() => { reading.current = false; }, [at]);
  // Another phone may have counted or taken a delivery, or a save here has landed. A count that saves during this read reads again.
  const readQuietly = useCallback(() => {
    reading.current = true;
    refresh();
  }, [refresh]);
  const loop = useStockLoop(venueId, readQuietly, change);
  const area = useFocusHome();
  const reload = () => {
    reading.current = true;
    setReloadAt(at);
    refresh();
  };
  if (failed && (!data || ended.loud)) {
    return (
      <div className="businessRetry" role="status">
        <p>We could not load your stock just now.</p>
        <Button shape="pill" type="button" variant="secondary" size="sm" onClick={reload}>Try again</Button>
      </div>
    );
  }
  if (!data) return <p role="status">Loading your stock…</p>;
  if (!data.ready) return <p role="status">Stock is not ready yet.</p>;
  // What a save answered goes on screen first. A read that began before the answer may hold an older figure, so it starts again.
  const answered = (next: (line: StockLine) => StockLine | null) => {
    change((held) => ({ ...held, lines: held.lines.map((line) => next(line) ?? line) }));
    if (reading.current) refresh();
  };
  const counted = (id: string, key: string, countTenths: number, lastMove: number | undefined) => answered((line) => (
    line.id === id && stockLineKey(line.name, line.pack) === key
      ? { ...line, countTenths, onHandTenths: countTenths, countedAt: new Date().toISOString(), lastMove: lastMove ?? line.lastMove } : null));
  const reloading = reloadAt === at;
  const orders = (hold: string | null) => <StockOrders venueId={venueId} lines={data.lines} pubName={pubName} loop={loop} hold={hold} />;
  return (
    <div className="businessStock" ref={area}>
      {reloading ? <p role="status">Updating stock…</p> : null}
      {data.lines.length > 0 ? (
        <StockCount venueId={venueId} lines={data.lines} onCount={counted} refresh={reload} reloading={reloading} orders={orders}
          onLine={(now) => answered((line) => (line.id === now.id ? now : null))}
          around={data.record ? (line, body) => <StockLineMoves venueId={venueId} line={line} loop={loop}>{body}</StockLineMoves> : null} />
      ) : (loop.orders?.orders.length ?? 0) > 0 ? orders(reloading ? "" : null) : null}
      <StockList venueId={venueId} stock={data} onChanged={reload} />
    </div>
  );
}

/** A count that is not saved yet. `from` is what the line held when the count began. */
type Pending = { key: string; countTenths: number; failed: boolean; from: number };

function StockCount({ venueId, lines, onCount, onLine, refresh, reloading, around, orders }: {
  venueId: string; lines: StockLine[]; onCount: (id: string, key: string, countTenths: number, lastMove: number | undefined) => void; onLine: (line: StockLine) => void;
  refresh: () => void; reloading: boolean;
  /** Puts the line's own controls around its count: one word after the name, and what it opens under the count. */
  around: ((line: StockLine, body: ReactNode) => ReactNode) | null;
  /** The orders, under the count. `hold` says why nothing new can be ordered now, and is empty while the list reads again. */
  orders: (hold: string | null) => ReactNode;
}) {
  const waiting = useRef(new Map<string, number>());
  const unsaved = useRef(new Map<string, Pending>());
  const sending = useRef(new Set<string>());
  // The move each line's count began on. A count names it, so the server refuses a count made on an old figure.
  const seen = useRef(new Map<string, number>());
  const [pending, setPending] = useState(new Map<string, Pending>());
  /** The line whose taps were dropped because it moved on another phone. */
  const [movedId, setMovedId] = useState<string | null>(null);
  function update(id: string, value?: Pending) {
    if (value) unsaved.current.set(id, value);
    else unsaved.current.delete(id);
    setPending(new Map(unsaved.current));
  }
  async function save(id: string) {
    window.clearTimeout(waiting.current.get(id));
    waiting.current.delete(id);
    if (sending.current.has(id)) return;
    sending.current.add(id);
    for (let sent = unsaved.current.get(id); sent; sent = unsaved.current.get(id)) {
      const { key, countTenths } = sent;
      const response = await changeStock(venueId, "PATCH", { id, key, countTenths, seen: seen.current.get(id) });
      const answer = response?.ok || response?.status === 409
        ? await response.json().catch(() => null) as { lastMove?: number; details?: { line?: StockLine | null } } | null : null;
      if (response && !response.ok && response.status !== 409) discardBody(response);
      const saved = response?.ok && typeof answer?.lastMove === "number" ? answer.lastMove : undefined;
      // The next tap counts on from this save.
      if (saved !== undefined) seen.current.set(id, saved);
      // The line moved on another phone. Show what it holds now, and drop the taps made on the old figure.
      const now = response?.status === 409 ? answer?.details?.line : null;
      // The line moved, and it holds what this count began on: the move was this phone's own delivery, or it changed
      // nothing. The count stands, so it goes again on the newer move. A line that keeps its newest move is not sent again.
      if (now && (now.onHandTenths ?? now.countTenths ?? 0) === sent.from && now.lastMove > (seen.current.get(id) ?? 0)) {
        seen.current.set(id, now.lastMove);
        continue;
      }
      if (now) {
        seen.current.set(id, now.lastMove);
        window.clearTimeout(waiting.current.get(id));
        waiting.current.delete(id);
        update(id);
        onLine(now);
        setMovedId(id);
        break;
      }
      if (unsaved.current.get(id) !== sent) {
        window.clearTimeout(waiting.current.get(id));
        waiting.current.delete(id);
        continue;
      }
      if (!response?.ok) {
        update(id, { ...sent, failed: true });
        if (response?.status === 400 || response?.status === 409) refresh();
        break;
      }
      onCount(id, key, countTenths, saved);
      update(id);
    }
    sending.current.delete(id);
  }
  function step(line: StockLine, byTenths: number) {
    // A tap counts from what the line holds now, so a delivery since the last count is not lost.
    const next = Math.min(STOCK_TENTHS_MAX, Math.max(0, (line.onHandTenths ?? line.countTenths ?? 0) + byTenths));
    const key = stockLineKey(line.name, line.pack);
    const begun = unsaved.current.get(line.id);
    // A count begins on the figure the line shows, and keeps that move until it saves. A read may since have brought
    // another phone's delivery: a tap that named it as seen would save the old figure over it.
    if (begun?.key !== key) seen.current.set(line.id, line.lastMove ?? 0);
    setMovedId((held) => (held === line.id ? null : held));
    update(line.id, { key, countTenths: next, failed: false, from: begun?.key === key ? begun.from : line.onHandTenths ?? line.countTenths ?? 0 });
    window.clearTimeout(waiting.current.get(line.id));
    waiting.current.set(line.id, window.setTimeout(() => void save(line.id), SAVE_AFTER_MS));
  }

  const conflicted = lines.length > STOCK_LINES_MAX || new Set(lines.map(line => stockLineKey(line.name, line.pack))).size !== lines.length;
  const outstanding = lines.some(line => pending.get(line.id)?.key === stockLineKey(line.name, line.pack));
  return (
    <>
    <section className="businessStockCount" aria-labelledby="business-stock-count">
      <h2 id="business-stock-count">Count</h2>
      <ul>
        {lines.map((saved) => {
          const draft = pending.get(saved.id);
          const active = draft?.key === stockLineKey(saved.name, saved.pack) ? draft : undefined;
          const line = active ? { ...saved, countTenths: active.countTenths, onHandTenths: active.countTenths } : saved;
          const count = line.onHandTenths ?? line.countTenths ?? 0;
          const body = (
            <>
              <p>{line.pack} · Par {formatTenths(line.parTenths)}{line.countTenths === null ? " · Not counted" : ""}</p>
              <StockStepper label="Full" value={String(Math.floor(count / 10))} fewer={`One fewer ${line.name}`} more={`One more ${line.name}`}
                atFloor={count < 10} onStep={(by) => step(line, by * 10)} />
              <StockStepper label="Tenths" value={`.${count % 10}`} fewer={`A tenth less ${line.name}`} more={`A tenth more ${line.name}`}
                atFloor={count === 0 && line.countTenths !== null} onStep={(by) => step(line, by)} />
              {active?.failed ? <p role="alert">That count did not save. <button type="button" className="businessLink" onClick={() => {
                update(line.id, { ...active, failed: false });
                void save(line.id);
              }}>Retry</button></p> : movedId === line.id ? <p role="alert">That count did not save. Tap again.</p> : null}
            </>
          );
          return (
            <li key={line.id} data-home tabIndex={-1}>
              <span>{line.name}</span>
              {around ? around(saved, body) : body}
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
