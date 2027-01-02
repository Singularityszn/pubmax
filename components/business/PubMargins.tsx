"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import DrinkIngredients from "@/components/business/DrinkIngredients";
import InvoiceCosts from "@/components/business/InvoiceCosts";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { lazyPanel } from "@/components/map/lazyPanel";
import { Button } from "@/components/ui/button";
import { authedActionFetch } from "@/lib/authedFetch";
import { currencyForVenueId, formatMoney, formatMoneyPence, type PriceCurrency } from "@/lib/formatGbp";
import { MAX_DRAUGHT_LOSS_PERCENT, SPIRIT_MEASURES_ML, type SpiritMeasureMl } from "@/lib/packMaths";
import { VAT_PERCENT, type BusinessCosts, type CostedDrink, type CostGap, type CostProduct, type SpecPart } from "@/lib/pubCosts";
import type { NearbyDrinkPrice } from "@/lib/pubComparison";
import { discardBody } from "@/lib/responseBody";

import "./costs.css";

const CostSheet = lazyPanel(() => import("@/components/business/CostSheet"), (props, retry) => (
  <div className="businessActions">
    <p role="alert">Your sheet did not load.</p>
    <button type="button" className="businessLink" onClick={retry}>Try again</button>
    <button type="button" className="businessLink" onClick={() => props.onClose(false)}>Cancel</button>
  </div>
), <p role="status">Opening your sheet…</p>);

const SHORT_LIST = 6;
const NOT_SAVED = "That did not save. Try again.";
/** The cost picker's way into the ingredients form. A product key always holds "|", so the two never meet. */
const SEVERAL = "several";
const WASTE = "waste";
const MEASURE = "measure";
const GAP: Record<CostGap, string> = {
  no_cost: "No cost yet",
  no_size: "We cannot cost this serving yet",
  wrong_pack: "That pack cannot give this serving",
  part_gone: "An ingredient has no cost now",
};

const shortDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayName = (day: string) => shortDay.format(new Date(day));

/** Cost, GP and profit for each drink the pub sells, weakest first. Only the pub's operator ever sees this. */
export default function PubMargins({ venueId, ask }: { venueId: string; ask: number }) {
  const currency = currencyForVenueId(venueId);
  const { data, failed, refresh } = useBusinessRead<BusinessCosts>(`/api/business/costs?venueId=${encodeURIComponent(venueId)}`, null);
  const around = useBusinessRead<{ withinKm: number; nearby: NearbyDrinkPrice[] }>(`/api/business/prices/nearby?venueId=${encodeURIComponent(venueId)}`, null);
  const nearby = new Map(around.data?.nearby.map((row) => [row.field, row]));
  const [all, setAll] = useState(false);
  /** The sheet of costs stays open, with what was pasted, while the costs under it are read again. */
  const [sheetOpen, setSheetOpen] = useState(false);
  /** Focus goes back to the link once. A later change that draws the link again leaves focus where the person is. */
  const restoreFocus = useRef(false);
  const sheetLink = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !restoreFocus.current) return;
    restoreFocus.current = false;
    button.focus();
  }, []);
  const heading = useRef<HTMLHeadingElement>(null);
  const answered = useRef(0);
  const read = Boolean(data) || failed;
  // A tab can send the owner here before the costs are read. Focus waits for them, so the heading does not move after.
  useEffect(() => {
    if (!read || answered.current === ask) return;
    answered.current = ask;
    heading.current?.focus();
  }, [read, ask]);
  const [stale, setStale] = useState<BusinessCosts | null>(null);
  const showDrinks = data?.ready && (data.products.length > 0 || nearby.size > 0 || data.drinks.some((drink) => drink.parts));
  const unlinked = data?.drinks.filter((drink) => !drink.product && !drink.parts).length ?? 0;
  // The row whose change did not save, so the line shows where the operator is looking.
  const [failedAt, setFailedAt] = useState<string | null>(null);

  async function change(at: string, method: "PATCH" | "DELETE", body: Record<string, unknown>) {
    setFailedAt(null);
    try {
      const response = await authedActionFetch("/api/business/costs", {
        method, headers: { "content-type": "application/json" }, body: JSON.stringify({ venueId, ...body }),
      }, { requiresIdentity: true });
      discardBody(response);
      if (!response.ok) setFailedAt(at);
      else {
        setStale(data);
        refresh();
      }
      return response.ok;
    } catch {
      setFailedAt(at);
      return false;
    }
  }

  return (
    <section className="businessCosts" aria-labelledby="business-costs">
      <h2 id="business-costs" ref={heading} tabIndex={-1}>Profit on each drink</h2>
      {sheetOpen ? <CostSheet venueId={venueId} currency={currency} onClose={(changed) => { restoreFocus.current = true; setSheetOpen(false); if (changed) refresh(); }} /> : null}
      {failed ? (
        <div className="businessRetry" role="status">
          <p>We couldn&apos;t load your costs.</p>
          <Button shape="pill" type="button" variant="secondary" onClick={refresh}>Try again</Button>
        </div>
      ) : !data || data === stale ? <p role="status">Loading your costs…</p>
        : !data.ready ? <p role="status">Costs are not ready yet.</p> : (
          <>
            {sheetOpen ? null : <InvoiceCosts venueId={venueId} currency={currency} onSaved={refresh} onSheet={() => setSheetOpen(true)} sheetLink={sheetLink} />}
            {data.products.length > 0 ? (
              <>
                <DraughtLoss percent={data.draughtLossPercent} vat={VAT_PERCENT[currency]} failed={failedAt === WASTE}
                  onSave={(draughtLossPercent) => change(WASTE, "PATCH", { draughtLossPercent })} />
                <SpiritMeasure ml={data.spiritMeasureMl} failed={failedAt === MEASURE}
                  onSave={(spiritMeasureMl) => change(MEASURE, "PATCH", { spiritMeasureMl })} />
              </>
            ) : null}
            {unlinked > 0 ? <p>A tab takes a drink off your stock once it has a cost or ingredients here. {unlinked === 1 ? "1 drink has" : `${unlinked} drinks have`} neither.</p> : null}
            {data.drinks.length === 0 ? <p>Add your drinks under Prices first.</p>
              : !showDrinks ? <p>Add what you pay for a drink to see its profit.</p> : (
              <ul>
                {(all ? data.drinks : data.drinks.slice(0, SHORT_LIST)).map((drink) => (
                  <MarginRow key={drink.field} drink={drink} currency={currency} products={data.products} nearby={nearby.get(drink.field)} failed={failedAt === drink.field}
                    onLink={(productKey) => change(drink.field, "PATCH", { field: drink.field, productKey })}
                    onMix={data.specsReady ? (parts) => change(drink.field, "PATCH", { field: drink.field, parts }) : null} />
                ))}
              </ul>
            )}
            {showDrinks && data.drinks.length > SHORT_LIST && !all ? (
              <button type="button" className="businessLink" onClick={() => setAll(true)}>Show all {data.drinks.length}</button>
            ) : null}
            {nearby.size > 0 ? <p className="businessCostHint">Nearby means within {around.data?.withinKm} km. We use real prices, never estimates.</p> : null}
            {data.products.length > 0 ? (
              <details>
                <summary>Costs from your invoices</summary>
                <ul>
                  {data.products.map((product) => (
                    <li key={product.key}>
                      <span>{product.product}, {product.pack}</span>
                      <strong>{formatMoneyPence(product.packCostPence, currency)}</strong>
                      <p>{product.supplier}, {dayName(product.invoiceDate)}</p>
                      <button type="button" className="businessLink" aria-label={`Remove ${product.product}, ${product.pack}`}
                        onClick={() => void change(product.lineId, "DELETE", { id: product.lineId })}>Remove</button>
                      {failedAt === product.lineId ? <p role="alert">{NOT_SAVED}</p> : null}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        )}
    </section>
  );
}

function MarginRow({ drink, currency, products, nearby, failed, onLink, onMix }: {
  drink: CostedDrink; currency: PriceCurrency; products: CostProduct[]; nearby: NearbyDrinkPrice | undefined; failed: boolean;
  onLink: (productKey: string | null) => Promise<boolean>;
  /** Null until the pub can keep ingredients. Answers whether the change saved. */
  onMix: ((parts: SpecPart[] | null) => Promise<boolean>) | null;
}) {
  const { field, price, margin, gap, product, parts } = drink;
  const [choosing, setChoosing] = useState(false);
  const [mixing, setMixing] = useState(false);
  const [saving, setSaving] = useState(false);
  const money = (pence: number) => formatMoneyPence(Math.round(pence), currency);
  return (
    <li>
      <span>{field}</span>
      {margin ? <strong>GP {Math.round(margin.gpPercent)}%</strong> : null}
      <p>
        Sells {formatMoney(price, currency)}
        {margin ? ` · Costs ${money(margin.costPence)} · ${margin.profitPence < 0 ? `Loses ${money(-margin.profitPence)}` : `Profit ${money(margin.profitPence)}`}` : ` · ${GAP[gap!]}`}
      </p>
      {nearby ? <p>{nearby.pubs} pubs nearby list it. Middle price {formatMoneyPence(nearby.middlePence, currency)}.</p> : null}
      {product?.rise ? <p className="businessCostRise">Up {product.rise.percent}% since {dayName(product.rise.since)}</p> : null}
      {parts && !mixing ? (
        <p>{parts.map((part) => `${part.ml} ml ${products.find((row) => row.key === part.productKey)?.product ?? "of an ingredient with no cost"}`).join(" · ")}</p>
      ) : null}
      {mixing && onMix ? (
        <DrinkIngredients field={field} parts={parts} products={products} busy={saving} notSaved={failed ? NOT_SAVED : null} onCancel={() => setMixing(false)}
          onSave={(next) => {
            setSaving(true);
            // The form stays open with what was typed until the change is saved.
            void onMix(next).then((saved) => { setSaving(false); if (saved) setMixing(false); });
          }} />
      ) : onMix && (parts || (products.length > 0 && gap === "no_size")) ? (
        <button type="button" className="businessLink" aria-label={parts ? `Change the ingredients of ${field}` : `Add the ingredients of ${field}`}
          onClick={() => setMixing(true)}>{parts ? "Change" : "Add ingredients"}</button>
      ) : parts ? null : product && !choosing ? (
        <button type="button" className="businessLink" aria-label={`Change the cost for ${field}`} onClick={() => setChoosing(true)}>Change</button>
      ) : gap !== "no_size" && products.length > 0 ? (
        <select aria-label={`Cost for ${field}`} value={product?.key ?? ""} autoFocus={choosing}
          onChange={(event) => {
            setChoosing(false);
            if (event.target.value === SEVERAL) setMixing(true);
            else void onLink(event.target.value || null);
          }}>
          <option value="">{product ? "No cost" : "Choose its cost"}</option>
          {products.map((row) => <option key={row.key} value={row.key}>{row.product}, {row.pack}</option>)}
          {onMix ? <option value={SEVERAL}>It has several ingredients</option> : null}
        </select>
      ) : null}
      {failed && !mixing ? <p role="alert">{NOT_SAVED}</p> : null}
    </li>
  );
}

function DraughtLoss({ percent, vat, failed, onSave }: { percent: number; vat: number; failed: boolean; onSave: (percent: number) => Promise<boolean> }) {
  const [typed, setTyped] = useState<string | null>(null);
  if (typed === null) {
    return (
      <div className="businessCostNote">
        <p>GP is after {vat}% VAT. We take {percent}% off each keg and cask for waste.</p>
        <button type="button" className="businessLink" aria-label="Change the waste on kegs and casks" onClick={() => setTyped(String(percent))}>Change</button>
        {failed ? <p role="alert">{NOT_SAVED}</p> : null}
      </div>
    );
  }
  return (
    <form className="businessCostNote" onSubmit={(event) => { event.preventDefault(); setTyped(null); void onSave(Number(typed)); }}>
      <label className="businessField">
        Waste on kegs and casks (%)
        <input className="businessPriceInput" type="number" min={0} max={MAX_DRAUGHT_LOSS_PERCENT} step={1} value={typed} onChange={(event) => setTyped(event.target.value)} required autoFocus />
      </label>
      <Button shape="pill" type="submit" variant="secondary" size="large">Save</Button>
    </form>
  );
}

function SpiritMeasure({ ml, failed, onSave }: { ml: SpiritMeasureMl; failed: boolean; onSave: (ml: SpiritMeasureMl) => Promise<boolean> }) {
  const [picked, setPicked] = useState<SpiritMeasureMl | null>(null);
  if (picked === null) {
    return (
      <div className="businessCostNote">
        <p>A single is {ml} ml and a double is {2 * ml} ml.</p>
        <button type="button" className="businessLink" aria-label="Change the size of a single" onClick={() => setPicked(ml)}>Change</button>
        {failed ? <p role="alert">{NOT_SAVED}</p> : null}
      </div>
    );
  }
  return (
    <form className="businessCostNote" onSubmit={(event) => { event.preventDefault(); setPicked(null); void onSave(picked); }}>
      <label className="businessField">
        A single (ml)
        <select value={picked} autoFocus
          onChange={(event) => setPicked(SPIRIT_MEASURES_ML.find((size) => String(size) === event.target.value) ?? ml)}>
          {SPIRIT_MEASURES_ML.map((size) => <option key={size} value={size}>{size} ml</option>)}
        </select>
      </label>
      <Button shape="pill" type="submit" variant="secondary" size="large">Save</Button>
    </form>
  );
}
