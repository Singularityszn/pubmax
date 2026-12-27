"use client";

import { useState } from "react";

import InvoiceCosts from "@/components/business/InvoiceCosts";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import { authedActionFetch } from "@/lib/authedFetch";
import { currencyForVenueId, formatMoney, formatMoneyPence, type PriceCurrency } from "@/lib/formatGbp";
import { MAX_DRAUGHT_LOSS_PERCENT, SPIRIT_MEASURES_ML, type SpiritMeasureMl } from "@/lib/packMaths";
import { VAT_PERCENT, type BusinessCosts, type CostedDrink, type CostGap, type CostProduct } from "@/lib/pubCosts";
import type { NearbyDrinkPrice } from "@/lib/pubComparison";
import { discardBody } from "@/lib/responseBody";

import "./costs.css";

const SHORT_LIST = 6;
const NOT_SAVED = "That did not save. Try again.";
const WASTE = "waste";
const MEASURE = "measure";
const GAP: Record<CostGap, string> = {
  no_cost: "No cost yet",
  no_size: "We cannot cost this serving yet",
  wrong_pack: "That pack cannot give this serving",
};

const shortDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayName = (day: string) => shortDay.format(new Date(day));

/** Cost, GP and profit for each drink the pub sells, weakest first. Only the pub's operator ever sees this. */
export default function PubMargins({ venueId }: { venueId: string }) {
  const currency = currencyForVenueId(venueId);
  const { data, failed, refresh } = useBusinessRead<BusinessCosts>(`/api/business/costs?venueId=${encodeURIComponent(venueId)}`, null);
  const around = useBusinessRead<{ withinKm: number; nearby: NearbyDrinkPrice[] }>(`/api/business/prices/nearby?venueId=${encodeURIComponent(venueId)}`, null);
  const nearby = new Map(around.data?.nearby.map((row) => [row.field, row]));
  const [all, setAll] = useState(false);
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
    } catch {
      setFailedAt(at);
    }
    refresh();
  }

  return (
    <section className="businessCosts" aria-labelledby="business-costs">
      <h2 id="business-costs">Profit on each drink</h2>
      {failed && !data ? (
        <div className="businessRetry" role="status">
          <p>We could not load your costs just now.</p>
          <Button shape="pill" type="button" variant="secondary" size="sm" onClick={refresh}>Try again</Button>
        </div>
      ) : !data ? <p role="status">Loading your costs…</p>
        : !data.ready ? <p role="status">Costs are not ready yet.</p> : (
          <>
            <InvoiceCosts venueId={venueId} currency={currency} onSaved={refresh} />
            {data.products.length > 0 ? (
              <>
                <DraughtLoss percent={data.draughtLossPercent} vat={VAT_PERCENT[currency]} failed={failedAt === WASTE}
                  onSave={(draughtLossPercent) => change(WASTE, "PATCH", { draughtLossPercent })} />
                <SpiritMeasure ml={data.spiritMeasureMl} failed={failedAt === MEASURE}
                  onSave={(spiritMeasureMl) => change(MEASURE, "PATCH", { spiritMeasureMl })} />
              </>
            ) : null}
            {data.drinks.length === 0 ? <p>Add your drinks under Prices first.</p>
              : data.products.length === 0 && nearby.size === 0 ? <p>Add what you pay for a drink and we show the profit on it.</p> : (
              <ul>
                {(all ? data.drinks : data.drinks.slice(0, SHORT_LIST)).map((drink) => (
                  <MarginRow key={drink.field} drink={drink} currency={currency} products={data.products} nearby={nearby.get(drink.field)} failed={failedAt === drink.field}
                    onLink={(productKey) => change(drink.field, "PATCH", { field: drink.field, productKey })} />
                ))}
              </ul>
            )}
            {(data.products.length > 0 || nearby.size > 0) && data.drinks.length > SHORT_LIST && !all ? (
              <button type="button" className="businessLink" onClick={() => setAll(true)}>Show all {data.drinks.length}</button>
            ) : null}
            {nearby.size > 0 ? <p className="businessCostHint">Nearby means within {around.data?.withinKm} km. We count listed prices only, never estimates.</p> : null}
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

function MarginRow({ drink, currency, products, nearby, failed, onLink }: {
  drink: CostedDrink; currency: PriceCurrency; products: CostProduct[]; nearby: NearbyDrinkPrice | undefined; failed: boolean;
  onLink: (productKey: string | null) => Promise<void>;
}) {
  const { field, price, margin, gap, product } = drink;
  const [choosing, setChoosing] = useState(false);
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
      {product && !choosing ? (
        <button type="button" className="businessLink" aria-label={`Change the cost for ${field}`} onClick={() => setChoosing(true)}>Change</button>
      ) : gap !== "no_size" && products.length > 0 ? (
        <select aria-label={`Cost for ${field}`} value={product?.key ?? ""} autoFocus={choosing}
          onChange={(event) => { setChoosing(false); void onLink(event.target.value || null); }}>
          <option value="">{product ? "No cost" : "Choose its cost"}</option>
          {products.map((row) => <option key={row.key} value={row.key}>{row.product}, {row.pack}</option>)}
        </select>
      ) : null}
      {failed ? <p role="alert">{NOT_SAVED}</p> : null}
    </li>
  );
}

function DraughtLoss({ percent, vat, failed, onSave }: { percent: number; vat: number; failed: boolean; onSave: (percent: number) => Promise<void> }) {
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

function SpiritMeasure({ ml, failed, onSave }: { ml: SpiritMeasureMl; failed: boolean; onSave: (ml: SpiritMeasureMl) => Promise<void> }) {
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
