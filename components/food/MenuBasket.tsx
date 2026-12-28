"use client";

import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { type Drink } from "@/lib/drinks";
import type { FoodItem } from "@/lib/food";
import { venueMenuNote } from "@/lib/menuTerms";
import { menuBasketItems, menuBasketSubtotalPence } from "@/lib/menuBasket";
import type { PriceCurrency } from "@/lib/formatGbp";

import "./menuBasket.css";

const money = (pence: number, currency: PriceCurrency) => new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(pence / 100);

export default function MenuBasket({ venueId, food, drinks, currency = "GBP" }: { venueId: string; food: readonly FoodItem[]; drinks: readonly Drink[]; currency?: PriceCurrency }) {
  const labelId = useId();
  const menuNote = venueMenuNote(venueId);
  const [quantities, setQuantities] = useState<Record<string, number | "">>({});
  const rows = menuBasketItems(venueId, food, drinks);
  const selected = rows.filter((item) => {
    const quantity = quantities[item.id] ?? 0;
    return quantity === "" || quantity > 0;
  });
  const pending = selected.some((item) => quantities[item.id] === "");
  const subtotal = pending ? null : menuBasketSubtotalPence(rows, Object.fromEntries(Object.entries(quantities).map(([id, quantity]) => [id, Number(quantity)])));
  if (!rows.length) return null;
  const drinksOnly = rows.every((item) => item.kind === "drink");
  return (
    <details className="menuBasket">
      <summary>{drinksOnly ? "Add up drinks" : "Add up food and drinks"}</summary>
      <div className="menuBasketBody">
        <p id={labelId}>Choose your items and quantities.</p>
        <label className="menuBasketAdd">
          Add an item
          <select aria-label="Add an item" value="" onChange={(event) => {
            const id = event.target.value;
            if (rows.some((item) => item.id === id)) setQuantities((old) => ({ ...old, [id]: Math.min(100, (old[id] || 0) + 1) }));
          }}>
            <option value="">{drinksOnly ? "Choose a drink" : "Choose food or a drink"}</option>
            {(["food", "drink"] as const).map((kind) => <optgroup key={kind} label={kind === "food" ? "Food" : "Drinks"}>
              {rows.filter((item) => item.kind === kind).map((item) => <option key={item.id} value={item.id}>
                {item.name}{item.serving ? ` (${item.serving})` : ""} · {item.unitPence === null ? "No price yet" : money(item.unitPence, currency)}
              </option>)}
            </optgroup>)}
          </select>
        </label>
        <div role="group" aria-labelledby={labelId}>
          {selected.map((item) => {
            const quantity = quantities[item.id] ?? 0;
            const label = item.serving && rows.some((row) => row.id !== item.id && row.name === item.name)
              ? `${item.name} (${item.serving})` : item.name;
            return <div key={item.id} className="menuBasketRow">
              <label>
                <span>{item.name}</span>
                <span className="menuBasketMeta">{item.kind === "food" ? "Food" : "Drink"} · {item.serving ?? "Serving size not recorded"}</span>
                <span className="menuBasketAmount">{item.unitPence === null ? "No price yet" : money(item.unitPence, currency)}</span>
                <input type="number" min={0} max={100} step={1} inputMode="numeric" aria-label={`Quantity of ${label}`} aria-invalid={quantity === "" || undefined} value={quantity} onChange={(event) => {
                  const next = event.target.valueAsNumber;
                  setQuantities((old) => ({ ...old, [item.id]: Number.isInteger(next) && next >= 0 && next <= 100 ? next : "" }));
                }} />
              </label>

            </div>;
          })}
        </div>
        <div role="status" aria-live="polite" aria-atomic="true" className="menuBasketResult">
          {selected.length ? <>
            <p>Menu subtotal: <strong>{subtotal === null ? "Incomplete" : money(subtotal, currency)}</strong></p>
            {pending ? <p>Enter a whole quantity from 0 to 100 for each item.</p> : null}
            {menuNote && <p className="menuBasketNotice">{menuNote}</p>}
            <p>Full cost unknown. Required fees, tax, deposits and availability need checking.</p>
            <Button variant="ghost" type="button" onClick={() => setQuantities({})}>Clear items</Button>
          </> : <p>Choose an item to see the menu subtotal.</p>}
        </div>
      </div>
    </details>
  );
}
