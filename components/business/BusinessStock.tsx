"use client";

import { Minus, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import StockList from "@/components/business/StockList";
import { changeStock } from "@/components/business/stockChange";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { formatTenths, orderDrafts, stockLineKey, STOCK_LINES_MAX, STOCK_TENTHS_MAX, type BusinessStock as Stock, type StockLine } from "@/lib/pubStock";
import { discardBody } from "@/lib/responseBody";
import { whatsappShareHref } from "@/lib/shareArtifacts";

import "./stock.css";

/** A count is sent once the tapping pauses, so ten taps are one save. */
const SAVE_AFTER_MS = 500;

/** The pub's stock: count it, see what to order, keep the list. Only the pub's operator ever sees this. */
export default function BusinessStock({ venueId, pubName }: { venueId: string; pubName: string }) {
  const { data, failed, refresh, change, at } = useBusinessRead<Stock>(`/api/business/stock?venueId=${encodeURIComponent(venueId)}`, null);
  // The first read is asked for. So is each read that starts while `reloadAt` is the time of the last one.
  const [reloadAt, setReloadAt] = useState<number | null>(0);
  // A read that nobody asked for fails quietly: a phone often wakes before its signal does, and the screen keeps its
  // list and each count that is not saved yet. A failed read that was asked for says so until a read succeeds.
  const [ended, setEnded] = useState({ at: 0, loud: false });
  if (ended.at !== at) setEnded({ at, loud: failed && (ended.loud || reloadAt === ended.at) });
  const reading = useRef(false);
  useLayoutEffect(() => { reading.current = false; }, [at]);
  useEffect(() => {
    // Another phone may have counted or taken a delivery while this page was out of sight. A count that saves during this read reads again.
    const onShow = () => {
      if (document.hidden) return;
      reading.current = true;
      refresh();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [refresh]);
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
  return (
    <div className="businessStock">
      {reloadAt === at ? <p role="status">Updating stock…</p> : null}
      {data.lines.length > 0 ? (
        <StockCount key={venueId} venueId={venueId} lines={data.lines} onCount={counted} pubName={pubName} refresh={reload} reloading={reloadAt === at}
          onLine={(now) => answered((line) => (line.id === now.id ? now : null))} />
      ) : null}
      <StockList venueId={venueId} stock={data} readAt={at} onChanged={reload} />
    </div>
  );
}

type Pending = { key: string; countTenths: number; failed: boolean };

function StockCount({ venueId, lines, onCount, onLine, pubName, refresh, reloading }: {
  venueId: string; lines: StockLine[]; onCount: (id: string, key: string, countTenths: number, lastMove: number | undefined) => void; onLine: (line: StockLine) => void;
  pubName: string; refresh: () => void; reloading: boolean;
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
    // A count begins on the figure the line shows, and keeps that move until it saves. A read may since have brought
    // another phone's delivery: a tap that named it as seen would save the old figure over it.
    if (unsaved.current.get(line.id)?.key !== key) seen.current.set(line.id, line.lastMove ?? 0);
    setMovedId((held) => (held === line.id ? null : held));
    update(line.id, { key, countTenths: next, failed: false });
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
          return (
            <li key={line.id}>
              <span>{line.name}</span>
              <p>{line.pack} · Par {formatTenths(line.parTenths)}{line.countTenths === null ? " · Not counted" : ""}</p>
              <Stepper label="Full" value={String(Math.floor(count / 10))} fewer={`One fewer ${line.name}`} more={`One more ${line.name}`}
                atFloor={count < 10} onStep={(by) => step(line, by * 10)} />
              <Stepper label="Tenths" value={`.${count % 10}`} fewer={`A tenth less ${line.name}`} more={`A tenth more ${line.name}`}
                atFloor={count === 0 && line.countTenths !== null} onStep={(by) => step(line, by)} />
              {active?.failed ? <p role="alert">That count did not save. <button type="button" className="businessLink" onClick={() => {
                update(line.id, { ...active, failed: false });
                void save(line.id);
              }}>Retry</button></p> : movedId === line.id ? <p role="alert">That count did not save. Tap again.</p> : null}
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
      <h2 id="business-orders">To order</h2>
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
