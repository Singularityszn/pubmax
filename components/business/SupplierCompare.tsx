"use client";

import { useState } from "react";

import StockDate from "@/components/business/StockDate";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import { currencyForVenueId, formatMoneyPence } from "@/lib/formatGbp";
import { readTypedCostPence } from "@/lib/pubCosts";
import { cleanOrderSupplier, type SupplierPrice } from "@/lib/pubOrders";
import { stockLineKey, type OrderDraft } from "@/lib/pubStock";

type Quote = { supplier: string; total: number; delivery: number };
type Items = OrderDraft["items"];

function estimate(items: Items, prices: SupplierPrice[]) {
  const suppliers = new Map<string, Map<string, SupplierPrice>>();
  for (const price of prices) {
    const name = price.supplier.trim().toLowerCase();
    const packs = suppliers.get(name) ?? new Map<string, SupplierPrice>();
    packs.set(price.key, price);
    suppliers.set(name, packs);
  }
  return Array.from(suppliers.values()).flatMap((packs) => {
    const matched = items.flatMap((item) => {
      const price = packs.get(stockLineKey(item.name, item.pack));
      return price ? [{ ...price, item, amount: Math.round((price.costPence * item.packs) / price.quantity) }] : [];
    });
    if (!matched.length) return [];
    const total = matched.length === items.length ? matched.reduce((sum, row) => sum + row.amount, 0) : null;
    return [{ supplier: matched[0]!.supplier, total, matched }];
  }).sort((a, b) => (a.total ?? Infinity) - (b.total ?? Infinity));
}

export default function SupplierCompare({ venueId, items, held, onSave, active }: {
  venueId: string; active: boolean; items: Items; held: boolean; onSave: (supplier: string) => void;
}) {
  const { data, failed, refresh } = useBusinessRead<{ prices: SupplierPrice[] }>(
    `/api/business/orders?venueId=${encodeURIComponent(venueId)}&compare=1`, null, false, !active);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const currency = currencyForVenueId(venueId);
  const money = (pence: number) => formatMoneyPence(pence, currency);
  const history = estimate(items, data?.prices ?? []);
  const save = (supplier: string) => (
    <Button type="button" shape="pill" variant="secondary" disabled={held} onClick={() => onSave(supplier)}>
      Save order for {supplier}
    </Button>
  );
  function add(form: FormData) {
    const supplier = cleanOrderSupplier(form.get("supplier"));
    const amounts = items.map(({ id }) => readTypedCostPence(String(form.get(id))));
    const fee = String(form.get("delivery")).trim();
    const delivery = /^0([.,]00?)?$/.test(fee) ? 0 : readTypedCostPence(fee);
    if (!supplier || amounts.includes(null) || delivery === null) {
      setError("Add a supplier, a price for every pack and the delivery charge. Use 0 for free delivery.");
      return;
    }
    const total = items.reduce((sum, item, i) => sum + amounts[i]! * item.packs, delivery);
    setQuotes((list) => [...list.filter((row) => row.supplier.toLowerCase() !== supplier.toLowerCase()),
      { supplier, total, delivery }].sort((a, b) => a.total - b.total));
    setAdding(false);
  }
  return (
    <div className="supplierCompare">
      <p>Last invoices for these exact packs, before VAT and delivery. Check today’s price with the supplier.</p>
      {failed ? <p role="alert">We couldn’t read your invoices. <button type="button" className="businessLink" onClick={refresh}>Try again</button></p>
        : !data ? <p role="status">Reading invoices…</p>
          : !history.length ? <p>No matching invoices yet.</p> : history.map(({ supplier, total, matched }) => (
            <div key={supplier}>
              <strong>{supplier} · {total === null ? `${matched.length} of ${items.length} lines priced` : money(total)}</strong>
              {matched.map(({ item, invoiceDate, amount }) =>
                <p key={item.id}>{item.packs} × {item.name}, {item.pack} · {money(amount)} · <StockDate day={invoiceDate} /></p>)}
              {total !== null ? save(supplier) : null}
            </div>
          ))}
      {!failed && data && <button type="button" className="businessLink" onClick={refresh}>Refresh invoice prices</button>}
      {quotes.length > 0 && <>
        <h3>Quotes with delivery, before VAT</h3>
        {quotes.map(({ supplier, total, delivery }) => (
          <div key={supplier}>
            <strong>{supplier} · {money(total)}</strong>
            <p>Includes {money(delivery)} delivery.</p>
            {save(supplier)}
          </div>
        ))}
      </>}
      {adding ? (
        <form onSubmit={(event) => { event.preventDefault(); add(new FormData(event.currentTarget)); }}>
          <p>Use prices before VAT in {currency}. Quotes stay here until you leave. Only the supplier and packs go on the order.</p>
          <label className="businessField">Supplier<input name="supplier" maxLength={80} required /></label>
          {items.map((item) => (
            <label key={item.id} className="businessField">{item.name} · price for one {item.pack}
              <input name={item.id} inputMode="decimal" required pattern="[0-9]+([.,][0-9]{1,2})?" />
            </label>
          ))}
          <label className="businessField">Delivery<input name="delivery" inputMode="decimal" required pattern="[0-9]+([.,][0-9]{1,2})?" /></label>
          {error && <p role="alert">{error}</p>}
          <div className="businessActions">
            <Button type="submit" shape="pill" variant="secondary">Compare quote</Button>
            <button type="button" className="businessLink" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </form>
      ) : <button type="button" className="businessLink" onClick={() => { setError(""); setAdding(true); }}>Add a quote</button>}
    </div>
  );
}
