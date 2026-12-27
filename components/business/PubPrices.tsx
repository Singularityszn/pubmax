"use client";

import { useRef, useState } from "react";

import { useBusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { BUSINESS_SERVINGS, drinkField, priceCorrection, readTypedPrice, type BusinessPrices, type SentPrice } from "@/lib/businessPrices";
import { currencyForVenueId, currencySymbol, formatMoney, type PriceCurrency } from "@/lib/formatGbp";
import { discardBody } from "@/lib/responseBody";

import "./businessPrices.css";

const FAILED = "That did not send. Try again.";
const SHORT_LIST = 5;

const SENT: Record<SentPrice["status"], (price: string) => string> = {
  pending: (price) => `We’re checking ${price}`,
  accepted: (price) => `We confirmed ${price}`,
  declined: (price) => `We could not confirm ${price}`,
};

type Send = (field: string, price: number) => Promise<string | null>;

/** The drinks guests see. A new price goes to review and the row says how that is going. */
export default function PubPrices({ venueId }: { venueId: string }) {
  const currency = currencyForVenueId(venueId);
  const { data, failed, refresh, change } = useBusinessRead<BusinessPrices>(
    `/api/business/prices?venueId=${encodeURIComponent(venueId)}`, null);
  const [all, setAll] = useState(false);

  const send: Send = async (field, price) => {
    try {
      const response = await authedActionFetch("/api/operator-proposals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, ...priceCorrection(field, price, currency) }),
      }, { requiresIdentity: true });
      if (!response.ok) return errorMessageFrom(await response.json().catch(() => ({})), FAILED);
      discardBody(response);
    } catch {
      return FAILED;
    }
    change((held) => ({ ...held, sent: [{ field, price, status: "pending" }, ...held.sent.filter((row) => row.field !== field)] }));
    refresh();
    return null;
  };

  const listed = data?.drinks ?? [];
  const sent = data?.sent ?? [];
  // A drink the pub added shows here before it is on our list.
  const added = sent.filter((row) => !listed.some((drink) => drink.field === row.field)).map(({ field }) => ({ field, price: null }));
  const rows = [...added, ...listed];
  return (
    <section className="businessPrices" aria-labelledby="business-prices">
      <h2 id="business-prices">Prices</h2>
      {failed && !data ? (
        <div className="businessRetry" role="status">
          <p>We could not load your prices just now.</p>
          <Button shape="pill" type="button" variant="secondary" size="sm" onClick={refresh}>Try again</Button>
        </div>
      ) : !data ? <p role="status">Loading your prices…</p> : null}
      {rows.length > 0 ? (
        <ul>
          {(all ? rows : rows.slice(0, SHORT_LIST)).map(({ field, price }) => (
            <PriceRow key={field} currency={currency} field={field} price={price} sent={sent.find((row) => row.field === field)} onSend={send} />
          ))}
        </ul>
      ) : null}
      {rows.length > SHORT_LIST && !all ? (
        <button type="button" className="businessLink" onClick={() => setAll(true)}>Show all {rows.length}</button>
      ) : null}
      {data ? <AddDrink currency={currency} onSend={send} /> : null}
    </section>
  );
}

/** One button opens and closes a form, and takes focus back when the form has done its work. */
function useOpenForm() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const done = () => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  };
  return { open, done, toggle: { ref: button, type: "button" as const, className: "businessLink", "aria-expanded": open, onClick: () => setOpen(!open) } };
}

function PriceRow({ field, price, currency, sent, onSend }: { currency: PriceCurrency; field: string; price: number | null; sent: SentPrice | undefined; onSend: Send }) {
  const { open, done, toggle } = useOpenForm();
  return (
    <li>
      <span>{field}</span>
      {price === null ? null : <strong>{formatMoney(price, currency)}</strong>}
      <button {...toggle} aria-label={open ? `Cancel ${field}` : `Change ${field}`}>{open ? "Cancel" : "Change"}</button>
      {open ? <PriceForm currency={currency} label="New price" onSend={(next) => onSend(field, next)} onSent={done} />
        : sent ? <p role="status">{SENT[sent.status](formatMoney(sent.price, currency))}</p> : null}
    </li>
  );
}

function AddDrink({ onSend, currency }: { onSend: Send; currency: PriceCurrency }) {
  const { open, done, toggle } = useOpenForm();
  const [name, setName] = useState("");
  const [serving, setServing] = useState<string>(BUSINESS_SERVINGS[0]);
  const sent = () => {
    setName("");
    done();
  };
  return (
    <>
      <button {...toggle}>{open ? "Cancel" : "Add a drink"}</button>
      {open ? (
        <PriceForm currency={currency} label="Price" onSend={(price) => onSend(drinkField(name, serving), price)} onSent={sent}>
          <label className="businessField">
            Drink
            <input value={name} onChange={(event) => setName(event.target.value)} required pattern=".*\S.*" maxLength={48} autoFocus />
          </label>
          <label className="businessField">
            Serving
            <select value={serving} onChange={(event) => setServing(event.target.value)}>
              {BUSINESS_SERVINGS.map((key) => <option key={key}>{key}</option>)}
            </select>
          </label>
        </PriceForm>
      ) : null}
    </>
  );
}

function PriceForm({ label, onSend, onSent, children, currency }: {
  currency: PriceCurrency;
  label: string;
  onSend: (price: number) => Promise<string | null>;
  onSent: () => void;
  children?: React.ReactNode;
}) {
  const [typed, setTyped] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const price = readTypedPrice(typed, currency);
    if (price === null) return setError(`Type a price, like ${currencySymbol(currency)}6.20.`);
    setSending(true);
    setError(null);
    const problem = await onSend(price);
    if (problem === null) return onSent();
    setError(problem);
    setSending(false);
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      {children}
      <label className="businessField">
        {label} ({currencySymbol(currency)})
        <input
          className="businessPriceInput"
          inputMode="decimal"
          value={typed}
          onChange={(event) => { setTyped(event.target.value); setError(null); }}
          required
          maxLength={10}
          autoFocus={!children}
        />
      </label>
      <Button shape="pill" type="submit" variant="secondary" size="large" disabled={sending}>{sending ? "Sending…" : "Send"}</Button>
      {error ? <p role="alert">{error}</p> : <p>We check every price first.</p>}
    </form>
  );
}
