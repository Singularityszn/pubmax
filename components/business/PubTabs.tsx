"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowLeft, Minus, Plus, X } from "lucide-react";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";

import type { ShownTab, TabTrouble } from "@/components/business/tabChanges";
import type { BusinessRead } from "@/components/business/useBusinessRead";
import { usePubPrices } from "@/components/business/usePubPrices";
import { usePubTabs } from "@/components/business/usePubTabs";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import type { BusinessPrices } from "@/lib/businessPrices";
import { formatMoneyPence, type PriceCurrency } from "@/lib/formatGbp";
import { TAB_LABEL_MAX, type TabLine } from "@/lib/pubTabs";

import "./pubTabs.css";

/** A longer price list gets a box to find a drink in. */
const FIND_FROM = 9;
const QUANTITY_MAX = 999;

/** Shows one open tab, or the list when the id names none, and takes focus there. */
export type TabsHandle = { go: (id: string | null) => void };

type Board = ReturnType<typeof usePubTabs>;
type Drink = BusinessPrices["drinks"][number];

const drinkCount = (lines: readonly TabLine[]) => {
  const drinks = lines.reduce((sum, line) => sum + line.quantity, 0);
  return drinks === 0 ? "No drinks yet" : drinks === 1 ? "1 drink" : `${drinks} drinks`;
};

/** What to tell the person about a change that was not written. It names the tab, which may not be on screen. */
function troubleLine(trouble: TabTrouble, money: (pence: number) => string): string {
  const { label, status } = trouble.tab;
  if (trouble.kind === "failed") return `${label}: ${trouble.message}`;
  if (trouble.kind === "price") {
    const changed = trouble.lines.map((line) => (line.now === null
      ? `${line.field} is no longer on your price list.`
      : `${line.field} is now ${money(line.now)}, not ${money(line.was)}.`));
    return `${label}: ${changed.join(" ")} Nothing was added.`;
  }
  if (status === "open") return `${label} has changed. Check it, and add your round again if it’s missing.`;
  return `${label} ${status === "void" ? "was voided" : "is closed"}. That change was not saved.`;
}

/** Puts focus on `fallback` when the control that held it left the screen, so a keyboard is not sent back to the top of the page. */
function useKeptFocus(within: React.RefObject<HTMLElement | null>, fallback: React.RefObject<HTMLElement | null>) {
  const last = useRef<Element | null>(null);
  useEffect(() => {
    const section = within.current;
    const onFocus = (event: FocusEvent) => { last.current = event.target instanceof Element ? event.target : null; };
    section?.addEventListener("focusin", onFocus);
    return () => section?.removeEventListener("focusin", onFocus);
  }, [within]);
  useLayoutEffect(() => {
    if (last.current && !last.current.isConnected && document.activeElement === document.body) fallback.current?.focus({ preventScroll: true });
  });
}

/** What each table and the bar has ordered. Operators and staff see only open tabs here. */
export default function PubTabs({ venueId, shown, onPrices, onCosts, onStock, handle, onChanged, onAnswered }: {
  venueId: string;
  /** False while another section of the page is open. Nothing is read then. */
  shown: boolean;
  onPrices?: () => void;
  /** Opens the costs, where a drink is linked to its stock. */
  onCosts?: () => void;
  /** Opens the stock list. */
  onStock?: () => void;
  /** The day book sends the person to a tab, or to the list. */
  handle: React.Ref<TabsHandle>;
  /** A change to a tab was saved. */
  onChanged: () => void;
  /** The first read of the tabs ended, with the tabs or without. */
  onAnswered?: () => void;
}) {
  const board = usePubTabs(venueId, shown, onChanged);
  const answered = !board.waiting || board.failed;
  useLayoutEffect(() => { if (answered) onAnswered?.(); }, [answered, onAnswered]);
  if (board.failed && (!onPrices || board.waiting)) return <p role="alert">We couldn&apos;t check your tabs. <button type="button" className="businessLink" onClick={board.refresh}>Try again</button></p>;
  return board.tabs ? <TabsBoard board={board} tabs={board.tabs} shown={shown} onPrices={onPrices} onCosts={onCosts} onStock={onStock} handle={handle} /> : board.waiting ? (
    // The rest of Tonight sits under the tabs, so the wait keeps their place.
    <section className="businessTabs businessTabsWait" aria-labelledby="business-tabs">
      <h2 id="business-tabs">Tabs</h2>
      <p role="status">Opening tabs…</p>
    </section>
  ) : !onPrices ? <p role="status">Tabs are not ready yet.</p> : null;
}

function TabsBoard({ board, tabs, shown, onPrices, onCosts, onStock, handle }: { board: Board; tabs: NonNullable<Board["tabs"]>; shown: boolean; onPrices?: () => void; onCosts?: () => void; onStock?: () => void; handle: React.Ref<TabsHandle> }) {
  const prices = usePubPrices(shown);
  const [opened, setOpened] = useState<{ id: string; label: string } | null>(null);
  /** What the list says about a tab the person closed or voided. */
  const [said, setSaid] = useState<string | null>(null);
  /** The last drink that went on the tab, for a screen reader. */
  const [added, setAdded] = useState("");
  const money = (pence: number) => formatMoneyPence(pence, tabs.currency);
  const tab = tabs.open.find((row) => row.id === opened?.id) ?? null;
  // The list names every tab with a change that was not written. A tab's own view tells of that tab only.
  const troubles = board.troubles.filter((trouble) => !tab || trouble.tab.id === tab.id);
  // The pub's price moved under this phone. The list is read again now, so the next tap shows the price it saves at.
  const priced = board.troubles.some((trouble) => trouble.kind === "price");
  const readPrices = prices.refresh;
  useEffect(() => { if (priced) readPrices(); }, [priced, readPrices]);

  // The heading of the view takes focus when the view changes, so a keyboard and a screen reader follow the person.
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const shownId = tab?.id ?? null;
  const lastShown = useRef(shownId);
  useLayoutEffect(() => {
    if (lastShown.current === shownId) return;
    lastShown.current = shownId;
    heading.current?.focus();
  }, [shownId]);
  useKeptFocus(section, heading);

  const show = (next: ShownTab | null) => {
    board.leave(opened?.id ?? null);
    // The list's note is for the person who comes back to the list. A tab they open instead ends it.
    if (next) setSaid(null);
    setAdded("");
    setOpened(next && { id: next.id, label: next.label });
  };
  // A slow close can land after the person opened another tab. It never takes them out of that one.
  const done = (ended: ShownTab) => {
    setSaid(`${ended.status === "void" ? "Voided" : "Closed"} ${ended.label}${ended.status === "void" ? "" : `, ${money(ended.totalPence)}`}.`);
    setOpened((now) => (now?.id === ended.id ? null : now));
  };
  useImperativeHandle(handle, () => ({
    go(id) {
      const asked = tabs.open.find((row) => row.id === id) ?? null;
      // A view that changes takes focus by itself. The one already on screen is given it.
      if ((asked?.id ?? null) === shownId) heading.current?.focus();
      else show(asked);
    },
  }));
  const checking = prices.data?.sent.filter((row) => row.status === "pending").length ?? 0;
  const noDrinks = prices.data?.drinks.length === 0 ? (
    <p>
      {checking > 0 ? "You can open a tab once we confirm a price." : "You have no prices yet."}{" "}
      {onPrices ? <button type="button" className="businessLink" onClick={onPrices}>{checking > 0 ? "See them in Prices" : "Add them in Prices"}</button> : "Ask a manager to add prices."}
    </p>
  ) : null;
  const gone = opened && !tab && !board.troubles.some((trouble) => trouble.tab.id === opened.id) ? `${opened.label} is no longer open.` : null;
  const note = said ?? gone;
  // What did not save comes first. Both lines sit at the foot of the screen, so only one shows.
  const dry = onCosts && onStock && tab && troubles.length === 0 ? board.notInStock.filter(({ field }) => tab.lines.some((line) => line.field === field)) : [];
  const why = dry[0]?.why;
  const dryNames = dry.filter((drink) => drink.why === why).map(({ field }) => field);

  return (
    <section className="businessTabs" aria-labelledby="business-tabs" ref={section}>
      <h2 id="business-tabs" ref={tab ? undefined : heading} tabIndex={-1}>Tabs</h2>
      {tab ? (
        <OneTab
          key={tab.id}
          tab={tab}
          money={money}
          heading={heading}
          saving={Boolean(board.saving[tab.id])}
          troubled={troubles.length > 0}
          onBack={() => show(null)}
          onChange={board.change}
          onDone={done}
        >
          {noDrinks ?? <TabDrinks prices={prices} checking={checking} currency={tabs.currency} lines={tab.lines} onAdd={(drink) => {
            // A screen reader reads a line only when its words change. The line empties here, so a drink that goes on,
            // comes off and goes on again is read out, and the count tells a second one of a kind from the first.
            setAdded("");
            void board.change(tab.id, () => ({
              type: "add", lines: [{ field: drink.field, name: drink.field, quantity: 1, unitPence: Math.round(drink.price * 100) }],
            })).then((saved) => {
              if (saved) setAdded(`Added ${drink.field}. ${saved.lines.reduce((sum, line) => sum + (line.field === drink.field ? line.quantity : 0), 0)} on this tab.`);
            });
          }} />}
          <p className="sr-only" role="status">{added}</p>
        </OneTab>
      ) : (
        <>
          {note ? <p role="status">{note}</p> : null}
          {noDrinks ?? <OpenTab onOpen={board.open} onOpened={show} />}
          {tabs.open.length > 0 ? (
            <ul className="businessTabList">
              {tabs.open.map((row) => (
                <li key={row.id}>
                  <button type="button" className="businessTabRow" onClick={() => show(row)}>
                    <span>{row.label}</span>
                    <strong>{money(row.totalPence)}</strong>
                    <small>{board.saving[row.id] ? "Saving…" : drinkCount(row.lines)}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      {dryNames.length > 0 ? (
        <div className="businessTabTroubles">
          <div className="businessRetry" role="status">
            <p>{dryNames.join(" and ")} {dryNames.length === 1 ? "doesn’t" : "don’t"} come off your stock yet. {why === "no_cost" ? "Link the cost first." : `Add ${dryNames.length === 1 ? "it" : "them"} to your stock list first.`}</p>
            <Button shape="pill" type="button" variant="secondary" onClick={why === "no_cost" ? onCosts : onStock}>{why === "no_cost" ? "Link the cost" : "Open stock"}</Button>
          </div>
        </div>
      ) : null}
      {/* A change that did not save is said where the person is looking, at the foot of the screen, and takes no focus from them. */}
      {troubles.length > 0 ? (
        <div className="businessTabTroubles">
          {troubles.map((trouble) => (
            <div key={trouble.tab.id} className="businessRetry" role="alert">
              <p>{troubleLine(trouble, money)}</p>
              {trouble.kind === "failed" && trouble.again ? <Button shape="pill" type="button" variant="secondary" onClick={trouble.again}>Try again</Button> : null}
              {trouble.kind === "price" && trouble.add ? (
                <Button shape="pill" type="button" variant="secondary" onClick={trouble.add}>
                  {trouble.lines.length === 1 && trouble.lines[0]!.now !== null ? `Add at ${money(trouble.lines[0]!.now)}` : "Add at these prices"}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** Asks only for the place. */
function OpenTab({ onOpen, onOpened }: { onOpen: Board["open"]; onOpened: (tab: ShownTab) => void }) {
  const [asking, setAsking] = useState(false);
  const [label, setLabel] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Cancel hands focus back to the button that opened the form.
  const start = useRef<HTMLButtonElement>(null);
  const cancelled = useRef(false);
  useLayoutEffect(() => {
    if (!cancelled.current) return;
    cancelled.current = false;
    start.current?.focus({ preventScroll: true });
  }, [asking]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError(null);
    const answer = await onOpen(label);
    setSending(false);
    if (typeof answer === "string") return setError(answer);
    setLabel("");
    setAsking(false);
    onOpened(answer);
  }

  if (!asking) {
    return <Button ref={start} shape="pill" type="button" variant="secondary" size="large" className="businessTabStart" onClick={() => setAsking(true)}>Open a tab</Button>;
  }
  return (
    <form className="businessTabOpen" onSubmit={(event) => void submit(event)}>
      <div className="businessField">
        <label htmlFor="business-tab-place">Table or place</label>
        <input id="business-tab-place" value={label} onChange={(event) => setLabel(event.target.value)} aria-describedby="business-tab-place-help"
          required pattern=".*\S.*" maxLength={TAB_LABEL_MAX} placeholder="Table 4" autoComplete="off" autoFocus />
        <small id="business-tab-place-help">Don’t use the guest’s name.</small>
      </div>
      <div className="businessActions">
        <Button shape="pill" type="submit" variant="secondary" size="large" disabled={sending}>{sending ? "Opening…" : "Open"}</Button>
        <Button shape="pill" type="button" variant="ghost" disabled={sending} onClick={() => { cancelled.current = true; setError(null); setAsking(false); }}>Cancel</Button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}

function OneTab({ tab, money, heading, saving, troubled, onBack, onChange, onDone, children }: {
  tab: ShownTab;
  money: (pence: number) => string;
  heading: React.RefObject<HTMLHeadingElement | null>;
  /** A change to this tab is out. */
  saving: boolean;
  /** The screen already says that a change to this tab was not written. */
  troubled: boolean;
  onBack: () => void;
  onChange: Board["change"];
  onDone: (tab: ShownTab) => void;
  children: React.ReactNode;
}) {
  // The question is about the tab as the person read it. A tab that changed since is not the one they agreed to end.
  const [asked, setAsked] = useState<{ type: "close" | "void"; revision: number } | null>(null);
  const asking = asked?.revision === tab.revision ? asked.type : null;
  const moved = asked !== null && asking === null;
  const ask = useRef<HTMLParagraphElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const voidIt = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(asking);
  useLayoutEffect(() => {
    if (wasAsking.current === asking) return;
    // A question that ends hands focus back to the button that asked it.
    const back = wasAsking.current === "void" ? voidIt.current : close.current ?? voidIt.current;
    wasAsking.current = asking;
    (asking ? ask.current : back)?.focus({ preventScroll: !asking });
  }, [asking]);

  // The line is found again when its turn comes: another change may have moved it.
  const fewer = (line: TabLine) => void onChange(tab.id, (now) => {
    const at = now.lines.findIndex((row) => row.field === line.field && row.unitPence === line.unitPence);
    if (at < 0) return null;
    return now.lines[at]!.quantity > 1 ? { type: "quantity", line: at, quantity: now.lines[at]!.quantity - 1 } : { type: "remove", line: at };
  });
  const more = (line: TabLine) => void onChange(tab.id, () => ({ type: "add", lines: [{ ...line, quantity: 1 }] }));
  const finish = async (type: "close" | "void", revision: number) => {
    // An empty tab has nothing to take money for: it is voided, never closed.
    const ended = await onChange(tab.id, (now) => (now.revision === revision && (type === "void" || now.lines.length > 0) ? { type } : null));
    if (ended && ended.status !== "open") onDone(ended);
  };

  return (
    <div className="businessTab">
      <div className="businessTabTop">
        <button type="button" className="businessLink" onClick={onBack}><ArrowLeft size={ICON_SIZE.inline} aria-hidden="true" />All tabs</button>
        {saving ? <small>Saving…</small> : null}
      </div>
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
                  {line.quantity > 1 ? <Minus size={ICON_SIZE.control} aria-hidden="true" /> : <X size={ICON_SIZE.control} aria-hidden="true" />}
                </IconButton>
                <output aria-label={`${line.quantity} ${line.field}`}>{line.quantity}</output>
                <IconButton type="button" size="large" aria-label={`One more ${line.field}`} disabled={line.quantity >= QUANTITY_MAX} onClick={() => more(line)}>
                  <Plus size={ICON_SIZE.control} aria-hidden="true" />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {moved && !troubled ? <p role="status">This tab has changed. Check it, then choose again.</p> : null}
      {/* The button that ends the tab is never where the first tap landed, so a double tap does not end it. */}
      {asking ? (
        <div className="businessActions businessTabAsk">
          <p ref={ask} tabIndex={-1}>
            {asking === "close" ? `${tab.label} comes to ${money(tab.totalPence)}.` : `Void ${tab.label}? It won’t count in tonight’s takings.`}
          </p>
          <Button shape="pill" type="button" variant="ghost" disabled={saving} onClick={() => setAsked(null)}>{asking === "close" ? "Not yet" : "Keep it"}</Button>
          <Button shape="pill" type="button" variant={asking === "close" ? "secondary" : "danger"} size="large" disabled={saving} onClick={() => void finish(asking, tab.revision)}>
            {asking === "close" ? "Close tab" : "Void tab"}
          </Button>
        </div>
      ) : (
        <div className="businessActions">
          {tab.lines.length > 0 ? <Button ref={close} shape="pill" type="button" variant="secondary" size="large" onClick={() => setAsked({ type: "close", revision: tab.revision })}>Close tab</Button> : null}
          <Button ref={voidIt} shape="pill" type="button" variant="ghost" onClick={() => setAsked({ type: "void", revision: tab.revision })}>Void</Button>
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
function TabDrinks({ prices, checking, currency, lines, onAdd }: {
  prices: BusinessRead<BusinessPrices>;
  /** The prices the pub sent that are not confirmed yet. */
  checking: number;
  currency: PriceCurrency;
  lines: readonly TabLine[];
  onAdd: (drink: Drink) => void;
}) {
  const [typed, setTyped] = useState("");
  if (!prices.data) {
    return prices.failed ? (
      <div className="businessRetry" role="status">
        <p>We couldn&apos;t load your drinks.</p>
        <Button shape="pill" type="button" variant="secondary" onClick={prices.refresh}>Try again</Button>
      </div>
    ) : <p role="status">Loading your drinks…</p>;
  }
  const { drinks } = prices.data;
  const found = drinks.filter((drink) => drink.field.toLowerCase().includes(typed.trim().toLowerCase()));
  return (
    <>
      {prices.failed ? <p role="status">These prices may be out of date.</p> : null}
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
      {checking > 0 ? <p>We’re checking {checking === 1 ? "1 price" : `${checking} prices`} you sent. A tab uses a new price once it’s confirmed.</p> : null}
    </>
  );
}
