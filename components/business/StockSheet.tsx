"use client";

import { useReducer, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { IMPORT_ROWS_MAX, IMPORT_TEXT_MAX, type BusinessImport, type StockImportLine } from "@/lib/pubImport";
import { IMPORT_OPEN, transitionImport, type ImportAnswersSent, type ImportRequest } from "@/lib/pubImportFlow";
import { formatTenths } from "@/lib/pubStock";

const NOT_READ = "We could not read that. Try again.";
const FIELDS = [["name", "Name"], ["supplier", "Supplier"], ["pack", "Pack"], ["par", "Par"], ["count", "In stock"], ["tied", "From your landlord"]] as const;
/** Enough lines to see that each column landed in the right place. */
const SHOWN = 3;

const count = (many: number, one: string) => `${many} ${one}${many === 1 ? "" : "s"}`;

/**
 * Paste a stock list or choose a CSV file, check what it reads as, then save. Nothing is saved before the
 * operator brings the lines in. The list above is read again on Done, so nothing moves while the answer is read.
 */
export default function StockSheet({ venueId, onClose }: { venueId: string; onClose: (saved: boolean) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const asks = useRef(0);
  const [flow, send] = useReducer(transitionImport, IMPORT_OPEN);
  const [text, setText] = useState("");
  /** Once open, the columns stay open while the operator corrects them. */
  const [columnsOpen, setColumnsOpen] = useState(false);
  const busy = flow.phase === "asking";

  async function ask(sheet: string, answers: ImportAnswersSent, confirm = false) {
    const id = (asks.current += 1);
    send({ type: "asked", ask: id, request: { text: sheet, answers, confirm } });
    try {
      const response = await authedActionFetch("/api/business/import", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, kind: "stock", text: sheet, ...answers, confirm }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as BusinessImport;
      if (!response.ok) return send({ type: "failed", ask: id, message: errorMessageFrom(body, NOT_READ) });
      send({ type: "answered", ask: id, read: body });
    } catch {
      send({ type: "failed", ask: id, message: NOT_READ });
    }
  }

  async function choose(file: File | undefined) {
    if (!file) return;
    if (/\.(xlsx?|numbers|ods)$/i.test(file.name)) return send({ type: "refused", message: "Save that sheet as a CSV file first, or copy its rows and paste them here." });
    if (file.size > 3 * IMPORT_TEXT_MAX) return send({ type: "refused", message: `Bring in up to ${IMPORT_ROWS_MAX} rows at a time.` });
    const sheet = await file.text();
    setText(sheet);
    void ask(sheet, {});
  }

  const shown = flow.phase === "open" || flow.phase === "saved" ? null : flow.shown;
  const read = flow.phase === "saved" ? flow.read : shown?.read;
  if (!read) {
    return (
      <form className="businessSheet" onSubmit={(event) => { event.preventDefault(); void ask(text, {}); }}>
        <label className="businessField">
          Paste your list
          <textarea value={text} onChange={(event) => setText(event.target.value)} required rows={6} maxLength={IMPORT_TEXT_MAX} autoFocus
            placeholder={"Item\tSupplier\tPack\tPar\tIn stock"} />
        </label>
        <p>Copy the rows from your spreadsheet, headings and all.</p>
        <input ref={picker} type="file" accept=".csv,.tsv,.txt,text/csv" hidden aria-label="CSV file"
          onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = ""; }} />
        <div className="businessActions">
          <Button shape="pill" type="submit" variant="secondary" size="large" disabled={busy}>{busy ? "Reading…" : "Check it"}</Button>
          <button type="button" className="businessLink" disabled={busy} onClick={() => picker.current?.click()}>Choose a CSV file</button>
          <button type="button" className="businessLink" onClick={() => onClose(false)}>Cancel</button>
        </div>
        {flow.phase === "open" && flow.error ? <p role="alert">{flow.error}</p> : null}
      </form>
    );
  }

  const lines = read.lines as (StockImportLine & { row: number })[];
  const saved = flow.phase === "saved" ? read.saved : null;
  /** The request the answer on screen came from. A change builds on it, and a save sends it again. */
  const from: Pick<ImportRequest, "text" | "answers"> = shown?.from ?? { text: "", answers: {} };
  /** While a change is on its way the fields show it. If it fails they go back to what the answer was read with. */
  const chosen = flow.phase === "asking" ? flow.request.answers : from.answers;
  const saving = flow.phase === "asking" && flow.request.confirm;
  const summary = saved
    ? [`${saved.added} added.`, saved.alreadyThere > 0 ? `${saved.alreadyThere} already on your list.` : "", saved.refused > 0 ? `${count(saved.refused, "row")} left out.` : ""]
    : read.missing.length > 0 ? ["Choose the column for each part of a line."]
      : [lines.length > 0 ? `${count(lines.length, "line")} ready.` : "No row on that sheet reads yet.", read.problems.length > 0 ? `${count(read.problems.length, "row")} left out.` : ""];
  const remap = (field: string, column: string) =>
    void ask(from.text, { ...from.answers, mapping: { ...(from.answers.mapping ?? read.mapping), [field]: column === "" ? null : Number(column) } });
  return (
    <div className="businessSheet">
      <p role="status">{summary.filter(Boolean).join(" ")}</p>
      {!saved && lines.length > 0 ? (
        <ul aria-label="Lines ready">
          {lines.slice(0, SHOWN).map((line) => (
            <li key={line.row}>
              <span>{line.name}</span>
              <p>{line.supplier} · {line.pack} · Par {formatTenths(line.parTenths)}{line.countTenths === null ? "" : ` · ${formatTenths(line.countTenths)} in stock`}</p>
            </li>
          ))}
          {lines.length > SHOWN ? <li><p>and {lines.length - SHOWN} more</p></li> : null}
        </ul>
      ) : null}
      {read.problems.length > 0 ? (
        <>
          <h3>Left out</h3>
          <ul aria-label="Rows left out">
            {read.problems.map((problem) => (
              <li key={problem.row}>
                <span>Row {problem.row}{problem.name ? ` · ${problem.name}` : ""}</span>
                <p>{problem.reason}</p>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {saved ? null : (
        <details open={columnsOpen || read.missing.length > 0} onToggle={(event) => setColumnsOpen(event.currentTarget.open)}>
          <summary>Change a column</summary>
          <div>
            {FIELDS.map(([field, label]) => (
              <label key={field} className="businessField">
                {label}
                <select value={(chosen.mapping ?? read.mapping)[field] ?? ""} disabled={busy} onChange={(event) => remap(field, event.target.value)}>
                  <option value="">Not on my sheet</option>
                  {read.columns.map((heading, at) => (
                    <option key={at} value={at}>{read.headed && heading ? heading : `Column ${at + 1}${heading ? `: ${heading}` : ""}`}</option>
                  ))}
                </select>
              </label>
            ))}
            {read.mapping.supplier === null ? (
              <label className="businessField">
                One supplier for every row
                <input defaultValue={from.answers.supplier ?? ""} maxLength={80} readOnly={busy}
                  onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                  onBlur={(event) => { if (!busy && event.target.value !== (from.answers.supplier ?? "")) void ask(from.text, { ...from.answers, supplier: event.target.value }); }} />
              </label>
            ) : null}
          </div>
        </details>
      )}
      <div className="businessActions">
        {!saved && lines.length > 0 ? (
          <Button shape="pill" type="button" variant="secondary" size="large" disabled={busy} onClick={() => void ask(from.text, from.answers, true)}>
            Bring in {count(lines.length, "line")}
          </Button>
        ) : null}
        <button type="button" className="businessLink" disabled={saving} onClick={() => onClose(saved !== null)}>{saved ? "Done" : "Cancel"}</button>
      </div>
      {flow.phase === "checked" && flow.error ? <p role="alert">{flow.error}</p> : null}
    </div>
  );
}
