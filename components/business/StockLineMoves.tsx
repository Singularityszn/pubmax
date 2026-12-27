"use client";

import { useEffect, useRef, useState } from "react";

import SaveTrouble from "@/components/business/SaveTrouble";
import { attemptKey, dayWords, isHeld, moveWords, withMove } from "@/components/business/stockLoop";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import type { StockLoop } from "@/components/business/useStockLoop";
import { Button } from "@/components/ui/button";
import type { SupplierOrder } from "@/lib/pubOrders";
import { readTypedTenths, type StockLine, type StockMoveRecord } from "@/lib/pubStock";

import "./stockLoop.css";

type Kind = "delivery" | "waste";
/** The common case is one tap away: one pack in, a tenth lost. */
const START: Record<Kind, string> = { delivery: "1", waste: "0.1" };

/** Under one stock line: add a delivery that came with no order, take off waste, and read the line's record. */
export default function StockLineMoves({ venueId, line, loop }: { venueId: string; line: StockLine; loop: StockLoop }) {
  const [open, setOpen] = useState<Kind | "record" | null>(null);
  const openers = useRef<Partial<Record<Kind | "record", HTMLButtonElement | null>>>({});
  const item = `move:${line.id}`;
  const saving = loop.saves.of(item);
  const held = isHeld(saving);

  async function save(kind: Kind, tenths: number, note: string) {
    // The key is made once here. "Try again" sends this same request.
    const move = { kind, tenths, key: attemptKey(), ...(note.trim() ? { note: note.trim() } : {}) };
    const saved = await loop.saves.start(item, { path: "/api/business/stock", method: "POST", body: { venueId, id: line.id, move } },
      (_, again) => { if (!again) loop.changeStock((stock) => withMove(stock, line.id, kind === "waste" ? -tenths : tenths)); });
    if (saved) setOpen((now) => (now === kind ? null : now));
  }
  const opener = (what: Kind | "record", words: string, label: string) => (
    <button ref={(node) => { openers.current[what] = node; }} type="button" className="businessLink" aria-expanded={open === what}
      aria-label={label} disabled={what !== "record" && held} onClick={() => setOpen((now) => (now === what ? null : what))}>{words}</button>
  );

  return (
    <div className="businessLineMoves">
      <div className="businessLinkRow">
        {opener("delivery", "Add a delivery", `Add a delivery of ${line.name}`)}
        {opener("waste", "Take off waste", `Take off waste from ${line.name}`)}
        {opener("record", "Record", `Record of ${line.name}`)}
      </div>
      <SaveTrouble saving={saving} onAgain={() => void loop.saves.again(item)} onLeave={() => loop.saves.leave(item)} />
      {open === "delivery" || open === "waste" ? (
        <MoveForm key={open} kind={open} name={line.name} busy={saving.out} held={held} onSave={(tenths, note) => void save(open, tenths, note)}
          onCancel={() => { setOpen(null); openers.current[open]?.focus(); }} />
      ) : null}
      {open === "record" ? (
        <>
          <LineRecord venueId={venueId} line={line} orders={loop.orders?.orders ?? []} />
          <button type="button" className="businessLink" aria-label={`Close the record of ${line.name}`}
            onClick={() => { setOpen(null); openers.current.record?.focus(); }}>Close</button>
        </>
      ) : null}
    </div>
  );
}

function MoveForm({ kind, name, busy, held, onSave, onCancel }: {
  kind: Kind; name: string; busy: boolean; held: boolean; onSave: (tenths: number, note: string) => void; onCancel: () => void;
}) {
  const [typed, setTyped] = useState(START[kind]);
  const [note, setNote] = useState("");
  const tenths = readTypedTenths(typed);
  return (
    <form className="businessMoveForm" aria-label={kind === "delivery" ? `A delivery of ${name}` : `Waste from ${name}`}
      onSubmit={(event) => { event.preventDefault(); if (tenths && !held) onSave(tenths, note); }}>
      <label className="businessField">
        {kind === "delivery" ? "Packs that arrived" : "Packs lost"}
        <input value={typed} onChange={(event) => setTyped(event.target.value)} onFocus={(event) => event.target.select()}
          required inputMode="decimal" pattern="[0-9]{1,3}([.,][0-9])?" maxLength={5} autoFocus />
      </label>
      <label className="businessField">
        Note, if you want one
        <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={120} />
      </label>
      {tenths === 0 ? <p role="alert">The least is 0.1.</p> : null}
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

  if (!data) {
    return failed ? (
      <div className="businessRetry" role="status">
        <p>We could not load the record.</p>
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
