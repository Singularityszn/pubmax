"use client";

import { useRef, useState } from "react";

import { DRINK_MEASURES, DRINK_MEASURE_LABEL, DRINK_MEASURE_LABEL_MAX } from "@/lib/drinkMeasure";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { roundJsonRequest, runRoundMutationForCurrentOwner, type RoundRequestIdentity } from "@/lib/roundRequest";
import type { RoundState } from "@/lib/rounds";

export type RoundPriceSharing = {
  code: string;
  handle: string;
  identity: RoundRequestIdentity;
  current: () => RoundRequestIdentity | null;
  onSaved: (state: RoundState) => void;
};

export function RoundSharePrice({ sharing, spendId, lineIndex, drink }: {
  sharing: RoundPriceSharing; spendId: string; lineIndex: number; drink: string;
}) {
  const [open, setOpen] = useState(false);
  const [measure, setMeasure] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);

  async function publish() {
    if (sending.current || !measure) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await runRoundMutationForCurrentOwner(sharing.identity, sharing.current, async () => {
        const response = await roundJsonRequest(`/api/rounds/${sharing.code}`, sharing.identity, {
          action: "sharePrice", handle: sharing.handle, spendId, lineIndex, measure, measureLabel: label,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(errorMessageFrom(data, "Could not share this price."));
        return data as RoundState;
      });
      if (result.current) sharing.onSaved(result.value);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not share this price. Try again.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (!open) return <button type="button" className="roundSecondaryBtn" onClick={() => setOpen(true)}>Share price</button>;
  return (
    <div className="roundPriceShare">
      <label className="roundField">Serving size for {drink}
        <select value={measure} onChange={(event) => setMeasure(event.target.value)} disabled={busy}>
          <option value="">Choose a serving</option>
          {DRINK_MEASURES.map((value) => <option key={value} value={value}>{DRINK_MEASURE_LABEL[value]}</option>)}
        </select>
      </label>
      {measure === "other" && <label className="roundField">Serving
        <input value={label} maxLength={DRINK_MEASURE_LABEL_MAX} disabled={busy} onChange={(event) => setLabel(event.target.value)} />
      </label>}
      <p>This price will appear on the pub’s page under your handle.</p>
      <button type="button" className="roundPrimaryBtn" disabled={busy || !measure || (measure === "other" && !label.trim())}
        onClick={() => void publish()}>{busy ? "Sharing…" : "Share price"}</button>
      <button type="button" className="roundSecondaryBtn" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
