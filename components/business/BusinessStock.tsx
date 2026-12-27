"use client";

import { Minus, Plus } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import StockLineMoves from "@/components/business/StockLineMoves";
import StockList from "@/components/business/StockList";
import StockOrders from "@/components/business/StockOrders";
import { changeStock } from "@/components/business/stockChange";
import type { SaveGate } from "@/components/business/stockLoop";
import { useFocusHome } from "@/components/business/useFocusHome";
import { useStockLoop } from "@/components/business/useStockLoop";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { formatTenths, STOCK_TENTHS_MAX, type StockLine } from "@/lib/pubStock";
import { discardBody } from "@/lib/responseBody";

import "./stock.css";

/** A count is sent once the tapping pauses, so ten taps are one save. */
const SAVE_AFTER_MS = 500;

/** The pub's stock: count it, see what to order, keep the list. Only the pub's operator ever sees this. */
export default function BusinessStock({ venueId, pubName }: { venueId: string; pubName: string }) {
  return <StockSection key={venueId} venueId={venueId} pubName={pubName} />;
}

function StockSection({ venueId, pubName }: { venueId: string; pubName: string }) {
  const loop = useStockLoop(venueId);
  const area = useFocusHome();
  const { stock: data, failed, changeStock: change } = loop;
  if (failed && !data) {
    return (
      <div className="businessRetry" role="status">
        <p>We could not load your stock just now.</p>
        <Button shape="pill" type="button" variant="secondary" size="sm" onClick={() => void loop.read()}>Try again</Button>
      </div>
    );
  }
  if (!data) return <p role="status">Loading your stock…</p>;
  if (!data.ready) return <p role="status">Stock is not ready yet.</p>;
  const counted = (id: string, countTenths: number, lastMove?: number) => change((held) => ({
    ...held, lines: held.lines.map((line) => (line.id === id
      ? { ...line, countTenths, onHandTenths: countTenths, countedAt: new Date().toISOString(), lastMove: lastMove ?? line.lastMove } : line)),
  }));
  return (
    <div className="businessStock" ref={area}>
      {data.lines.length > 0 ? (
        <StockCount venueId={venueId} lines={data.lines} gate={loop.gate} onCount={counted}
          onLine={(now) => change((held) => ({ ...held, lines: held.lines.map((line) => (line.id === now.id ? now : line)) }))}
          under={data.record ? (line) => <StockLineMoves venueId={venueId} line={line} loop={loop} /> : null} />
      ) : null}
      {data.lines.length > 0 || (loop.orders?.orders.length ?? 0) > 0 ? <StockOrders venueId={venueId} lines={data.lines} pubName={pubName} loop={loop} /> : null}
      <StockList venueId={venueId} stock={data} onChanged={() => void loop.read()} />
    </div>
  );
}

function StockCount({ venueId, lines, gate, onCount, onLine, under }: {
  venueId: string; lines: StockLine[]; gate: SaveGate; onCount: (id: string, countTenths: number, lastMove?: number) => void;
  onLine: (line: StockLine) => void; under: ((line: StockLine) => ReactNode) | null;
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
        onCount(id, sent, typeof answer?.lastMove === "number" ? answer.lastMove : undefined);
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
    gate.free(`count:${id}`);
  }
  function step(line: StockLine, byTenths: number) {
    // A tap counts from what the line holds now, so a delivery since the last count is not lost.
    const next = Math.min(STOCK_TENTHS_MAX, Math.max(0, (line.onHandTenths ?? line.countTenths ?? 0) + byTenths));
    seen.current.set(line.id, Math.max(seen.current.get(line.id) ?? 0, line.lastMove ?? 0));
    onCount(line.id, next);
    unsaved.current.set(line.id, next);
    // No read lands on the taps: it would put the old figure back.
    gate.hold(`count:${line.id}`);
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
            <li key={line.id} data-home tabIndex={-1}>
              <span>{line.name}</span>
              <p>{line.pack} · Par {formatTenths(line.parTenths)}{line.countTenths === null ? " · Not counted" : ""}</p>
              <Stepper label="Full" value={String(Math.floor(count / 10))} fewer={`One fewer ${line.name}`} more={`One more ${line.name}`}
                atFloor={count < 10} onStep={(by) => step(line, by * 10)} />
              <Stepper label="Tenths" value={`.${count % 10}`} fewer={`A tenth less ${line.name}`} more={`A tenth more ${line.name}`}
                atFloor={count === 0 && line.countTenths !== null} onStep={(by) => step(line, by)} />
              {failedId === line.id ? <p role="alert">That count did not save. Tap again.</p> : null}
              {under?.(line)}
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
