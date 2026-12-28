"use client";

import { Minus, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import StockList from "@/components/business/StockList";
import { countShown, type LineCount } from "@/components/business/stockCount";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { useStockCounts } from "@/components/business/useStockCounts";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { formatTenths, orderDrafts, stockLineKey, STOCK_LINES_MAX, STOCK_TENTHS_MAX, type BusinessStock as Stock, type StockLine } from "@/lib/pubStock";
import { whatsappShareHref } from "@/lib/shareArtifacts";

import "./stock.css";

/** A request to show one line of the count, or what to order. Each new `turn` is one request. */
export type StockAsk = { id: string | null; turn: number };

/** The pub's stock: count it, see what to order, keep the list. Only the pub's operator ever sees this. */
export default function BusinessStock({ venueId, pubName, ask }: {
  venueId: string;
  pubName: string;
  /** The day book sends the person to a line, or to what to order. */
  ask: StockAsk;
}) {
  return <StockSection key={venueId} venueId={venueId} pubName={pubName} ask={ask} />;
}

function StockSection({ venueId, pubName, ask }: { venueId: string; pubName: string; ask: StockAsk }) {
  const { data, failed, refresh, at, began } = useBusinessRead<Stock>(`/api/business/stock?venueId=${encodeURIComponent(venueId)}`, null);
  // A read the person asked for: they changed the list or pressed "Try again". `asked` is true until a read ends.
  // `stale` says that such a read failed and none has worked since, so the list may not show the person's change.
  // The day book sends the person here to act on a figure, and this section stays open behind Tonight through
  // service. That is a read the person asked for too, so the line they land on is not an old one.
  const [own, setOwn] = useState({ endedAt: at, asked: false, stale: false, turn: ask.turn });
  if (own.endedAt !== at) setOwn({ ...own, endedAt: at, asked: false, stale: failed && (own.asked || own.stale) });
  else if (own.turn !== ask.turn) setOwn({ ...own, turn: ask.turn, asked: true });
  const read = useRef(ask.turn);
  useEffect(() => {
    if (read.current === ask.turn) return;
    read.current = ask.turn;
    refresh();
  }, [ask.turn, refresh]);
  // A read that fails keeps the last list, with each count that is not saved and each "Retry".
  const { counts, tap, retry } = useStockCounts(venueId, data?.lines ?? null, began, refresh);
  const lines = useMemo(() => counts.map((count) => count.line), [counts]);
  useEffect(() => {
    // Another phone may have counted or taken a delivery while this page was out of sight.
    const onShow = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [refresh]);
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
  return (
    <div className="businessStock">
      {reloading ? <p role="status" className="businessStockRead">Updating stock…</p> : own.stale ? (
        <div className="businessRetry businessStockRead" role="status">
          <p>We could not load your stock just now.</p>
          <button type="button" className="businessLink" onClick={reload}>Try again</button>
        </div>
      ) : null}
      {counts.length > 0 ? <StockCount counts={counts} onTap={tap} onRetry={retry} pubName={pubName} reloading={reloading} ask={ask} /> : null}
      <StockList venueId={venueId} stock={{ ...data, lines }} onChanged={reload} />
    </div>
  );
}

function StockCount({ counts, onTap, onRetry, pubName, reloading, ask }: {
  counts: LineCount[]; onTap: (id: string, byTenths: number) => void; onRetry: (id: string) => void; pubName: string; reloading: boolean; ask: StockAsk;
}) {
  // A request that came before the count was on screen is still answered. It waits for the read it asked for, so
  // focus lands on the figures as they are now, with "To order" back on screen.
  const section = useRef<HTMLElement>(null);
  const answered = useRef(0);
  useEffect(() => {
    if (answered.current === ask.turn || reloading) return;
    answered.current = ask.turn;
    const place = section.current?.parentElement?.querySelector<HTMLElement>(ask.id ? `[data-line="${ask.id}"]` : "#business-orders") ?? section.current;
    place?.focus();
  });
  const lines = counts.map((count) => count.line);
  const conflicted = lines.length > STOCK_LINES_MAX || new Set(lines.map(line => stockLineKey(line.name, line.pack))).size !== lines.length;
  const outstanding = counts.some((count) => count.draft !== null);
  return (
    <>
    <section className="businessStockCount" aria-labelledby="business-stock-count" ref={section} tabIndex={-1}>
      <h2 id="business-stock-count">Count</h2>
      <ul>
        {counts.map((state) => {
          const { line } = state;
          const count = countShown(state);
          const counted = state.draft !== null || line.countTenths !== null;
          return (
            <li key={line.id} data-line={line.id} tabIndex={-1}>
              <span>{line.name}</span>
              <p>{line.pack} · Par {formatTenths(line.parTenths)}{counted ? "" : " · Not counted"}</p>
              {count > STOCK_TENTHS_MAX ? <p role="status">{formatTenths(count)} packs. You can count up to 999 packs.</p> : <>
              <Stepper label="Full" value={String(Math.floor(count / 10))} fewer={`One fewer ${line.name}`} more={`One more ${line.name}`}
                atFloor={count < 10} onStep={(by) => onTap(line.id, by * 10)} />
              <Stepper label="Tenths" value={`.${count % 10}`} fewer={`A tenth less ${line.name}`} more={`A tenth more ${line.name}`}
                atFloor={count === 0 && counted} onStep={(by) => onTap(line.id, by)} />
              </>}
              {state.failed ? <p role="alert">We could not confirm this count. <button type="button" className="businessLink" onClick={() => onRetry(line.id)}>Retry</button></p>
                : state.moved ? <p role="alert">That count did not save. Tap again.</p> : null}
            </li>
          );
        })}
      </ul>
    </section>
    {reloading ? null : conflicted ? <p role="status">Remove duplicate lines or reduce the list to {STOCK_LINES_MAX} lines before ordering.</p>
      : outstanding ? <p role="status">Save all counts before ordering.</p> : <StockOrders lines={lines} pubName={pubName} />}
    </>
  );
}

function Stepper({ label, value, fewer, more, atFloor, onStep }: {
  label: string; value: string; fewer: string; more: string; atFloor: boolean; onStep: (by: 1 | -1) => void;
}) {
  return (
    <div className="businessStepper">
      <span>{label}</span>
      <IconButton type="button" size="large" aria-label={fewer} disabled={atFloor} onClick={() => onStep(-1)}><Minus size={22} aria-hidden="true" /></IconButton>
      <output aria-live="polite">{value}</output>
      <IconButton type="button" size="large" aria-label={more} onClick={() => onStep(1)}><Plus size={22} aria-hidden="true" /></IconButton>
    </div>
  );
}

function StockOrders({ lines, pubName }: { lines: StockLine[]; pubName: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  const drafts = orderDrafts(lines, pubName);
  const uncounted = lines.filter((line) => line.countTenths === null).length;

  return (
    <section className="businessOrders" aria-labelledby="business-orders">
      <h2 id="business-orders" tabIndex={-1}>To order</h2>
      {uncounted === lines.length ? <p>Count your stock and we list what to order.</p>
        : uncounted > 0 ? <p>{uncounted === 1 ? "1 line is" : `${uncounted} lines are`} not counted yet.</p>
          : drafts.length === 0 ? <p>Nothing is under par.</p> : null}
      {drafts.map((draft) => {
        const to = draft.supplier ?? "From your landlord";
        return (
          <article key={draft.supplier ?? ""} aria-label={to}>
            <h3>{to}</h3>
            <ul>
              {draft.items.map((item) => <li key={item.id}><strong>{item.packs}</strong><span>{item.name}, {item.pack}</span></li>)}
            </ul>
            <div className="businessOrderSend">
              <a className="businessLink" href={whatsappShareHref(draft.message)} target="_blank" rel="noopener noreferrer">WhatsApp</a>
              <a className="businessLink" href={`mailto:?subject=${encodeURIComponent(`Order from ${pubName}`)}&body=${encodeURIComponent(draft.message)}`}>Email</a>
              <button type="button" className="businessLink" onClick={() => {
                void navigator.clipboard.writeText(draft.message).then(() => setCopied(to), () => setCopied(null));
              }}>{copied === to ? "Copied" : "Copy"}</button>
            </div>
          </article>
        );
      })}
      {drafts.length > 0 ? <p>You send each order. We never place an order, contact a supplier or handle money.</p> : null}
    </section>
  );
}
