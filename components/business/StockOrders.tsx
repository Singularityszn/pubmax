"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import SaveTrouble from "@/components/business/SaveTrouble";
import StockStepper from "@/components/business/StockStepper";
import { moment } from "@/components/business/moment";
import {
  arrivalsWaiting, attemptKey, isHeld, movedOrder, onStockList, orderEntries, orderStateWords, savedOrder, withOrder,
  type Arrival, type OrderEntry,
} from "@/components/business/stockLoop";
import type { StockLoop } from "@/components/business/useStockLoop";
import { lazyPanel } from "@/components/map/lazyPanel";
import { Button } from "@/components/ui/button";
import { isOpenOrder, ORDER_PACKS_MAX, type SupplierOrder } from "@/lib/pubOrders";
import { stockLineKey, type StockLine } from "@/lib/pubStock";
import { whatsappShareHref } from "@/lib/shareArtifacts";

import "./stockLoop.css";

const SupplierCompare = lazyPanel(() => import("@/components/business/SupplierCompare"), "The comparison did not load.", <p role="status">Opening prices…</p>);

const ORDERS = "/api/business/orders";
const LANDLORD = "From your landlord";
const saveId = (entry: OrderEntry) => entry.kind === "draft" ? `draft:${JSON.stringify([entry.supplier, entry.items])}` : entry.id;
const articleId = (orderId: string) => `business-order-${orderId}`;

/**
 * What to order, and the orders the pub saved: send one, say it arrived, cancel it.
 * Before the orders table exists the drafts and their messages still work, and nothing is saved.
 *
 * `hold` says why nothing new can be ordered now: a count is not saved yet, or the list holds a product twice. It is
 * empty while the list reads again. What is still to order then waits, and the orders the pub saved stay.
 * `stockBegan` is the `moment` the stock in `lines` was asked for. After an order arrived, what is still to order
 * for its lines waits for a read of the stock that was asked for after that.
 */
export default function StockOrders({ venueId, lines, stockBegan, pubName, loop, hold }: {
  venueId: string; lines: StockLine[]; stockBegan: number; pubName: string; loop: StockLoop; hold: string | null;
}) {
  // Orders this screen closed keep their place until the page is opened again.
  const [comparing, setComparing] = useState<string | null>(null);
  const [stay, setStay] = useState<ReadonlySet<string>>(new Set());
  const [receiving, setReceiving] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [copy, setCopy] = useState<{ id: string; ok: boolean } | null>(null);
  const focusNext = useRef<string | null>(null);
  const [arrivals, setArrivals] = useState<readonly Arrival[]>([]);
  const waiting = arrivalsWaiting([...arrivals, ...loop.receipts], stockBegan);
  const ready = loop.orders?.ready === true;
  const { entries, earlier } = orderEntries(lines, ready ? loop.orders!.orders : [], pubName, stay, waiting);
  const uncounted = lines.filter((line) => line.countTenths === null).length;
  const { saves } = loop;

  const drafts = entries.filter((entry) => entry.kind === "draft").map(saveId).join("\n");
  useEffect(() => saves.only("draft:", new Set(drafts.split("\n"))), [saves, drafts]);
  // A draft that is saved becomes its order, in the same place. Focus goes with it, and a step back returns to its opener.
  useLayoutEffect(() => {
    const next = focusNext.current && document.getElementById(focusNext.current);
    if (!next) return;
    focusNext.current = null;
    if (document.activeElement === document.body) next.focus({ preventScroll: true });
  });

  const now = () => new Date().toISOString();
  const kept = (id: string) => setStay((held) => new Set(held).add(id));

  /**
   * Saves a draft as an order. The key is made once here: "Try again" sends this same request.
   */
  function save(entry: Extract<OrderEntry, { kind: "draft" }>, supplier = entry.supplier) {
    const body = { venueId, supplier, insteadOf: supplier === entry.supplier ? undefined : entry.supplier, lines: entry.items.map((item) => ({ id: item.id, packs: item.packs, lineKey: stockLineKey(item.name, item.pack) })), key: attemptKey() };
    void saves.start(saveId(entry), { path: ORDERS, method: "POST", body }, (answer) => {
      const id = (answer as { id?: unknown } | null)?.id;
      if (typeof id !== "string") return;
      const order = savedOrder(id, supplier, entry.items, now());
      focusNext.current = articleId(id);
      loop.changeOrders((held) => withOrder(held, order));
      setComparing(null);
    });
  }
  function move(order: SupplierOrder, to: "sent" | "cancelled") {
    return saves.start(order.id, { path: ORDERS, method: "PATCH", body: { venueId, id: order.id, revision: order.revision, status: to } }, () => {
      loop.changeOrders((held) => withOrder(held, movedOrder(order, to, now())));
      if (to === "cancelled") kept(order.id);
    });
  }
  function arrived(order: SupplierOrder, received: Record<string, number>) {
    const body = { venueId, id: order.id, revision: order.revision, received: Object.entries(received).map(([lineKey, packs]) => ({ lineKey, packs })) };
    // The answer does not say whether this request booked the packs or another phone did first. So the screen adds
    // nothing itself: the read after the save brings what each line holds. Until it lands, no draft asks for these lines.
    return saves.start(order.id, { path: ORDERS, method: "PATCH", body }, () => {
      const keys = Object.entries(received).filter(([, packs]) => packs > 0).map(([lineKey]) => lineKey);
      setArrivals((held) => [...held.filter((arrival) => arrival.at > stockBegan), { keys, at: moment() }]);
      loop.changeOrders((held) => withOrder(held, movedOrder(order, "received", now(), received)));
      kept(order.id);
      setReceiving(null);
    });
  }
  // Opening a share sheet or copying an order cannot tell us if the supplier got it.
  function keepDraft(entry: OrderEntry) {
    if (ready && entry.kind === "draft") save(entry);
  }

  function compare(entry: OrderEntry, item: string, held: boolean) {
    if (!ready || entry.kind !== "draft" || entry.supplier === null) return null;
    return (
      <>
        <button type="button" className="businessLink" aria-expanded={comparing === item} disabled={held}
          onClick={() => setComparing(comparing === item ? null : item)}>{comparing === item ? "Close comparison" : "Compare suppliers"}</button>
        {comparing === item && <SupplierCompare key={item} venueId={venueId} items={entry.items} held={held}
          onSave={(supplier) => save(entry, supplier)} />}
      </>
    );
  }

  // Until the orders are read, nobody knows what is already ordered. So no draft shows, and no message goes out with no record.
  const wait = hold ?? (loop.orders === null ? "" : null);
  const shown = wait === null ? entries : entries.filter((entry) => entry.kind === "order");
  if (wait === "" && !loop.ordersFailed && shown.length === 0 && earlier.length === 0) return null;
  return (
    <section className="businessOrders" aria-labelledby="business-orders">
      <h2 id="business-orders" tabIndex={-1}>To order</h2>
      {loop.ordersFailed ? (
        <div className="businessRetry" role="status">
          <p>We could not load your orders just now.</p>
          <Button shape="pill" type="button" variant="secondary" onClick={loop.readAgain}>Try again</Button>
        </div>
      ) : null}
      {wait !== null ? (wait ? <p role="status">{wait}</p> : null)
        : lines.length === 0 ? null
          : uncounted === lines.length ? <p>Count your stock and we list what to order.</p>
            : uncounted > 0 ? <p>{uncounted === 1 ? "1 line is" : `${uncounted} lines are`} not counted yet.</p>
              : entries.length === 0 ? <p>Nothing is under par.</p> : null}
      {shown.map((entry) => {
        const to = entry.supplier ?? LANDLORD;
        const order = entry.kind === "order" ? entry.order : null;
        const open = !order || isOpenOrder(order.status);
        const showActions = open && receiving !== order?.id;
        const item = saveId(entry);
        const saving = saves.of(item);
        const held = isHeld(saving);
        return (
          <article key={entry.id} id={order ? articleId(order.id) : undefined} aria-label={order ? `${to}, ${orderStateWords(order)}` : to} data-home tabIndex={-1}>
            <h3>{to}</h3>
            {order ? <p className="businessOrderState">{orderStateWords(order)}</p> : null}
            {order && open && receiving === order.id ? (
              <ArrivalForm order={order} to={to} lines={lines} busy={saving.out} held={held}
                onConfirm={(received) => void arrived(order, received)} onBack={() => { focusNext.current = `${articleId(order.id)}-arrived`; setReceiving(null); }} />
            ) : (
              <ul>
                {order ? order.lines.map((line) => (
                  <li key={line.lineKey}>
                    <strong>{line.received ?? line.ordered}</strong>
                    <span>{line.name}, {line.pack}{line.received !== null && line.received !== line.ordered ? ` · ${line.ordered} ordered` : ""}</span>
                  </li>
                )) : entry.kind === "draft" ? entry.items.map((item) => <li key={item.id}><strong>{item.packs}</strong><span>{item.name}, {item.pack}</span></li>) : null}
              </ul>
            )}
            {compare(entry, item, held)}
            {showActions && comparing !== item ? (
              <OrderActions markSent={order && order.status === "draft" ? () => void move(order, "sent") : null}
                whatsapp={(className, words) => (
                  <a className={className} href={whatsappShareHref(entry.message)} target="_blank" rel="noopener noreferrer" onClick={() => keepDraft(entry)}>{words}</a>
                )}
                email={<a className="businessLink" href={`mailto:?subject=${encodeURIComponent(`Order from ${pubName}`)}&body=${encodeURIComponent(entry.message)}`}
                  onClick={() => keepDraft(entry)}>Email</a>}
                copy={<button type="button" className="businessLink" disabled={held} onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(entry.message);
                  } catch {
                    setCopy({ id: item, ok: false });
                    return;
                  }
                  setCopy({ id: item, ok: true });
                  keepDraft(entry);
                }}>{copy?.id === item && copy.ok ? "Copied" : "Copy"}</button>}
                save={!order && ready ? () => save(entry as Extract<OrderEntry, { kind: "draft" }>) : null} saving={saving.out} held={held}
                arrived={order ? { id: `${articleId(order.id)}-arrived`, onClick: () => { setAsking(null); setReceiving(order.id); } } : null}
                cancel={!order ? null : asking === order.id ? (
                  <div className="businessLinkRow" role="group" aria-label="Cancel this order?">
                    <span>Cancel this order?</span>
                    <button type="button" className="businessLink" autoFocus onClick={() => { focusNext.current = `${articleId(order.id)}-cancel`; setAsking(null); }}>Keep it</button>
                    <button type="button" className="businessLink" disabled={held} onClick={() => { setAsking(null); void move(order, "cancelled"); }}>Cancel it</button>
                  </div>
                ) : <button type="button" className="businessLink" id={`${articleId(order.id)}-cancel`} disabled={held} onClick={() => setAsking(order.id)}>Cancel order</button>} />
            ) : null}
            {showActions && copy?.id === item && !copy.ok ? <p role="alert">We could not copy the order. Try again or use Email.</p> : null}
            <SaveTrouble saving={saving} onAgain={() => void saves.again(item)} onLeave={() => saves.leave(item)} />
          </article>
        );
      })}
      {shown.some((entry) => entry.kind === "draft" || isOpenOrder(entry.order.status))
        ? <p>You send each order. We never place an order, contact a supplier or handle money.</p> : null}
      {earlier.length > 0 ? (
        <details className="businessEarlier">
          <summary>Earlier orders</summary>
          <ul>
            {earlier.map((order) => (
              <li key={order.id}>
                <span>{order.supplier ?? LANDLORD}</span>
                <p>{orderStateWords(order)} · {order.lines.map((line) => `${line.received ?? line.ordered} x ${line.name}`).join(", ")}</p>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

/**
 * The controls of one open order or draft. The main button is the likely next step: save a draft, send a saved order,
 * say that a sent order arrived. The rest are quiet links.
 */
function OrderActions({ markSent, whatsapp, email, copy, save, saving, held, arrived, cancel }: {
  markSent: (() => void) | null; whatsapp: (className: string | undefined, words: string) => ReactNode; email: ReactNode; copy: ReactNode;
  save: (() => void) | null; saving: boolean; held: boolean; arrived: { id: string; onClick: () => void } | null; cancel: ReactNode;
}) {
  if (markSent && arrived) {
    return (
      <>
        <div className="businessActions">
          <Button asChild shape="pill" variant="secondary" size="large">{whatsapp(undefined, "Send by WhatsApp")}</Button>
        </div>
        <div className="businessOrderSend">
          {email}{copy}
          <button type="button" className="businessLink" disabled={held} onClick={markSent}>Mark as sent</button>
          <button type="button" className="businessLink" id={arrived.id} disabled={held} onClick={arrived.onClick}>It arrived</button>
          {cancel}
        </div>
      </>
    );
  }
  return (
    <>
      <div className="businessOrderSend">{whatsapp("businessLink", "WhatsApp")}{email}{copy}</div>
      {save || arrived ? (
        <div className="businessActions">
          {save ? <Button shape="pill" type="button" variant="secondary" size="large" disabled={held} onClick={save}>{saving ? "Saving…" : "Save this order"}</Button> : null}
          {arrived ? <Button shape="pill" type="button" variant="secondary" size="large" id={arrived.id} disabled={held} onClick={arrived.onClick}>It arrived</Button> : null}
          {cancel}
        </div>
      ) : null}
    </>
  );
}

/** What arrived, with the packs ordered already set. The figures are the person's own from here: a later read never changes them. */
function ArrivalForm({ order, to, lines, busy, held, onConfirm, onBack }: {
  order: SupplierOrder; to: string; lines: readonly StockLine[]; busy: boolean; held: boolean;
  onConfirm: (received: Record<string, number>) => void; onBack: () => void;
}) {
  const [packs, setPacks] = useState<Record<string, number>>(() => Object.fromEntries(order.lines.map((line) => [line.lineKey, line.ordered])));
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.focus({ preventScroll: true }), []);
  return (
    <form ref={form} className="businessArrival" aria-label={`What arrived, ${to}`} tabIndex={-1}
      onSubmit={(event) => { event.preventDefault(); if (!held) onConfirm(Object.fromEntries(order.lines.map((line) => [line.lineKey, packs[line.lineKey] ?? 0]))); }}>
      {order.lines.map((line) => {
        const count = packs[line.lineKey] ?? 0;
        return (
          <div key={line.lineKey} className="businessArrivalLine">
            <span>{line.name}, {line.pack}</span>
            <StockStepper label={`${line.ordered} ordered`} value={String(count)} fewer={`One fewer ${line.name} arrived`} more={`One more ${line.name} arrived`}
              atFloor={held || count === 0} atCeiling={held || count >= ORDER_PACKS_MAX}
              onStep={(by) => setPacks((now) => ({ ...now, [line.lineKey]: Math.min(ORDER_PACKS_MAX, Math.max(0, (now[line.lineKey] ?? 0) + by)) }))} />
            {onStockList(line, lines) ? null : <small>Not on your stock list now, so no stock is added.</small>}
          </div>
        );
      })}
      <div className="businessActions">
        <Button shape="pill" type="submit" variant="secondary" size="large" disabled={held}>{busy ? "Saving…" : "Add to stock"}</Button>
        <button type="button" className="businessLink" onClick={onBack}>Not yet</button>
      </div>
    </form>
  );
}
