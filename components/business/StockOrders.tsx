"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import SaveTrouble from "@/components/business/SaveTrouble";
import {
  attemptKey, isHeld, movedOrder, onStockList, orderEntries, orderStateWords, readTypedPacks, savedOrder, withArrival, withOrder,
  type OrderEntry,
} from "@/components/business/stockLoop";
import type { StockLoop } from "@/components/business/useStockLoop";
import { Button } from "@/components/ui/button";
import { isOpenOrder, type SupplierOrder } from "@/lib/pubOrders";
import type { StockLine } from "@/lib/pubStock";
import { whatsappShareHref } from "@/lib/shareArtifacts";

import "./stockLoop.css";

const ORDERS = "/api/business/orders";
const LANDLORD = "From your landlord";
const articleId = (orderId: string) => `business-order-${orderId}`;

/**
 * What to order, and the orders the pub saved: send one, say it arrived, cancel it.
 * Before the orders table exists the drafts and their messages still work, and nothing is saved.
 */
export default function StockOrders({ venueId, lines, pubName, loop }: { venueId: string; lines: StockLine[]; pubName: string; loop: StockLoop }) {
  // Orders this screen closed keep their place until the page is opened again.
  const [stay, setStay] = useState<ReadonlySet<string>>(new Set());
  const [receiving, setReceiving] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const focusNext = useRef<string | null>(null);
  const ready = loop.orders?.ready === true;
  const { entries, earlier } = orderEntries(lines, ready ? loop.orders!.orders : [], pubName, stay);
  const uncounted = lines.filter((line) => line.countTenths === null).length;
  const { saves } = loop;

  const drafts = entries.filter((entry) => entry.kind === "draft").map((entry) => entry.id).join("\n");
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

  /** Saves a draft as an order. The key is made once here: "Try again" sends this same request. */
  async function save(entry: Extract<OrderEntry, { kind: "draft" }>): Promise<SupplierOrder | null> {
    let saved: SupplierOrder | null = null;
    const body = { venueId, supplier: entry.supplier, lines: entry.items.map((item) => ({ id: item.id, packs: item.packs })), key: attemptKey() };
    await saves.start(entry.id, { path: ORDERS, method: "POST", body }, (answer) => {
      const id = (answer as { id?: unknown } | null)?.id;
      if (typeof id !== "string") return;
      const order = savedOrder(id, entry.supplier, entry.items, now());
      saved = order;
      focusNext.current = articleId(id);
      loop.changeOrders((held) => withOrder(held, order));
    });
    return saved;
  }
  function move(order: SupplierOrder, to: "sent" | "cancelled") {
    return saves.start(order.id, { path: ORDERS, method: "PATCH", body: { venueId, id: order.id, revision: order.revision, status: to } }, () => {
      loop.changeOrders((held) => withOrder(held, movedOrder(order, to, now())));
      if (to === "cancelled") kept(order.id);
    });
  }
  function arrived(order: SupplierOrder, received: Record<string, number>) {
    const body = { venueId, id: order.id, revision: order.revision, received: Object.entries(received).map(([lineKey, packs]) => ({ lineKey, packs })) };
    return saves.start(order.id, { path: ORDERS, method: "PATCH", body }, (_, again) => {
      loop.changeOrders((held) => withOrder(held, movedOrder(order, "received", now(), received)));
      if (!again) loop.changeStock((held) => withArrival(held, received));
      kept(order.id);
      setReceiving(null);
    });
  }
  /** The pub is sending the message now, so the order is sent. A draft is saved first. Nothing more is asked. */
  async function sending(entry: OrderEntry) {
    if (!ready) return;
    const order = entry.kind === "order" ? entry.order : await save(entry);
    if (order?.status === "draft") void move(order, "sent");
  }

  return (
    <section className="businessOrders" aria-labelledby="business-orders">
      <h2 id="business-orders">To order</h2>
      {lines.length === 0 ? null
        : uncounted === lines.length ? <p>Count your stock and we list what to order.</p>
          : uncounted > 0 ? <p>{uncounted === 1 ? "1 line is" : `${uncounted} lines are`} not counted yet.</p>
            : entries.length === 0 ? <p>Nothing is under par.</p> : null}
      {entries.map((entry) => {
        const to = entry.supplier ?? LANDLORD;
        const order = entry.kind === "order" ? entry.order : null;
        const open = !order || isOpenOrder(order.status);
        const saving = saves.of(entry.id);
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
            {open && receiving !== order?.id ? (
              <div className="businessOrderSend">
                <a className="businessLink" href={whatsappShareHref(entry.message)} target="_blank" rel="noopener noreferrer" onClick={() => void sending(entry)}>WhatsApp</a>
                <a className="businessLink" href={`mailto:?subject=${encodeURIComponent(`Order from ${pubName}`)}&body=${encodeURIComponent(entry.message)}`}
                  onClick={() => void sending(entry)}>Email</a>
                <button type="button" className="businessLink" onClick={() => {
                  void navigator.clipboard.writeText(entry.message).then(() => setCopied(entry.id), () => setCopied(null));
                  void sending(entry);
                }}>{copied === entry.id ? "Copied" : "Copy"}</button>
              </div>
            ) : null}
            {!order && ready && entry.kind === "draft" ? (
              <div className="businessActions">
                <Button shape="pill" type="button" variant="secondary" size="large" disabled={held} onClick={() => void save(entry)}>
                  {saving.out ? "Saving…" : "Save this order"}
                </Button>
              </div>
            ) : null}
            {order && open && receiving !== order.id ? (
              <div className="businessActions">
                <Button shape="pill" type="button" variant="secondary" size="large" id={`${articleId(order.id)}-arrived`} disabled={held}
                  onClick={() => { setAsking(null); setReceiving(order.id); }}>It arrived</Button>
                {asking === order.id ? (
                  <div className="businessLinkRow" role="group" aria-label="Cancel this order?">
                    <span>Cancel this order?</span>
                    <button type="button" className="businessLink" autoFocus onClick={() => { focusNext.current = `${articleId(order.id)}-cancel`; setAsking(null); }}>Keep it</button>
                    <button type="button" className="businessLink" disabled={held} onClick={() => { setAsking(null); void move(order, "cancelled"); }}>Cancel it</button>
                  </div>
                ) : <button type="button" className="businessLink" id={`${articleId(order.id)}-cancel`} disabled={held} onClick={() => setAsking(order.id)}>Cancel order</button>}
              </div>
            ) : null}
            <SaveTrouble saving={saving} onAgain={() => void saves.again(entry.id)} onLeave={() => saves.leave(entry.id)} />
          </article>
        );
      })}
      {entries.some((entry) => entry.kind === "draft" || isOpenOrder(entry.order.status))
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

/** What arrived, with the packs ordered already filled in. The figures are the person's own from here: a later read never changes them. */
function ArrivalForm({ order, to, lines, busy, held, onConfirm, onBack }: {
  order: SupplierOrder; to: string; lines: readonly StockLine[]; busy: boolean; held: boolean;
  onConfirm: (received: Record<string, number>) => void; onBack: () => void;
}) {
  const [typed, setTyped] = useState<Record<string, string>>(() => Object.fromEntries(order.lines.map((line) => [line.lineKey, String(line.ordered)])));
  const packs = order.lines.map((line) => [line.lineKey, readTypedPacks(typed[line.lineKey] ?? "")] as const);
  const wrong = packs.some(([, count]) => count === null);
  return (
    <form className="businessArrival" aria-label={`What arrived, ${to}`}
      onSubmit={(event) => { event.preventDefault(); if (!wrong && !held) onConfirm(Object.fromEntries(packs) as Record<string, number>); }}>
      {order.lines.map((line, index) => (
        <label key={line.lineKey} className="businessField">
          <span>{line.name}, {line.pack}</span>
          <input value={typed[line.lineKey] ?? ""} onChange={(event) => setTyped((now) => ({ ...now, [line.lineKey]: event.target.value }))}
            onFocus={(event) => event.target.select()} required inputMode="numeric" pattern="[0-9]{1,3}" maxLength={3} autoFocus={index === 0} />
          <small>{line.ordered} ordered{onStockList(line, lines) ? "" : ". Not on your stock list now, so no stock is added."}</small>
        </label>
      ))}
      {wrong ? <p role="alert">Use whole packs, such as 2 or 0.</p> : null}
      <div className="businessActions">
        <Button shape="pill" type="submit" variant="secondary" size="large" disabled={held}>{busy ? "Saving…" : "Add to stock"}</Button>
        <button type="button" className="businessLink" onClick={onBack}>Not yet</button>
      </div>
    </form>
  );
}
