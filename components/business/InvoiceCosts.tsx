"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { attachPhotos, photoFitMessage } from "@/lib/attachPhotos";
import { authedActionFetch } from "@/lib/authedFetch";
import { currencySymbol, type PriceCurrency } from "@/lib/formatGbp";
import { londonDayKey } from "@/lib/londonHour";
import { packFromWords } from "@/lib/packMaths";
import { chosenPhotoRefusal } from "@/lib/pintDropReceipt";
import { INVOICE_UNREADABLE_LINE, PACK_HINT, readTypedCostPence, type InvoiceProposal } from "@/lib/pubCosts";
import { discardBody } from "@/lib/responseBody";

const NOT_SAVED = "That did not save. Try again.";

type Draft = { id: string; product: string; pack: string; quantity: string; cost: string; unsure: boolean };
type Invoice = { supplier: string; invoiceDate: string; today: string; lines: Draft[] };

const blank = (id: string): Draft => ({ id, product: "", pack: "", quantity: "1", cost: "", unsure: false });

function invoiceFrom(proposals: InvoiceProposal[]): Invoice {
  return {
    supplier: proposals[0]?.supplier ?? "",
    invoiceDate: proposals[0]?.invoiceDate ?? "",
    today: londonDayKey(Date.now()),
    lines: proposals.map(({ id, product, pack, quantity, costPence, unsure }) =>
      ({ id, product, pack, quantity: quantity === null ? "" : String(quantity), cost: (costPence / 100).toFixed(2), unsure })),
  };
}

/** Photograph an invoice, check each line it read, then save. Nothing is saved before that. */
export default function InvoiceCosts({ venueId, currency, onSaved, onSheet, fromSheet, onBackAtLink }: {
  venueId: string; currency: PriceCurrency; onSaved: () => void;
  /** Opens the way in for a whole sheet of costs. */
  onSheet: () => void;
  /** True when the sheet has just closed: a person who closes it is back at the link that opened it. */
  fromSheet: boolean;
  /** Called once focus is back at that link, so it goes there one time only. */
  onBackAtLink: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const sheetLink = useRef<HTMLButtonElement>(null);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!fromSheet) return;
    sheetLink.current?.focus();
    onBackAtLink();
  }, [fromSheet, onBackAtLink]);

  async function read(photo: File | undefined) {
    if (!photo) return;
    const refusal = chosenPhotoRefusal(photo);
    if (refusal) return setError(refusal);
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("venueId", venueId);
      await attachPhotos(form, { photo });
      const response = await authedActionFetch("/api/business/costs/read", { method: "POST", body: form }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { proposals?: InvoiceProposal[] };
      if (!response.ok) setError(errorMessageFrom(body, INVOICE_UNREADABLE_LINE));
      else if (!body.proposals?.length) setError(INVOICE_UNREADABLE_LINE);
      else setInvoice(invoiceFrom(body.proposals));
    } catch (failure) {
      setError(photoFitMessage(failure, INVOICE_UNREADABLE_LINE));
    }
    setBusy(false);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!invoice) return;
    const lines = [];
    for (const [index, line] of invoice.lines.entries()) {
      const costPence = readTypedCostPence(line.cost);
      if (!packFromWords(line.pack)) return setError(`Line ${index + 1}: ${PACK_HINT}`);
      if (costPence === null) return setError(`Line ${index + 1}: type the line total without VAT, like 142.50.`);
      lines.push({ supplier: invoice.supplier, invoiceDate: invoice.invoiceDate, product: line.product, pack: line.pack, quantity: Number(line.quantity), costPence });
    }
    setBusy(true);
    setError(null);
    try {
      const response = await authedActionFetch("/api/business/costs", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ venueId, lines }),
      }, { requiresIdentity: true });
      if (response.ok) {
        discardBody(response);
        setInvoice(null);
        onSaved();
      } else setError(errorMessageFrom(await response.json().catch(() => ({})), NOT_SAVED));
    } catch {
      setError(NOT_SAVED);
    }
    setBusy(false);
  }

  if (!invoice) {
    return (
      <div className="businessInvoiceStart">
        <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="Invoice photo"
          onChange={(event) => { void read(event.target.files?.[0]); event.target.value = ""; }} />
        <Button shape="pill" type="button" variant="secondary" size="large" disabled={busy} onClick={() => picker.current?.click()}>
          {busy ? "Reading your invoice…" : "Photograph an invoice"}
        </Button>
        <button type="button" className="businessLink" disabled={busy} onClick={() => { setError(null); setInvoice({ supplier: "", invoiceDate: "", today: londonDayKey(Date.now()), lines: [blank("typed-1")] }); }}>
          Type a cost
        </button>
        <button type="button" className="businessLink" disabled={busy} ref={sheetLink} onClick={onSheet}>Bring in a sheet</button>
        {error ? <p role="alert">{error}</p> : <p>An AI model reads the photo. We do not keep it.</p>}
      </div>
    );
  }

  const edit = (id: string, patch: Partial<Draft>) =>
    setInvoice({ ...invoice, lines: invoice.lines.map((line) => (line.id === id ? { ...line, ...patch } : line)) });
  const count = invoice.lines.length;
  return (
    <form className="businessInvoice" onSubmit={(event) => void save(event)}>
      <h3>Check each line</h3>
      <label className="businessField">
        Supplier
        <input value={invoice.supplier} onChange={(event) => setInvoice({ ...invoice, supplier: event.target.value })} required maxLength={80} />
      </label>
      <label className="businessField">
        Invoice date
        <input type="date" value={invoice.invoiceDate} max={invoice.today} onChange={(event) => setInvoice({ ...invoice, invoiceDate: event.target.value })} required />
      </label>
      {invoice.lines.map((line, index) => (
        <div key={line.id} className="businessInvoiceLine" role="group" aria-labelledby={`invoice-${line.id}`}>
          <p id={`invoice-${line.id}`}>Line {index + 1}{line.unsure ? <em>, hard to read</em> : null}</p>
          <label className="businessField">
            Product
            <input value={line.product} onChange={(event) => edit(line.id, { product: event.target.value })} required maxLength={120} />
          </label>
          <label className="businessField">
            Pack
            <input value={line.pack} onChange={(event) => edit(line.id, { pack: event.target.value })} required maxLength={40} placeholder="11 gal keg" />
          </label>
          <label className="businessField">
            How many
            <input value={line.quantity} onChange={(event) => edit(line.id, { quantity: event.target.value })} required inputMode="numeric" pattern="[1-9][0-9]{0,2}" />
          </label>
          <label className="businessField">
            Line total without VAT ({currencySymbol(currency)})
            <input value={line.cost} onChange={(event) => edit(line.id, { cost: event.target.value })} required inputMode="decimal" maxLength={10} />
          </label>
          {count > 1 ? (
            <button type="button" className="businessLink" onClick={() => setInvoice({ ...invoice, lines: invoice.lines.filter((row) => row.id !== line.id) })}>
              Leave line {index + 1} out
            </button>
          ) : null}
        </div>
      ))}
      <div className="businessActions">
        <Button shape="pill" type="submit" variant="secondary" size="large" disabled={busy}>{busy ? "Saving…" : count === 1 ? "Save this cost" : `Save ${count} costs`}</Button>
        <button type="button" className="businessLink" disabled={busy} onClick={() => { setError(null); setInvoice(null); }}>Cancel</button>
      </div>
      {error ? <p role="alert">{error}</p> : <p>Nothing is saved until you press Save.</p>}
    </form>
  );
}
