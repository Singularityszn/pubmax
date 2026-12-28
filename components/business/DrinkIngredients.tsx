"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { SPEC_PARTS_MAX, type CostProduct, type SpecPart } from "@/lib/pubCosts";

type Row = { productKey: string; ml: string };
const BLANK: Row = { productKey: "", ml: "" };

/** What goes into one mixed drink and the measure of each. Save replaces the whole list. */
export default function DrinkIngredients({ field, parts, products, busy, notSaved, onSave, onCancel }: {
  field: string; parts: SpecPart[] | null; products: CostProduct[]; busy: boolean; notSaved: string | null;
  onSave: (parts: SpecPart[] | null) => void; onCancel: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => parts?.map((part) => ({ productKey: part.productKey, ml: String(part.ml) })) ?? [BLANK]);
  const edit = (at: number, change: Partial<Row>) => setRows((held) => held.map((row, index) => (index === at ? { ...row, ...change } : row)));

  return (
    <form className="businessIngredients" aria-label={`Ingredients of ${field}`}
      onSubmit={(event) => { event.preventDefault(); onSave(rows.map((row) => ({ productKey: row.productKey, ml: Number(row.ml.replace(",", ".")) }))); }}>
      {rows.map((row, at) => (
        <div key={at}>
          <label className="businessField">
            Ingredient {at + 1}
            <select disabled={busy} value={products.some((product) => product.key === row.productKey) ? row.productKey : ""} required autoFocus={at === rows.length - 1}
              onChange={(event) => edit(at, { productKey: event.target.value })}>
              <option value="">Choose from your invoices</option>
              {products.filter((product) => product.key === row.productKey || !rows.some((other) => other.productKey === product.key))
                .map((product) => <option key={product.key} value={product.key}>{product.product}, {product.pack}</option>)}
            </select>
          </label>
          <label className="businessField">
            ml (0.1 to 500)
            <input disabled={busy} value={row.ml} onChange={(event) => edit(at, { ml: event.target.value })} required inputMode="decimal" pattern="(0[.,][1-9]|[1-9][0-9]?([.,][0-9])?|[1-4][0-9]{2}([.,][0-9])?|500([.,]0)?)" maxLength={5} />
          </label>
          {rows.length > 1 ? (
            <button disabled={busy} type="button" className="businessLink" aria-label={`Remove ingredient ${at + 1}`}
              onClick={() => setRows((held) => held.filter((_, index) => index !== at))}>Remove</button>
          ) : null}
        </div>
      ))}
      {rows.length < Math.min(SPEC_PARTS_MAX, products.length) ? (
        <button disabled={busy} type="button" className="businessLink" onClick={() => setRows((held) => [...held, BLANK])}>Add an ingredient</button>
      ) : null}
      {notSaved ? <p role="alert">{notSaved}</p> : null}
      <div className="businessActions">
        <Button shape="pill" type="submit" variant="secondary" size="large" disabled={busy}>Save</Button>
        {parts ? <button disabled={busy} type="button" className="businessLink" onClick={() => onSave(null)}>Take the ingredients off</button> : null}
        <button disabled={busy} type="button" className="businessLink" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
