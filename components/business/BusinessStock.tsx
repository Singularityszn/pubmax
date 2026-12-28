"use client";

import { Minus, Plus } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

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
  const [reloadAt, setReloadAt] = useState<number | null>(null);
  const reading = useRef(false);
  useLayoutEffect(() => { reading.current = false; }, [at]);
  if (failed) {
    return (
      <div className="businessRetry" role="status">
        <p>We could not load your stock just now.</p>
        <Button shape="pill" type="button" variant="secondary" size="sm" onClick={refresh}>Try again</Button>
      </div>
    );
  }
  if (!data) return <p role="status">Loading your stock…</p>;
  if (!data.ready) return <p role="status">Stock is not ready yet.</p>;
  const reload = () => {
    reading.current = true;
    setReloadAt(at);
    refresh();
  };
  const counted = (id: string, key: string, countTenths: number) => {
    if (reading.current) {
      refresh();
      return;
    }
    change((held) => ({
      ...held, lines: held.lines.map((line) => (line.id === id && stockLineKey(line.name, line.pack) === key
        ? { ...line, countTenths, countedAt: new Date().toISOString() } : line)),
    }));
  };
  return (
    <div className="businessStock">
      {reloadAt === at ? <p role="status">Updating stock…</p> : null}
      {data.lines.length > 0 ? (
        <StockCount key={venueId} venueId={venueId} lines={data.lines} onCount={counted} pubName={pubName} refresh={reload} reloading={reloadAt === at} />
      ) : null}
      <StockList venueId={venueId} stock={data} onChanged={reload} />
    </div>
  );
}

type Pending = { key: string; countTenths: number; failed: boolean };

function StockCount({ venueId, lines, onCount, pubName, refresh, reloading }: {
  venueId: string; lines: StockLine[]; onCount: (id: string, key: string, countTenths: number) => void;
  pubName: string; refresh: () => void; reloading: boolean;
}) {
  const waiting = useRef(new Map<string, number>());
  const unsaved = useRef(new Map<string, Pending>());
  const sending = useRef(new Set<string>());
  const [pending, setPending] = useState(new Map<string, Pending>());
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
      const response = await changeStock(venueId, "PATCH", { id, key, countTenths });
      if (response) discardBody(response);
      if (unsaved.current.get(id) !== sent) {
        window.clearTimeout(waiting.current.get(id));
        waiting.current.delete(id);
        continue;
      }
      if (!response?.ok) {
        update(id, { ...sent, failed: true });
        if (response?.status === 400) refresh();
        break;
      }
      onCount(id, key, countTenths);
      update(id);
    }
    sending.current.delete(id);
  }
  function step(line: StockLine, byTenths: number) {
    const next = Math.min(STOCK_TENTHS_MAX, Math.max(0, (line.countTenths ?? 0) + byTenths));
    update(line.id, { key: stockLineKey(line.name, line.pack), countTenths: next, failed: false });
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
          const line = active ? { ...saved, countTenths: active.countTenths } : saved;
          const count = line.countTenths ?? 0;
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
              }}>Retry</button></p> : null}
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
