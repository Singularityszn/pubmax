"use client";

import { useReducer, useRef, useState } from "react";

import SheetPaste from "@/components/business/SheetPaste";
import StockDate from "@/components/business/StockDate";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { currencyForVenueId, formatMoneyPence } from "@/lib/formatGbp";
import type { BusinessCosts } from "@/lib/pubCosts";
import { readTill, type TillPreview, type TillSheet } from "@/lib/pubTill";

type Match = { text: string; sheet: TillSheet; fields: string[] };
type Flow = { step: "paste"; text: string } | ({ step: "match" } & Match) | ({ step: "check"; preview: TillPreview; choices: Record<string, string> } & Match)
  | { step: "saved"; day: string };
type Action = { type: "paste"; text: string } | { type: "match"; sheet: TillSheet; text: string } | { type: "field"; index: number; field: string }
  | { type: "check"; preview: TillPreview } | { type: "choice"; key: string; value: string } | { type: "back" } | { type: "saved" };

function transition(flow: Flow, action: Action): Flow {
  if (action.type === "paste") return { step: "paste", text: action.text };
  if (action.type === "match") return { step: "match", text: action.text, sheet: action.sheet, fields: action.sheet.rows.map(row => row.sold ? "" : "Refund only") };
  if (flow.step === "match" && action.type === "field") {
    return { ...flow, fields: flow.fields.map((field, i) => i === action.index ? action.field : field) };
  }
  if ((flow.step === "match" || flow.step === "check") && action.type === "check") {
    const choices = Object.fromEntries((action.preview.questions ?? []).map(({ key, choice }) => [key, String(choice ?? "")]));
    return { ...flow, step: "check", preview: action.preview, choices };
  }
  if (flow.step === "check") {
    if (action.type === "choice") return { ...flow, choices: { ...flow.choices, [action.key]: action.value } };
    if (action.type === "back") return { step: "match", sheet: flow.sheet, fields: flow.fields, text: flow.text };
    if (action.type === "saved") return { step: "saved", day: flow.sheet.day };
  }
  return flow;
}

function TillForm({ venueId, onSaved, exit }: { venueId: string; onSaved: () => void; exit: () => void }) {
  const [flow, send] = useReducer(transition, { step: "paste", text: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asking = useRef(false);
  const matching = flow.step === "match" && flow.sheet.rows.some(row => row.sold);
  const { data, failed, refresh } = useBusinessRead<BusinessCosts>(`/api/business/costs?venueId=${encodeURIComponent(venueId)}`, null, false, !matching);
  const day = matching ? flow.sheet.day : "";
  const history = useBusinessRead<{ profit: { tabFields?: string[] } }>(
    `/api/business/day?venueId=${encodeURIComponent(venueId)}&day=${day}&profit=1`, null, false, !day,
  );
  const drinks = [...new Set([
    ...(data?.drinks.filter(drink => drink.product || drink.parts).map(drink => drink.field) ?? []),
    ...(history.data?.profit?.tabFields ?? []),
  ])];
  const currency = currencyForVenueId(venueId);
  const money = (pence: number) => formatMoneyPence(pence, currency);
  function change(action: Action) {
    setError(null);
    send(action);
  }
  function check(text: string) {
    const sheet = readTill(text, currency);
    if (typeof sheet === "string") return setError(sheet);
    change({ type: "match", text, sheet });
  }
  const questions = flow.step === "check" ? flow.preview.questions ?? [] : [];
  const answers = flow.step === "check" ? flow.choices : {};
  const needsChoice = questions.some(({ key, quantity }) => !/^\d+$/.test(answers[key] ?? "") || Number(answers[key]) > quantity);
  const recheck = needsChoice || questions.some(({ key, choice }) => Number(answers[key]) !== choice);
  async function ask() {
    if (asking.current || (flow.step !== "match" && flow.step !== "check")) return;
    asking.current = true;
    setBusy(true);
    setError(null);
    const confirm = flow.step === "check" && !recheck;
    const choices = Object.fromEntries(questions.map(({ key }) => [key, Number(answers[key])]));
    const failure = confirm ? "We couldn't check the save. Try again. A day only saves once." : "We couldn't check the report. Try again.";
    try {
      const response = await authedActionFetch("/api/business/import", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, kind: "till", fields: flow.fields, text: flow.text, choices, confirm, stamp: confirm ? flow.preview.stamp : undefined }),
      }, { requiresIdentity: true });
      const body = await response.json() as TillPreview;
      if (!response.ok || body.kind !== "till" || body.saved !== confirm || body.report?.day !== flow.sheet.day
        || !Array.isArray(body.stock) || body.report.lines?.length !== flow.fields.length || !body.stamp) {
        setError(errorMessageFrom(body, failure));
      } else if (confirm) {
        send({ type: "saved" });
        onSaved();
      } else send({ type: "check", preview: body });
    } catch {
      setError(failure);
    } finally {
      asking.current = false;
      setBusy(false);
    }
  }

  if (flow.step === "saved") return (
    <div className="businessSheet">
      <p role="status">Saved for <StockDate day={flow.day} />. See drinks profit in Tonight.</p>
      <div><Button type="button" shape="pill" variant="secondary" onClick={exit}>Done</Button></div>
    </div>
  );
  if (flow.step === "paste") return (
    <div className="businessSheet">
      <p>Use one full day from 5am to 5am, including closed tabs. Give each drink and size one row.</p>
      <p>Gross includes VAT, before refunds. Enter refunds as positive amounts, or 0. Leave out customer and card details.</p>
      <p>The headings are Day, Item, Sold, Gross and Refunds.</p>
      <SheetPaste label="Till sales" placeholder={"Day,Item,Sold,Gross,Refunds\n2026-10-05,RED250,3,18.00,1.20"}
        text={flow.text} onType={(text) => change({ type: "paste", text })} busy={busy} error={error}
        onCheck={check} onRefused={setError} onCancel={exit} />
    </div>
  );
  const ready = flow.step === "check";
  return (
    <div className="businessSheet">
      <h3>{ready ? "Check your sales" : "Match your drinks"} · <StockDate day={flow.sheet.day} /></h3>
      {matching && (failed || history.failed ? <p role="alert">We couldn&apos;t load your drinks. <button type="button" className="businessLink" onClick={() => { refresh(); history.refresh(); }}>Try again</button></p>
        : !data || (!drinks.length && !history.data) ? <p role="status">Reading your drinks…</p>
          : !drinks.length ? <p>Link your drinks to products or ingredients in Prices first.</p> : null)}
      <ul>
        {flow.sheet.rows.map((row, index) => (
          <li key={row.item}>
            {ready || !row.sold ? <span>{row.item} · {flow.fields[index]}</span> : (
              <label className="businessField">
                {row.item}
                <select disabled={busy || !drinks.length} value={flow.fields[index]}
                  onChange={(event) => change({ type: "field", index, field: event.target.value })}>
                  <option value="">Choose a drink and size</option>
                  {drinks.map(field => <option key={field} value={field}>{field}</option>)}
                </select>
              </label>
            )}
            <p>{row.sold} sold · {money(row.gross)} · {money(row.refunds)} refunded</p>
            {ready && flow.sheet.rows.length > 1 && <p>{flow.preview.report.lines[index]!.fromTabs} already on tabs</p>}
            {ready && !!flow.preview.report.lines[index]!.unverified && (
              <p>We can’t check the stock used for {flow.preview.report.lines[index]!.unverified} of these tab sales. We won’t change that stock, and its cost is unknown.</p>
            )}
          </li>
        ))}
      </ul>
      {ready && <>
        <p>{money(flow.preview.report.gross - flow.preview.report.refunds)} after refunds. {flow.preview.report.fromTabs} {flow.preview.report.fromTabs === 1 ? "drink" : "drinks"} already on tabs.</p>
        <p>Check the pours against that day’s recipes. A refund returns money only.</p>
        {questions.length > 0 && <p>These tab pours have no stock record for the ingredient shown. Check that day’s recipe. Enter 0 if you did not use it.</p>}
        {questions.map(({ key, field, ingredient, quantity }) => (
          <label key={key} className="businessField">
            {field} · {ingredient}. How many servings used it? Enter 0 to {quantity}.
            <input type="number" inputMode="numeric" min={0} max={quantity} step={1} required disabled={busy} value={answers[key] ?? ""}
              onChange={(event) => change({ type: "choice", key, value: event.target.value })} />
          </label>
        ))}
        {!recheck && flow.preview.stock.length > 0 && <ul>{flow.preview.stock.map(({ name, pack, packs, skip }) => (
          <li key={JSON.stringify([name, pack])}><span>{name} · {pack}</span>
            <p>{skip ? `No change. ${skip}` : `Take off ${Number(packs.toFixed(7))} ${packs === 1 ? "pack" : "packs"}`}</p>
          </li>
        ))}</ul>}
        {!recheck && flow.preview.report.cost === null && <p>Some drinks have no cost for this date. Profit will show as unknown.</p>}
        {!recheck && <p>This is the final report. You can only save it once.</p>}
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="businessActions">
        <Button type="button" shape="pill" size="large" disabled={busy || needsChoice || !flow.fields.every(Boolean)} onClick={() => void ask()}>
          {busy ? "Checking…" : recheck ? "Check pours" : ready ? "Save day and update stock" : "Check sales"}
        </Button>
        <button type="button" className="businessLink" disabled={busy} onClick={() => change(ready ? { type: "back" } : { type: "paste", text: flow.text })}>Back</button>
        <button type="button" className="businessLink" disabled={busy} onClick={exit}>Cancel</button>
      </div>
    </div>
  );
}

export default function TillImport({ venueId, onSaved }: { venueId: string; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  return open ? <TillForm venueId={venueId} onSaved={onSaved} exit={() => setOpen(false)} />
    : <div><button className="businessLink" type="button" onClick={() => setOpen(true)}>Bring in till sales</button></div>;
}
