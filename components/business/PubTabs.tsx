"use client";

import { ArrowLeft, Minus, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { ShownTab } from "@/components/business/tabChanges";
import { useBusinessRead, type BusinessRead } from "@/components/business/useBusinessRead";
import { usePubTabs } from "@/components/business/usePubTabs";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import type { BusinessPrices } from "@/lib/businessPrices";
import { formatMoneyPence, type PriceCurrency } from "@/lib/formatGbp";
import { TAB_LABEL_MAX, type NightTotals, type TabLine } from "@/lib/pubTabs";

import "./pubTabs.css";

/** A longer price list gets a box to find a drink in. */
const FIND_FROM = 9;
const QUANTITY_MAX = 999;

type Board = ReturnType<typeof usePubTabs>;
type Drink = BusinessPrices["drinks"][number];

const drinkCount = (lines: readonly TabLine[]) => {
  const drinks = lines.reduce((sum, line) => sum + line.quantity, 0);
  return drinks === 0 ? "No drinks yet" : drinks === 1 ? "1 drink" : `${drinks} drinks`;
};

/** What each table and the bar has ordered, and what the pub sold tonight. Only the pub's operator ever sees this. */
export default function PubTabs({ venueId, onPrices }: { venueId: string; onPrices: () => void }) {
  const board = usePubTabs(venueId);
  // A pub with no tabs table yet has no tabs to show, and neither has a first read that is still out.
  return board.tabs ? <TabsBoard venueId={venueId} board={board} tabs={board.tabs} onPrices={onPrices} /> : null;
}

function TabsBoard({ venueId, board, tabs, onPrices }: { venueId: string; board: Board; tabs: NonNullable<Board["tabs"]>; onPrices: () => void }) {
  const prices = useBusinessRead<BusinessPrices>(`/api/business/prices?venueId=${encodeURIComponent(venueId)}`, null);
  const [openedId, setOpenedId] = useState<string | null>(null);
  /** What the list says about the tab the person just left. */
  const [said, setSaid] = useState<string | null>(null);
  const money = (pence: number) => formatMoneyPence(pence, tabs.currency);
  const tab = tabs.open.find((row) => row.id === openedId) ?? null;
  const { trouble } = board;

  // The heading of the view takes focus when the view changes, so a keyboard and a screen reader follow the person.
  const heading = useRef<HTMLHeadingElement>(null);
  const shownId = tab?.id ?? null;
  const lastShown = useRef(shownId);
  useEffect(() => {
    if (lastShown.current === shownId) return;
    lastShown.current = shownId;
    heading.current?.focus();
  }, [shownId]);

  // A change that did not save is said where the person is looking, not above a long list.
  const alert = useRef<HTMLDivElement>(null);
  const failed = trouble?.kind === "failed" ? trouble : null;
  const changedHere = trouble?.kind === "changed" && trouble.tab.id === tab?.id;
  useEffect(() => { if (failed || changedHere) alert.current?.focus(); }, [failed, changedHere]);

  const show = (id: string | null, note: string | null = null) => {
    board.clearTrouble();
    setSaid(note);
    setOpenedId(id);
  };
  const noPrices = prices.data?.drinks.length === 0
    ? <p>You have no prices yet. <button type="button" className="businessLink" onClick={onPrices}>Add them in Prices</button></p>
    : null;
  const note = trouble?.kind === "changed" && trouble.tab.status !== "open"
    ? `Someone else ${trouble.tab.status === "void" ? "voided" : "closed"} ${trouble.tab.label}.`
    : said ?? (openedId && !tab ? "That tab is closed now." : null);

  return (
    <section className="businessTabs" aria-labelledby="business-tabs">
      <h2 id="business-tabs" ref={tab ? undefined : heading} tabIndex={-1}>Tabs</h2>
      {failed || changedHere ? (
        <div className="businessRetry" role="alert" ref={alert} tabIndex={-1}>
          <p>{failed ? failed.message : "This tab has changed. This is it now. Add your round again if it’s not here."}</p>
          {failed?.again ? <Button shape="pill" type="button" variant="secondary" size="sm" onClick={failed.again}>Try again</Button> : null}
        </div>
      ) : null}
      {tab ? (
        <OneTab
          tab={tab}
          money={money}
          heading={heading}
          saving={board.saving}
          onBack={() => show(null)}
          onChange={board.change}
          onDone={(done) => show(null, `${done.status === "void" ? "Voided" : "Closed"} ${done.label}${done.status === "void" ? "" : `, ${money(done.totalPence)}`}.`)}
        >
          {noPrices ?? <TabDrinks prices={prices} currency={tabs.currency} lines={tab.lines} onAdd={(drink) => void board.change(tab.id, () => ({
            type: "add", lines: [{ field: drink.field, name: drink.field, quantity: 1, unitPence: Math.round(drink.price * 100) }],
          }))} />}
        </OneTab>
      ) : (
        <>
          {note ? <p role="status">{note}</p> : null}
          {tabs.open.length > 0 ? (
            <ul className="businessTabList">
              {tabs.open.map((row) => (
                <li key={row.id}>
                  <button type="button" className="businessTabRow" onClick={() => show(row.id)}>
                    <span>{row.label}</span>
                    <strong>{money(row.totalPence)}</strong>
                    <small>{drinkCount(row.lines)}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {noPrices ?? <OpenTab onOpen={board.open} onOpened={(opened) => show(opened.id)} />}
          {tabs.night.tabs > 0 ? <NightCount night={tabs.night} money={money} /> : null}
        </>
      )}
    </section>
  );
}

/** Asks only for the place. The same typed place keeps its key, so a second press after a lost answer opens one tab. */
function OpenTab({ onOpen, onOpened }: { onOpen: Board["open"]; onOpened: (tab: ShownTab) => void }) {
  const [asking, setAsking] = useState(false);
  const [label, setLabel] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError(null);
    attempt.current ??= crypto.randomUUID();
    const answer = await onOpen(label, attempt.current);
    setSending(false);
    if (typeof answer === "string") return setError(answer);
    attempt.current = null;
    setLabel("");
    setAsking(false);
    onOpened(answer);
  }

  if (!asking) {
    return <Button shape="pill" type="button" variant="secondary" size="large" className="businessTabStart" onClick={() => setAsking(true)}>Open a tab</Button>;
  }
  return (
    <form className="businessTabOpen" onSubmit={(event) => void submit(event)}>
      <label className="businessField">
        Table or place
        <input value={label} onChange={(event) => { setLabel(event.target.value); attempt.current = null; }}
          required pattern=".*\S.*" maxLength={TAB_LABEL_MAX} placeholder="Table 4" autoComplete="off" autoFocus />
      </label>
      <div className="businessActions">
        <Button shape="pill" type="submit" variant="secondary" size="large" disabled={sending}>{sending ? "Opening…" : "Open"}</Button>
        <button type="button" className="businessLink" disabled={sending} onClick={() => { setError(null); setAsking(false); }}>Cancel</button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}

function OneTab({ tab, money, heading, saving, onBack, onChange, onDone, children }: {
  tab: ShownTab;
  money: (pence: number) => string;
  heading: React.RefObject<HTMLHeadingElement | null>;
  saving: boolean;
  onBack: () => void;
  onChange: Board["change"];
  onDone: (tab: ShownTab) => void;
  children: React.ReactNode;
}) {
  const [asking, setAsking] = useState<"close" | "void" | null>(null);
  const ask = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (asking) ask.current?.focus(); }, [asking]);

  // The line is found again when its turn comes: another change may have moved it.
  const fewer = (line: TabLine) => void onChange(tab.id, (now) => {
    const at = now.lines.findIndex((row) => row.field === line.field && row.unitPence === line.unitPence);
    if (at < 0) return null;
    return now.lines[at]!.quantity > 1 ? { type: "quantity", line: at, quantity: now.lines[at]!.quantity - 1 } : { type: "remove", line: at };
  });
  const more = (line: TabLine) => void onChange(tab.id, () => ({ type: "add", lines: [{ ...line, quantity: 1 }] }));
  const finish = async (type: "close" | "void") => {
    const done = await onChange(tab.id, () => ({ type }));
    if (done && done.status !== "open") onDone(done);
    else setAsking(null);
  };

  return (
    <div className="businessTab">
      <button type="button" className="businessLink" onClick={onBack}><ArrowLeft size={18} aria-hidden="true" />All tabs</button>
      <header>
        <h3 ref={heading} tabIndex={-1}>{tab.label}</h3>
        <strong>{money(tab.totalPence)}</strong>
      </header>
      {tab.lines.length === 0 ? <p>Nothing on this tab yet.</p> : (
        <ul className="businessTabLines">
          {tab.lines.map((line) => (
            <li key={`${line.field}|${line.unitPence}`}>
              <span>{line.field}</span>
              <small>{money(line.unitPence)} each</small>
              <div>
                <IconButton type="button" size="large" aria-label={line.quantity > 1 ? `One fewer ${line.field}` : `Remove ${line.field}`} onClick={() => fewer(line)}>
                  {line.quantity > 1 ? <Minus size={22} aria-hidden="true" /> : <X size={22} aria-hidden="true" />}
                </IconButton>
                <output aria-label={`${line.quantity} ${line.field}`}>{line.quantity}</output>
                <IconButton type="button" size="large" aria-label={`One more ${line.field}`} disabled={line.quantity >= QUANTITY_MAX} onClick={() => more(line)}>
                  <Plus size={22} aria-hidden="true" />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {/* The button that ends the tab is never where the first tap landed, so a double tap does not end it. */}
      {asking ? (
        <div className="businessActions businessTabAsk">
          <p ref={ask} tabIndex={-1}>
            {asking === "close" ? `${tab.label} comes to ${money(tab.totalPence)}.` : `Void ${tab.label}? It won’t count in tonight’s takings.`}
          </p>
          <button type="button" className="businessLink" disabled={saving} onClick={() => setAsking(null)}>{asking === "close" ? "Not yet" : "Keep it"}</button>
          <Button shape="pill" type="button" variant={asking === "close" ? "secondary" : "danger"} size="large" disabled={saving} onClick={() => void finish(asking)}>
            {asking === "close" ? "Close tab" : "Void tab"}
          </Button>
        </div>
      ) : (
        <div className="businessActions">
          {tab.lines.length > 0 ? <Button shape="pill" type="button" variant="secondary" size="large" onClick={() => setAsking("close")}>Close tab</Button> : null}
          <button type="button" className="businessLink" onClick={() => setAsking("void")}>Void</button>
        </div>
      )}
      <section className="businessTabDrinks" aria-labelledby="business-tab-drinks">
        <h3 id="business-tab-drinks">Add a drink</h3>
        {children}
      </section>
    </div>
  );
}

/** The pub's own price list, with the price it holds now. One tap adds one. */
function TabDrinks({ prices, currency, lines, onAdd }: {
  prices: BusinessRead<BusinessPrices>; currency: PriceCurrency; lines: readonly TabLine[]; onAdd: (drink: Drink) => void;
}) {
  const [typed, setTyped] = useState("");
  if (!prices.data) {
    return prices.failed ? (
      <div className="businessRetry" role="status">
        <p>We could not load your drinks just now.</p>
        <Button shape="pill" type="button" variant="secondary" size="sm" onClick={prices.refresh}>Try again</Button>
      </div>
    ) : <p role="status">Loading your drinks…</p>;
  }
  const { drinks } = prices.data;
  const found = drinks.filter((drink) => drink.field.toLowerCase().includes(typed.trim().toLowerCase()));
  return (
    <>
      {drinks.length >= FIND_FROM ? (
        <label className="businessField">
          Find a drink
          <input type="search" value={typed} onChange={(event) => setTyped(event.target.value)} maxLength={60} autoComplete="off" />
        </label>
      ) : null}
      {found.length === 0 ? <p role="status">No drink on your list matches that.</p> : (
        <ul>
          {found.map((drink) => {
            const price = formatMoneyPence(Math.round(drink.price * 100), currency);
            // The count sits on the row that was tapped, so a tap far down the list shows that it landed.
            const held = lines.reduce((sum, line) => (line.field === drink.field ? sum + line.quantity : sum), 0);
            return (
              <li key={drink.field}>
                <button type="button" className="businessTabRow" aria-label={`Add ${drink.field}, ${price}`} onClick={() => onAdd(drink)}>
                  <span>{drink.field}</span>
                  <strong>{price}</strong>
                  {held > 0 ? <small>{held} on this tab</small> : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function NightCount({ night, money }: { night: NightTotals; money: (pence: number) => string }) {
  return (
    <section className="businessTabsNight" aria-labelledby="business-tabs-night">
      <h3 id="business-tabs-night">Sold tonight</h3>
      <p><strong>{money(night.takingsPence)}</strong> from {night.tabs === 1 ? "1 closed tab" : `${night.tabs} closed tabs`}</p>
      <ol>
        {night.drinks.map((drink) => (
          <li key={drink.field}>
            <strong>{drink.quantity}</strong>
            <span>{drink.field}</span>
            <span>{money(drink.pence)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
