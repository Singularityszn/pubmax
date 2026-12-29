"use client";

import { useEffect, useRef } from "react";

import { uncoveredStock } from "@/components/business/stockLoop";
import { isOpenOrder, type BusinessOrders } from "@/lib/pubOrders";
import { packsToOrder, type StockLine } from "@/lib/pubStock";

const TEMPLATE = "Item,Supplier,Pack,Par,In stock\r\n";

/** The saved count is the progress record. A return on another phone starts at the same step. */
export default function StockSetup({ lines, orders, pending, onClose, onCosts }: {
  lines: StockLine[]; orders: BusinessOrders | null; pending: boolean; onClose: () => void; onCosts: () => void;
}) {
  const home = useRef<HTMLElement>(null);
  useEffect(() => { home.current?.focus(); }, []);
  const missing = lines.filter((line) => line.countTenths === null);
  const low = uncoveredStock(lines, orders?.orders ?? []).some((line) => packsToOrder(line));
  const saved = orders?.orders.some((order) => isOpenOrder(order.status));
  const jump = (target: string) => {
    const control = document.getElementById(target);
    control?.focus({ preventScroll: true });
    control?.scrollIntoView({ block: "center" });
  };
  return (
    <section ref={home} tabIndex={-1} className="businessSetup" aria-labelledby="business-setup">
      <div className="businessHead">
        <h2 id="business-setup">Your first stock check</h2>
        <button type="button" className="businessLink" onClick={onClose}>Hide guide</button>
      </div>
      {pending ? <p>Check the saved stock below before you continue.</p> : !lines.length ? (
        <>
          <p>1 of 3 · Copy your stock list from Excel, including the headings. Par is how many packs you want to keep.</p>
          <div className="businessActions">
            <button type="button" className="businessLink" onClick={() => jump("business-stock-list")}>Start your list</button>
            <a className="businessLink" download="pub-stock.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}>Blank CSV</a>
          </div>
        </>
      ) : missing.length ? (
        <>
          <p>2 of 3 · You’ve counted {lines.length - missing.length} of {lines.length} lines. Count full packs and tenths of an open pack.</p>
          <button type="button" className="businessLink" onClick={() => jump(`stock-count-${missing[0]!.id}`)}>Count {missing[0]!.name}</button>
        </>
      ) : (
        <>
          <p>{!orders ? "Check your orders below." :
            !orders.ready ? "Orders are not available yet. You can still count your stock." :
            low ? "3 of 3 · Check the packs below par. Save an order before you send it." :
            saved ? "You’ve counted your stock and saved an order." :
            "3 of 3 · Every line is at or above par. There’s nothing to order."}</p>
          {orders?.ready && (low || saved) ? <button type="button" className="businessLink" onClick={() => jump("business-orders")}>Review orders</button> : null}
        </>
      )}
      <button type="button" className="businessLink" onClick={onCosts}>Bring in supplier costs under Prices</button>
    </section>
  );
}
