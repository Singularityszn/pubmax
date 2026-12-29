"use client";

import { useState } from "react";

import { useBusinessRead } from "@/components/business/useBusinessRead";
import { currencyForVenueId, formatMoneyPence } from "@/lib/formatGbp";
import { VAT_PERCENT } from "@/lib/pubCosts";
import { formatTenths } from "@/lib/pubStock";
import type { DrinksProfit as Figures } from "@/lib/pubTill";

function ProfitForDay({ venueId, today }: { venueId: string; today: string }) {
  const [day, choose] = useState(today);
  const currency = currencyForVenueId(venueId);
  const { data, failed, refresh } = useBusinessRead<{ profit: Figures }>(
    `/api/business/day?venueId=${encodeURIComponent(venueId)}&day=${encodeURIComponent(day)}&profit=1`, null, false, !day || day > today);
  const profit = data?.profit;
  const amount = (value: number | null) => value === null ? "Unknown" : `${value < 0 ? "−" : ""}${formatMoneyPence(Math.abs(value), currency)}`;
  const rows = profit ? [
    ["Sales incl. VAT", profit.gross], ["Refunds", profit.refunds], ["Sales ex. VAT", profit.net],
    ["Cost of drinks", profit.cost], ["Gross profit", profit.grossProfit], ["Waste", profit.waste], ["After waste", profit.afterWaste],
  ] as const : [];
  return (
    <section>
      <label className="businessField">
        Trading day, 5am to 5am
        <input type="date" value={day} min="2000-01-01" max={today} onChange={(event) => choose(event.target.value)} />
      </label>
      {!day || day > today ? <p>Choose today or an earlier day.</p> : failed ? (
        <p role="status">We could not check your figures. <button type="button" className="businessLink" onClick={refresh}>Try again</button></p>
      ) : !profit ? <p role="status">Checking your figures…</p> : (
        <>
          <p>{profit.source === "till" ? "From your till, including closed tabs." : day === today ? "From closed tabs only. Unconfirmed pours leave costs unknown." : "Closed tabs only. A final till report is needed for waste and profit after waste."}</p>
          <ul>{rows.map(([label, value]) => <li key={label}><span>{label}</span><strong>{amount(value)}</strong></li>)}</ul>
          <p>Estimate at {VAT_PERCENT[currency]}% VAT. Costs use invoices up to that day. Excludes wages, rent and overheads.</p>
          {profit.missing.length > 0 && <p>Check the pours, costs and measures for {profit.missing.join(", ")}.</p>}
          {profit.review?.length > 0 && <p>Counted during service. Check these lines separately: {profit.review.join(", ")}.</p>}
          {profit.differences.length > 0 && <>
            <h3>Count differences</h3>
            <p>Compared with expected stock. These differences stay out of profit.</p>
            <ul>{profit.differences.map(({ name, pack, tenths }) => (
              <li key={JSON.stringify([name, pack])}><span>{name} · {pack}</span>
                <strong>{formatTenths(Math.abs(tenths))} {Math.abs(tenths) === 10 ? "pack" : "packs"} {tenths > 0 ? "over" : "short"}</strong>
              </li>
            ))}</ul>
          </>}
          <div><button type="button" className="businessLink" onClick={refresh}>Refresh figures</button></div>
        </>
      )}
    </section>
  );
}

export default function DrinksProfit({ venueId, today }: { venueId: string; today: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="businessDayMore" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Drinks profit and loss</summary>
      {open && <ProfitForDay key={venueId} venueId={venueId} today={today} />}
    </details>
  );
}
