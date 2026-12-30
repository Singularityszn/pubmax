"use client";

import { useEffect, useRef, useState } from "react";

import ListDownload from "@/components/business/ListDownload";
import { changeStock } from "@/components/business/stockChange";
import { lazyPanel } from "@/components/map/lazyPanel";
import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { formatTenths, readTypedTenths, stockLineKey, type BusinessStock, type StockLine } from "@/lib/pubStock";
import { discardBody } from "@/lib/responseBody";

const StockSheet = lazyPanel(() => import("@/components/business/StockSheet"), (props, retry) => (
  <div className="businessActions">
    <p role="alert">Your sheet did not load.</p>
    <button type="button" className="businessLink" onClick={retry}>Try again</button>
    <button type="button" className="businessLink" onClick={() => props.onClose(false)}>Cancel</button>
  </div>
), <p role="status">Opening your sheet…</p>);

const TEMPLATE = "Item,Supplier,Pack,Par,In stock\r\n";

const NOT_SAVED = "That did not save. Try again.";

export default function StockList({ venueId, stock, onChanged, setup }: {
  venueId: string; stock: BusinessStock; onChanged: () => void; setup?: { onCosts: () => void };
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bringIn = useRef<HTMLButtonElement>(null);
  const sheetWasOpen = useRef(false);

  // A person who closes the sheet is back at the button that opened it.
  useEffect(() => {
    if (open === "sheet") sheetWasOpen.current = true;
    else if (sheetWasOpen.current) {
      sheetWasOpen.current = false;
      bringIn.current?.focus();
    }
  }, [open]);

  /** True when the change saved. */
  async function send(method: "POST" | "PATCH" | "DELETE", body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    const response = await changeStock(venueId, method, body);
    if (response?.ok) {
      discardBody(response);
      setOpen(null);
      onChanged();
    } else setError(response ? errorMessageFrom(await response.json().catch(() => ({})), NOT_SAVED) : NOT_SAVED);
    setBusy(false);
    return Boolean(response?.ok);
  }

  /** Another operator may have counted a line since this list loaded. Always confirm removal. */
  async function remove(line: StockLine): Promise<boolean> {
    if (!window.confirm(`Remove ${line.name}? Its counts, deliveries, waste and sales go too. Cancel to keep it.`)) return false;
    return send("DELETE", { id: line.id });
  }

  const form = (line: StockLine | null) => (
    <StockLineForm line={line} busy={busy} error={error} onCancel={() => { setError(null); setOpen(null); }}
      onSave={(typed) => send(line ? "PATCH" : "POST", line ? { id: line.id, line: typed } : { line: typed })}
      onRemove={line ? () => remove(line) : null} />
  );
  const openSheet = () => { setError(null); setOpen("sheet"); };
  return (
    <section className="businessStockList" aria-label={setup ? "Your stock list" : undefined} aria-labelledby={setup ? undefined : "business-stock-list"}>
      {!setup && <h2 id="business-stock-list">Your stock list</h2>}
      {!setup && stock.lines.length === 0 ? <p>Paste cells from Excel, choose a CSV file or add a line by hand. You’ll see each line before you save.</p> : null}
      {setup && open && <p>Par is how many packs you want to keep.</p>}
      {stock.lines.length > 0 ? (
        <ul>
          {stock.lines.map((line) => (open === line.id ? <li key={line.id}>{form(line)}</li> : (
            <li key={line.id}>
              <span>{line.name}</span>
              <button type="button" className="businessLink" aria-label={`Change ${line.name}`} disabled={busy || open === "sheet"}
                onClick={() => { setError(null); setOpen(line.id); }}>Change</button>
              <p>{line.supplier} · {line.pack} · Par {formatTenths(line.parTenths)}{line.tied ? " · From your landlord" : ""}</p>
            </li>
          )))}
        </ul>
      ) : null}
      {setup && open === null && (
        <Button ref={bringIn} type="button" shape="pill" size="large" disabled={busy} onClick={openSheet}>
          Import stock list
        </Button>
      )}
      {open === "new" ? form(null) : open === "sheet" ? (
        <StockSheet venueId={venueId} onClose={(listMayHaveChanged) => {
          setOpen(null);
          if (listMayHaveChanged) onChanged();
        }} />
      ) : (
        <div className="businessStockStart">
          {stock.fromInvoices > 0 ? (
            <Button shape="pill" type="button" variant="secondary" size="large" disabled={busy} onClick={() => void send("POST", { fromInvoices: true })}>
              Add {stock.fromInvoices} from your invoices
            </Button>
          ) : null}
          <button type="button" className="businessLink" disabled={busy} onClick={() => { setError(null); setOpen("new"); }}>Add a line</button>
          {setup ? (
            <>
              <a className="businessLink" download="pub-stock.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}>Blank CSV</a>
              <button type="button" className="businessLink" onClick={setup.onCosts}>Supplier costs in Prices</button>
            </>
          ) : (
            <button ref={bringIn} type="button" className="businessLink" disabled={busy} onClick={openSheet}>Bring in your list</button>
          )}
          {stock.lines.length > 0 || stock.fromInvoices > 0 ? <ListDownload venueId={venueId} /> : null}
          {error && open === null ? <p role="alert">{error}</p> : null}
        </div>
      )}
    </section>
  );
}

function StockLineForm({ line, busy, error, onSave, onRemove, onCancel }: {
  line: StockLine | null; busy: boolean; error: string | null;
  onSave: (line: Record<string, unknown>) => Promise<boolean>; onRemove: (() => Promise<boolean>) | null; onCancel: () => void;
}) {
  const [name, setName] = useState(line?.name ?? "");
  const [supplier, setSupplier] = useState(line?.supplier ?? "");
  const [pack, setPack] = useState(line?.pack ?? "");
  const [par, setPar] = useState(line ? formatTenths(line.parTenths) : "1");
  const [tied, setTied] = useState(line?.tied ?? false);
  const parTenths = readTypedTenths(par);
  return (
    <form className="businessStockForm" onSubmit={(event) => { event.preventDefault(); if (!parTenths) return;
      if (line && stockLineKey(line.name, line.pack) !== stockLineKey(name.trim(), pack.trim())
        && !window.confirm(`Change ${line.name}? This clears its counts, deliveries, waste and sales. Cancel to keep them.`)) return;
      void onSave({ name, supplier, pack, parTenths, tied }); }}>
      <label className="businessField">
        Name
        <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} autoFocus />
      </label>
      <label className="businessField">
        Supplier
        <input value={supplier} onChange={(event) => setSupplier(event.target.value)} required maxLength={80} />
      </label>
      <label className="businessField">
        Pack
        <input value={pack} onChange={(event) => setPack(event.target.value)} required maxLength={40} placeholder="11 gal keg" />
      </label>
      <label className="businessField">
        Par, in packs
        <input value={par} onChange={(event) => setPar(event.target.value)} required inputMode="decimal" pattern="[0-9]{1,3}([.,][0-9])?" maxLength={5} />
      </label>
      <label className="businessStockTied">
        <input type="checkbox" checked={tied} onChange={(event) => setTied(event.target.checked)} />
        I must buy this from my landlord
      </label>
      {error ? <p role="alert">{error}</p> : parTenths === 0 ? <p role="alert">Par is at least 0.1.</p> : null}
      <div className="businessActions">
        <Button shape="pill" type="submit" variant="secondary" size="large" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
        {onRemove ? <button type="button" className="businessLink" disabled={busy} onClick={() => void onRemove()}>Remove</button> : null}
        <button type="button" className="businessLink" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
