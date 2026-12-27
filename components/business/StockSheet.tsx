"use client";

import { useEffect, useReducer, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { IMPORT_TEXT_MAX, IMPORT_TOO_BIG, type BusinessImport, type StockLineRead } from "@/lib/pubImport";
import { IMPORT_OPEN, transitionImport, type ImportAnswersSent, type ImportRequest } from "@/lib/pubImportFlow";
import { formatTenths, STOCK_LINES_MAX } from "@/lib/pubStock";
import { decodeSheetBytes } from "@/lib/sheetText";

const NOT_READ = "We could not read that. Try again.";
const NOT_SAVED = "That did not save. Try again.";
/** No answer came back, so the save may have landed. Bringing a sheet in again never adds a line twice. */
const SAVE_NOT_HEARD = "We did not hear back. Try again: a line that did save is not added twice.";
const FIELDS = [["name", "Name"], ["supplier", "Supplier"], ["pack", "Pack"], ["par", "Par"], ["count", "In stock"], ["tied", "From your landlord"]] as const;
/** Enough lines to see that each column landed in the right place. The rest open on request. */
const SHOWN = 3;

const count = (many: number, one: string) => `${many} ${one}${many === 1 ? "" : "s"}`;
const packs = (tenths: number) => `${formatTenths(tenths)} ${tenths === 10 ? "pack" : "packs"}`;

/** What a save does with a line. A line the pub holds keeps its par and its count, so the sheet's are not shown as if they would land. */
function lineNote(line: StockLineRead): string {
  if (line.onList) return line.countLands ? `Takes the count on your sheet: ${packs(line.countTenths!)}` : "Stays as it is";
  return [
    line.parTyped ? `Par ${formatTenths(line.parTenths)}` : "Par starts at 1",
    line.countTenths === null ? "" : `${packs(line.countTenths)} in stock`, line.tied ? "From your landlord" : "",
  ].filter(Boolean).join(" · ");
}

/** What the sheet reads as, against the list the pub holds. `changes` is how many lines a save would add, or counts when it adds none. */
function checkedSummary(read: BusinessImport): { words: string[]; bringIn: string | null } {
  const leftOut = read.problems.length > 0 ? `${count(read.problems.length, "row")} left out.` : "";
  if (read.missing.length > 0) return { words: ["Choose the column for each part of a line."], bringIn: null };
  if (read.lines.length === 0) return { words: ["No row on that sheet reads yet.", leftOut], bringIn: null };
  const { fresh, held, counts, fits } = read.list ?? { fresh: read.lines.length, held: 0, counts: 0, fits: read.lines.length };
  return {
    words: [
      fresh > 0 ? `${count(fresh, held > 0 || fits < fresh ? "new line" : "line")} ready.` : "",
      fits === fresh ? "" : fits === 0 ? `Your list is full: it holds ${STOCK_LINES_MAX} lines.` : `Your list has room for the first ${fits}.`,
      held > 0 ? `${held} already on your list.` : "",
      held === 0 ? "" : counts === 0 ? (held === 1 ? "It stays as it is." : "They stay as they are.")
        : `${counts} of them ${counts === 1 ? "takes" : "take"} the count on your sheet.`,
      leftOut,
    ],
    bringIn: fits > 0 ? `Bring in ${count(fits, "line")}` : counts > 0 ? `Bring in ${count(counts, "count")}` : null,
  };
}

/**
 * Paste a stock list or choose a CSV file, check what it reads as, then save. Nothing is saved before the
 * operator brings the lines in. The list above is read again on Done, so nothing moves while the answer is read.
 */
export default function StockSheet({ venueId, onClose }: { venueId: string; onClose: (listMayHaveChanged: boolean) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const summaryLine = useRef<HTMLParagraphElement>(null);
  const linesList = useRef<HTMLUListElement>(null);
  const asks = useRef(0);
  const [flow, send] = useReducer(transitionImport, IMPORT_OPEN);
  const [text, setText] = useState("");
  /** Once open, the columns stay open while the operator corrects them. */
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [allShown, setAllShown] = useState(false);
  /** What is typed in the supplier box and not yet applied. Null shows the supplier the answer was read with. */
  const [supplierTyped, setSupplierTyped] = useState<string | null>(null);
  const busy = flow.phase === "asking";
  const step = flow.phase === "saved" ? "saved" : flow.phase === "open" || (flow.phase === "asking" && !flow.shown) ? "open" : "checked";

  // Each step starts at its summary, for a person who does not see the screen change.
  useEffect(() => {
    if (step !== "open") summaryLine.current?.focus();
  }, [step]);
  useEffect(() => {
    if (allShown) linesList.current?.focus();
  }, [allShown]);

  async function ask(sheet: string, answers: ImportAnswersSent, confirm = false) {
    if (flow.phase === "saved" || (flow.phase === "asking" && flow.request.confirm)) return;
    if (sheet.length > IMPORT_TEXT_MAX) return send({ type: "refused", message: IMPORT_TOO_BIG });
    const id = (asks.current += 1);
    send({ type: "asked", ask: id, request: { text: sheet, answers, confirm } });
    try {
      const response = await authedActionFetch("/api/business/import", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, kind: "stock", text: sheet, ...answers, confirm }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as BusinessImport;
      if (response.ok) send({ type: "answered", ask: id, read: body });
      else send({ type: "failed", ask: id, message: errorMessageFrom(body, confirm ? NOT_SAVED : NOT_READ) });
    } catch {
      send({ type: "failed", ask: id, message: confirm ? SAVE_NOT_HEARD : NOT_READ });
    }
    // A change that failed leaves the supplier the answer on screen was read with.
    setSupplierTyped(null);
  }

  async function choose(file: File | undefined) {
    if (!file) return;
    if (/\.(xlsx?|numbers|ods)$/i.test(file.name)) return send({ type: "refused", message: "Save that sheet as a CSV file first, or copy its rows and paste them here." });
    if (file.size > 3 * IMPORT_TEXT_MAX) return send({ type: "refused", message: IMPORT_TOO_BIG });
    const sheet = decodeSheetBytes(new Uint8Array(await file.arrayBuffer()));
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
          <textarea value={text} onChange={(event) => setText(event.target.value)} required rows={6} autoFocus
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

  const lines = read.lines as (StockLineRead & { row: number })[];
  const saved = flow.phase === "saved" ? read.saved : null;
  /** The request the answer on screen came from. A change builds on it, and a save sends it again. */
  const from: Pick<ImportRequest, "text" | "answers"> = shown?.from ?? { text: "", answers: {} };
  /** While a change is on its way the fields show it. If it fails they go back to what the answer was read with. */
  const chosen = flow.phase === "asking" ? flow.request.answers : from.answers;
  const saving = flow.phase === "asking" && flow.request.confirm;
  const checked = checkedSummary(read);
  const summary = saved ? [
    `${saved.added} added.`, saved.alreadyThere > 0 ? `${saved.alreadyThere} already on your list.` : "",
    saved.refused > 0 ? `${count(saved.refused, "row")} left out.` : "", saved.unfinished ? "We could not finish, so a count may be missing. Look at your list." : "",
  ] : checked.words;
  const remap = (field: string, column: string) =>
    void ask(from.text, { ...from.answers, mapping: { ...(from.answers.mapping ?? read.mapping), [field]: column === "" ? null : Number(column) } });
  return (
    <div className="businessSheet">
      <p ref={summaryLine} role="status" tabIndex={-1}>{summary.filter(Boolean).join(" ")}</p>
      {!saved && lines.length > 0 ? (
        <ul ref={linesList} aria-label="Lines ready" tabIndex={-1}>
          {lines.slice(0, allShown ? lines.length : SHOWN).map((line) => (
            <li key={line.row}>
              <span>{line.name}</span>
              {line.onList ? <small>On your list</small> : null}
              <p>{line.supplier} · {line.pack} · {lineNote(line)}</p>
            </li>
          ))}
          {lines.length > SHOWN && !allShown ? (
            <li><button type="button" className="businessLink" onClick={() => setAllShown(true)}>and {lines.length - SHOWN} more</button></li>
          ) : null}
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
                <input value={supplierTyped ?? chosen.supplier ?? ""} maxLength={80} readOnly={busy} onChange={(event) => setSupplierTyped(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                  onBlur={() => { if (!busy && supplierTyped !== null && supplierTyped !== (from.answers.supplier ?? "")) void ask(from.text, { ...from.answers, supplier: supplierTyped }); }} />
              </label>
            ) : null}
          </div>
        </details>
      )}
      <div className="businessActions">
        {!saved && checked.bringIn ? (
          <Button shape="pill" type="button" variant="secondary" size="large" disabled={busy} onClick={() => void ask(from.text, from.answers, true)}>
            {checked.bringIn}
          </Button>
        ) : null}
        <button type="button" className="businessLink" disabled={saving}
          onClick={() => onClose(flow.phase === "saved" || (flow.phase === "checked" && flow.saveTried))}>{saved ? "Done" : "Cancel"}</button>
      </div>
      {flow.phase === "checked" && flow.error ? <p role="alert">{flow.error}</p> : null}
    </div>
  );
}
