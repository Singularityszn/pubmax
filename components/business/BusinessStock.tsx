"use client";

import { Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import StockList from "@/components/business/StockList";
import { changeStock } from "@/components/business/stockChange";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { formatTenths, orderDrafts, STOCK_TENTHS_MAX, type BusinessStock as Stock, type StockLine } from "@/lib/pubStock";
import { discardBody } from "@/lib/responseBody";
import { whatsappShareHref } from "@/lib/shareArtifacts";

import "./stock.css";

/** A count is sent once the tapping pauses, so ten taps are one save. */
const SAVE_AFTER_MS = 500;

/** The pub's stock: count it, see what to order, keep the list. Only the pub's operator ever sees this. */
export default function BusinessStock({ venueId, pubName }: { venueId: string; pubName: string }) {
  const { data, at, failed, refresh, change } = useBusinessRead<Stock>(`/api/business/stock?venueId=${encodeURIComponent(venueId)}`, null);
  useEffect(() => {
    // Another phone may have counted or taken a delivery while this page was out of sight.
    const onShow = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [refresh]);
  // A read that fails says so, and offers the read again, with or without an older list on screen.
  const notRead = failed ? (
    <div className="businessRetry" role="status">
      <p>{data ? "We could not load your stock just now. This list may be out of date." : "We could not load your stock just now."}</p>
      <Button shape="pill" type="button" variant="secondary" size="sm" onClick={refresh}>Try again</Button>
    </div>
  ) : null;
  if (!data) return notRead ?? <p role="status">Loading your stock…</p>;
  if (!data.ready) return <p role="status">Stock is not ready yet.</p>;
  const counted = (id: string, countTenths: number) => change((held) => ({
    ...held, lines: held.lines.map((line) => (line.id === id ? { ...line, countTenths, onHandTenths: countTenths, countedAt: new Date().toISOString() } : line)),
  }));
  return (
    <div className="businessStock">
      {notRead}
      {data.lines.length > 0 ? (
        <>
          <StockCount venueId={venueId} lines={data.lines} onCount={counted}
            onLine={(now) => change((held) => ({ ...held, lines: held.lines.map((line) => (line.id === now.id ? now : line)) }))} />
          <StockOrders lines={data.lines} pubName={pubName} />
        </>
      ) : null}
      <StockList venueId={venueId} stock={data} readAt={failed ? null : at} onChanged={refresh} />
    </div>
  );
}

function StockCount({ venueId, lines, onCount, onLine }: {
  venueId: string; lines: StockLine[]; onCount: (id: string, countTenths: number) => void; onLine: (line: StockLine) => void;
}) {
  const waiting = useRef(new Map<string, number>());
  // One save runs for each line. A count made while it runs goes next, so an older save never lands on a newer one.
  const unsaved = useRef(new Map<string, number>());
  const sending = useRef(new Set<string>());
  // The newest move this screen knows for each line. A count names it, so the server refuses a count made on an old figure.
  const seen = useRef(new Map<string, number>());
  const [failedId, setFailedId] = useState<string | null>(null);

  async function save(id: string) {
    if (sending.current.has(id)) return;
    sending.current.add(id);
    for (let sent = unsaved.current.get(id); sent !== undefined; sent = unsaved.current.get(id)) {
      const response = await changeStock(venueId, "PATCH", { id, countTenths: sent, seen: seen.current.get(id) });
      const answer = response?.ok || response?.status === 409
        ? await response.json().catch(() => null) as { lastMove?: number; details?: { line?: StockLine | null } } | null : null;
      if (response && !response.ok && response.status !== 409) discardBody(response);
      setFailedId((held) => (response?.ok ? (held === id ? null : held) : id));
      if (response?.ok) {
        if (typeof answer?.lastMove === "number") seen.current.set(id, answer.lastMove);
        onCount(id, sent);
      }
      // The line moved on another phone. Show what it holds now, and drop the taps made on the old figure.
      const now = response?.status === 409 ? answer?.details?.line : null;
      if (now) {
        seen.current.set(id, now.lastMove);
        unsaved.current.delete(id);
        onLine(now);
      }
      if (unsaved.current.get(id) === sent) unsaved.current.delete(id);
    }
    sending.current.delete(id);
  }
  function step(line: StockLine, byTenths: number) {
    // A tap counts from what the line holds now, so a delivery since the last count is not lost.
    const next = Math.min(STOCK_TENTHS_MAX, Math.max(0, (line.onHandTenths ?? line.countTenths ?? 0) + byTenths));
    seen.current.set(line.id, Math.max(seen.current.get(line.id) ?? 0, line.lastMove ?? 0));
    onCount(line.id, next);
    unsaved.current.set(line.id, next);
    window.clearTimeout(waiting.current.get(line.id));
    waiting.current.set(line.id, window.setTimeout(() => void save(line.id), SAVE_AFTER_MS));
  }

  return (
    <section className="businessStockCount" aria-labelledby="business-stock-count">
      <h2 id="business-stock-count">Count</h2>
      <ul>
        {lines.map((line) => {
          const count = line.onHandTenths ?? line.countTenths ?? 0;
          return (
            <li key={line.id}>
              <span>{line.name}</span>
              <p>{line.pack} · Par {formatTenths(line.parTenths)}{line.countTenths === null ? " · Not counted" : ""}</p>
              <Stepper label="Full" value={String(Math.floor(count / 10))} fewer={`One fewer ${line.name}`} more={`One more ${line.name}`}
                atFloor={count < 10} onStep={(by) => step(line, by * 10)} />
              <Stepper label="Tenths" value={`.${count % 10}`} fewer={`A tenth less ${line.name}`} more={`A tenth more ${line.name}`}
                atFloor={count === 0 && line.countTenths !== null} onStep={(by) => step(line, by)} />
              {failedId === line.id ? <p role="alert">That count did not save. Tap again.</p> : null}
            </li>
          );
        })}
      </ul>
    </section>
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
