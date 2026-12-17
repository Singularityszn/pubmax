"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { formatPence } from "@/lib/formatGbp";
import { paymentProfileLink, roundTransfers } from "@/lib/roundSettlement";
import { shareNightObject } from "@/lib/shareSheet";
import { isDeletedUserHandle } from "@/lib/deletedUser";
import { personLabel } from "@/lib/handleDisplay";

type Transfers = ReturnType<typeof roundTransfers>["transfers"];

export default function RoundSettlement({ transfers, leftOut, viewer, signedIn, code }: {
  transfers: Transfers;
  leftOut: boolean;
  viewer: string;
  signedIn: boolean;
  code: string;
}) {
  // A deleted user can never pay, so nobody is asked to request money from one.
  const incoming = transfers.filter(transfer => transfer.to === viewer && !isDeletedUserHandle(transfer.from));
  return (
    <section className="roundSettlement" aria-labelledby="settle-up-heading">
      <h3 id="settle-up-heading">Settle up</h3>
      {transfers.length === 0 ? !leftOut && <p>Everyone paid their share.</p> : (
        <ul>
          {transfers.map(({ from, to, amountPence }) => (
            <li key={`${from}/${to}`}>
              <span>{personLabel(from)} pays {personLabel(to)}</span>
              <strong>{formatPence(amountPence)}</strong>
            </li>
          ))}
        </ul>
      )}
      {leftOut && <p>Payments with a deleted account are left out.</p>}
      {transfers.length > 0 && <p>Check any transfers you’ve already made.</p>}
      {incoming.length > 0 && (signedIn ? (
        <PaymentRequest incoming={incoming} />
      ) : (
        <Link prefetch={false} href={`/login?mode=signin&from=${encodeURIComponent(`/rounds/${code}`)}`}>Sign in to share your payment link</Link>
      ))}
    </section>
  );
}

function PaymentRequest({ incoming }: { incoming: Transfers }) {
  const [payer, setPayer] = useState("");
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const transfer = incoming.find(item => item.from === payer) ?? incoming[0];
  if (!transfer) return null;
  const { from, to, amountPence } = transfer;
  const amount = formatPence(amountPence);

  async function share(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const url = paymentProfileLink(link);
    if (!url) {
      setError("Use your personal monzo.me or revolut.me link without an amount.");
      return;
    }
    setBusy(true);
    try {
      const result = await shareNightObject({ title: "Round tab", text: `${personLabel(from)}, your share to pay ${personLabel(to)} is ${amount}.`, url, surface: "round" });
      if (result === "shared") setStatus("Request shared.");
      if (result === "whatsapp") setStatus("Request ready in WhatsApp.");
      if (result === "failed") setStatus("Could not open sharing. Try again.");
    } catch {
      setStatus("Could not open sharing. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details>
      <summary>Share a payment request</summary>
      <form onSubmit={share}>
        {incoming.length > 1 && (
          <label className="roundField">
            <span>Request from</span>
            <select value={from} onChange={event => { setPayer(event.target.value); setStatus(""); }}>
              {incoming.map(item => <option key={item.from} value={item.from}>{personLabel(item.from)} · {formatPence(item.amountPence)}</option>)}
            </select>
          </label>
        )}
        <label className="roundField">
          <span>Your Monzo or Revolut profile link</span>
          <input value={link} inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false}
            onChange={event => { setLink(event.target.value); setError(""); setStatus(""); }}
            aria-invalid={Boolean(error)} aria-describedby={error ? "payment-link-error payment-link-hint" : "payment-link-hint"} />
        </label>
        <p id="payment-link-hint">Use your own profile link without an amount. It goes in the request you share.</p>
        {error && <p role="alert" id="payment-link-error">{error}</p>}
        <Button type="submit" variant="secondary" disabled={busy}>Share {amount} request for {personLabel(from)}</Button>
        <p role="status">{status}</p>
      </form>
    </details>
  );
}
