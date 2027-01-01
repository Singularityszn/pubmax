"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import StockStepper from "@/components/business/StockStepper";
import { Button } from "@/components/ui/button";
import { formatPence } from "@/lib/formatGbp";
import { orderDrafts, type StockLine } from "@/lib/pubStock";
import { changeTab, tabTotalPence, type Tab } from "@/lib/pubTabs";

import "./stock.css";
import "./sampleShift.css";

const PUB = "The Sample Arms";
const MENU = [
  { field: "pale", name: "Pale ale", unitPence: 550 },
  { field: "ginger", name: "Ginger beer", unitPence: 300 },
];
const BOTTLES = 10;
const EMPTY: Pick<Tab, "status" | "lines"> = { status: "open", lines: [] };

// A demo has no venue id, account, storage or network. Each bottle is one tenth of its case.
export default function SampleShift({ signUp }: { signUp: Route }) {
  const [tab, setTab] = useState(EMPTY);
  const [review, setReview] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const closed = tab.status === "closed";
  useEffect(() => {
    heading.current?.focus();
  }, [closed, review]);
  const total = formatPence(tabTotalPence(tab.lines));
  const stock = MENU.map((drink): StockLine => ({
    id: drink.field, name: drink.name, supplier: "Sample Drinks", pack: "10 × 330 ml",
    countTenths: BOTTLES, parTenths: BOTTLES, countedAt: null, lastMove: 0, tied: false,
    onHandTenths: BOTTLES - (tab.lines.find((row) => row.field === drink.field)?.quantity ?? 0),
  }));
  return (
    <section className="sampleShift" aria-labelledby="sample-pub">
      <header>
        <p>Demo · Sample prices and stock</p>
        <h1 id="sample-pub">{PUB}</h1>
      </header>
      <div className="sampleShiftBody">
        <div>
          <h2 ref={heading} tabIndex={-1}>{review ? "Your order" : closed ? "Tab closed" : "Table 4"}</h2>
          {closed ? (
            <>
              <p>Takings <strong>{total}</strong></p>
              {review ? (
                <>
                  {orderDrafts(stock, PUB).map((draft) => (
                    <div key={draft.supplier}>
                      <h3>{draft.supplier}</h3>
                      <p className="sampleMessage">{draft.message}</p>
                    </div>
                  ))}
                  <p>This is practice. Nothing is sent.</p>
                </>
              ) : <Button type="button" shape="pill" size="large" onClick={() => setReview(true)}>Check the order</Button>}
            </>
          ) : (
            <>
              <p>Add a round. Watch the stock change.</p>
              {MENU.map((drink) => {
                const index = tab.lines.findIndex((row) => row.field === drink.field);
                const quantity = tab.lines[index]?.quantity ?? 0;
                const name = drink.name.toLowerCase();
                return (
                  <StockStepper key={drink.field} label={`${drink.name} · ${formatPence(drink.unitPence)}`}
                    fewer={`One fewer ${name}`} more={`One more ${name}`} value={String(quantity)}
                    atFloor={!quantity} atCeiling={quantity >= BOTTLES} onStep={(by) =>
                      setTab(changeTab(tab, by > 0 ? { type: "add", lines: [{ ...drink, quantity: 1 }] }
                        : quantity === 1 ? { type: "remove", line: index }
                        : { type: "quantity", line: index, quantity: quantity - 1 }))} />
                );
              })}
              <Button type="button" shape="pill" size="large" disabled={!tab.lines.length} onClick={() => setTab(changeTab(tab, { type: "close" }))}>
                Close tab · {total}
              </Button>
            </>
          )}
        </div>
        <div>
          <h2>In stock</h2>
          <dl aria-live="polite">
            {stock.map((line) => <div key={line.id}><dt>{line.name}</dt><dd>{line.onHandTenths} of {BOTTLES} bottles</dd></div>)}
          </dl>
          <p>This order uses whole cases to keep at least {BOTTLES} bottles of each drink in stock.</p>
          <p>In your own pub, link each drink to its cost first. Until then, a tab doesn’t change its stock.</p>
        </div>
      </div>
      <div className="businessActions">
        <Button asChild variant={review ? "primary" : "secondary"} size="large" shape="pill">
          <Link<string> href={signUp}>Set up your pub</Link>
        </Button>
        <button type="button" className="businessLink" onClick={() => { setTab(EMPTY); setReview(false); }}>Start again</button>
      </div>
    </section>
  );
}
