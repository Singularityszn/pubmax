"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import SaveTrouble from "@/components/business/SaveTrouble";
import StockStepper from "@/components/business/StockStepper";
import { attemptKey, dayWords, isHeld, moveWords } from "@/components/business/stockLoop";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import type { StockLoop } from "@/components/business/useStockLoop";
import { Button } from "@/components/ui/button";
import type { SupplierOrder } from "@/lib/pubOrders";
import { STOCK_TENTHS_MAX, stockLineKey, type StockLine, type StockMoveRecord } from "@/lib/pubStock";

import "./stockLoop.css";

type Kind = "delivery" | "waste";
/** The common case is one tap away: one pack in, a tenth lost. */
const START: Record<Kind, number> = { delivery: 10, waste: 1 };

/**
 * One stock line's own controls, around its count. A closed line shows one word after its name. Open, it holds
 * a delivery that came with no order, waste, and the line's record.
 */
export default function StockLineMoves({ venueId, line, loop, onLine, children }: {
  venueId: string; line: StockLine; loop: StockLoop;
  /** Takes the line as the server answered it. The screen shows that line and adds nothing itself. */
  onLine: (line: StockLine) => void; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Kind | null>(null);
  const control = useRef<HTMLButtonElement>(null);
  const part = useRef<HTMLDivElement>(null);
  const openers = useRef<Partial<Record<Kind, HTMLButtonElement | null>>>({});
  const item = `move:${line.id}:${stockLineKey(line.name, line.pack)}`;
  const saving = loop.saves.of(item);
  const held = isHeld(saving);
  const partId = `business-line-log-${line.id}`;

  useEffect(() => { if (open) part.current?.focus({ preventScroll: true }); }, [open]);

  async function save(kind: Kind, tenths: number, note: string) {
    // The key is made once here. "Try again" sends this same request.
    const move = { kind, tenths, key: attemptKey(), ...(note.trim() ? { note: note.trim() } : {}) };
    // This runs when the move is saved, also by "Try again". So the form closes then too, and its figures cannot go a second time.
    await loop.saves.start(item, { path: "/api/business/stock", method: "POST", body: { venueId, id: line.id, key: stockLineKey(line.name, line.pack), move } },
      (answer) => {
        const now = (answer as { line?: StockLine | null } | null)?.line;
        if (now) onLine(now);
        setForm((shown) => (shown === kind ? null : shown));
      });
  }
  const close = () => { setOpen(false); setForm(null); control.current?.focus(); };
  const closeForm = (kind: Kind) => { setForm(null); openers.current[kind]?.focus(); };
  const opener = (kind: Kind, words: string, label: string) => (
    <button ref={(node) => { openers.current[kind] = node; }} type="button" className="businessLink" aria-expanded={form === kind}
      aria-label={label} disabled={held} onClick={() => setForm((now) => (now === kind ? null : kind))}>{words}</button>
  );

  return (
    <>
      <button ref={control} type="button" className="businessLink businessLineOpen" aria-expanded={open} aria-controls={open ? partId : undefined}
        aria-label={open ? `Close the log of ${line.name}` : `Log of ${line.name}: a delivery, waste and its record`}
        onClick={() => (open ? close() : setOpen(true))}>{open ? "Close" : "Log"}</button>
      {children}
      <SaveTrouble saving={saving} onAgain={() => void loop.saves.again(item)} onLeave={() => loop.saves.leave(item)} />
      {open ? (
        <div ref={part} id={partId} className="businessLineMoves" role="group" aria-label={`Log of ${line.name}`} data-home tabIndex={-1}
          onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); if (form) closeForm(form); else close(); } }}>
          <div className="businessLinkRow">
            {opener("delivery", "Add a delivery", `Add a delivery of ${line.name}`)}
            {opener("waste", "Take off waste", `Take off waste from ${line.name}`)}
          </div>
          {form ? (
            <MoveForm key={form} kind={form} name={line.name} busy={saving.out} held={held} onSave={(tenths, note) => void save(form, tenths, note)}
              onCancel={() => closeForm(form)} />
          ) : null}
          <LineRecord venueId={venueId} line={line} orders={loop.orders?.orders ?? []} />
        </div>
      ) : null}
    </>
  );
}

function MoveForm({ kind, name, busy, held, onSave, onCancel }: {
  kind: Kind; name: string; busy: boolean; held: boolean; onSave: (tenths: number, note: string) => void; onCancel: () => void;
}) {
  const [tenths, setTenths] = useState(START[kind]);
  const [note, setNote] = useState("");
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.focus({ preventScroll: true }), []);
  const step = (by: number) => setTenths((now) => Math.min(STOCK_TENTHS_MAX, Math.max(1, now + by)));
  const what = kind === "delivery" ? "delivered" : "lost";
  return (
    <form ref={form} className="businessMoveForm" aria-label={kind === "delivery" ? `A delivery of ${name}` : `Waste from ${name}`} tabIndex={-1}
      onSubmit={(event) => { event.preventDefault(); if (!held) onSave(tenths, note); }}>
      <span>{kind === "delivery" ? "Packs that arrived" : "Packs lost"}</span>
      <StockStepper label="Full" value={String(Math.floor(tenths / 10))} fewer={`One fewer ${name} ${what}`} more={`One more ${name} ${what}`}
        atFloor={held || tenths <= 10} atCeiling={held || tenths + 10 > STOCK_TENTHS_MAX} onStep={(by) => step(by * 10)} />
      <StockStepper label="Tenths" value={`.${tenths % 10}`} fewer={`A tenth less ${name} ${what}`} more={`A tenth more ${name} ${what}`}
        atFloor={held || tenths <= 1} atCeiling={held || tenths >= STOCK_TENTHS_MAX} onStep={step} />
      <label className="businessField">
        Note, if you want one
        <input disabled={held} value={note} onChange={(event) => setNote(event.target.value)} maxLength={120} />
      </label>
      <div className="businessActions">
        <Button shape="pill" type="submit" variant="secondary" size="large" disabled={held}>
          {busy ? "Saving…" : kind === "delivery" ? "Add to stock" : "Take off stock"}
        </Button>
        <button type="button" className="businessLink" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** A line's newest entries, newest first. It reads again when the line moves, so an entry made a moment ago is there. */
function LineRecord({ venueId, line, orders }: { venueId: string; line: StockLine; orders: readonly SupplierOrder[] }) {
  const { data, failed, refresh } = useBusinessRead<{ ready: boolean; moves: StockMoveRecord[] }>(
    `/api/business/stock?venueId=${encodeURIComponent(venueId)}&line=${line.id}`, null,
  );
  const read = useRef(line.lastMove);
  useEffect(() => {
    if (read.current === line.lastMove) return;
    read.current = line.lastMove;
    refresh();
  }, [line.lastMove, refresh]);

  if (!data || failed) {
    return failed ? (
      <div className="businessRetry" role="status">
        <p>We couldn&apos;t load the record.</p>
        <Button shape="pill" type="button" variant="secondary" onClick={refresh}>Try again</Button>
      </div>
    ) : <p role="status">Loading the record…</p>;
  }
  if (data.moves.length === 0) return <p>Nothing recorded yet.</p>;
  return (
    <ol className="businessRecord" aria-label={`Record of ${line.name}`}>
      {data.moves.map((move) => (
        <li key={move.id}><time dateTime={move.at}>{dayWords(move.at)}</time><span>{moveWords(move, orders)}</span></li>
      ))}
    </ol>
  );
}
