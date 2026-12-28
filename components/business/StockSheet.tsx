"use client";

import { useEffect, useReducer, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { IMPORT_TEXT_MAX, IMPORT_TOO_BIG, NOT_A_SHEET, stockPreview, type StockImportField, type BusinessImport, type StockLineRead } from "@/lib/pubImport";
import { foldLines, FOR_EVERY_ROW, IMPORT_OPEN, isImportAnswer, listMayHaveChanged, recolumned, transitionImport, whatToChoose, type ImportAnswersSent, type ImportRequest } from "@/lib/pubImportFlow";
import { formatTenths, STOCK_LINES_MAX } from "@/lib/pubStock";
import { decodeSheetBytes, isSheetText } from "@/lib/sheetText";

const NOT_READ = "We could not read that. Try again.";
const NOT_SAVED = "That did not save. Try again.";
/** No answer came back, so the save may have landed. Bringing a sheet in again never adds a line twice. */
const SAVE_NOT_HEARD = "We did not hear back. Try again: a line that did save is not added twice.";
const FIELDS = [["name", "Name"], ["supplier", "Supplier"], ["pack", "Pack"], ["par", "Par"], ["count", "In stock"], ["tied", "From your landlord"]] as const satisfies readonly [StockImportField, string][];
/** Enough lines to see that each column landed in the right place. The rest open on request, but never a line a save changes or leaves out. */
const SHOWN = 3;
/** Enough of a file to tell a sheet from a picture. */
const HEAD_BYTES = 4096;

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
  if (read.missing.length > 0) return { words: [whatToChoose(read.missing)], bringIn: null };
  if (read.lines.length === 0) return { words: ["No row on that sheet reads yet.", leftOut], bringIn: null };
  const { fresh, held, counts, fits } = read.list;
  return {
    words: [
      fresh > 0 ? `${count(fresh, held > 0 || fits < fresh ? "new line" : "line")} ready.` : "",
      fits === fresh ? "" : fits === 0 ? `Your list is full: it holds ${STOCK_LINES_MAX} lines.` : `Your list has room for the first ${fits}.`,
      held > 0 ? `${held} already on your list.` : "",
      held === 0 ? "" : counts === 0 ? (held === 1 ? "It stays as it is." : "They stay as they are.")
        : held === 1 ? "It takes the count on your sheet." : `${counts} of them ${counts === 1 ? "takes" : "take"} the count on your sheet.`,
      leftOut,
    ],
    bringIn: fits > 0 ? `Bring in ${count(fits, "line")}` : counts > 0 ? `Bring in ${count(counts, "count")}` : null,
  };
}

/** The first step: paste the rows, or choose a file. */
function PasteBox({ text, busy, error, onType, onCheck, onFile, onCancel }: {
  text: string; busy: boolean; error: string | null;
  onType: (text: string) => void; onCheck: () => void; onFile: (file: File | undefined) => void; onCancel: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <form className="businessSheet" onSubmit={(event) => { event.preventDefault(); onCheck(); }}>
      <label className="businessField">
        Paste your list
        <textarea readOnly={busy} value={text} onChange={(event) => onType(event.target.value)} required rows={6} autoFocus
          placeholder={"Item\tSupplier\tPack\tPar\tIn stock"} />
      </label>
      <p>Copy the rows from your spreadsheet, headings and all.</p>
      <input ref={picker} type="file" accept=".csv,.tsv,.txt,text/csv" hidden aria-label="CSV file"
        onChange={(event) => { onFile(event.target.files?.[0]); event.target.value = ""; }} />
      <div className="businessActions">
        <Button shape="pill" type="submit" variant="secondary" size="large" disabled={busy}>{busy ? "Reading…" : "Check it"}</Button>
        <button type="button" className="businessLink" disabled={busy} onClick={() => picker.current?.click()}>Choose a CSV file</button>
        <button type="button" className="businessLink" onClick={onCancel}>Cancel</button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}

/** The lines a save would take. A line it changes or leaves out comes first and is never folded away. */
function LinesReady({ lines, fits }: { lines: (StockLineRead & { row: number })[]; fits: number }) {
  const list = useRef<HTMLUListElement>(null);
  const [allShown, setAllShown] = useState(false);
  const folded = foldLines(lines, fits, SHOWN);
  useEffect(() => {
    if (allShown) list.current?.focus();
  }, [allShown]);
  return (
    <ul ref={list} aria-label="Lines ready" tabIndex={-1}>
      {[...folded.always, ...folded.first, ...(allShown ? folded.more : [])].map(({ line, noRoom }) => (
        <li key={line.row}>
          <span>{line.name}</span>
          {line.onList ? <small>On your list</small> : null}
          <p>{line.supplier} · {line.pack} · {noRoom ? "Your list has no room for it" : lineNote(line)}</p>
        </li>
      ))}
      {folded.more.length > 0 && !allShown ? (
        <li><button type="button" className="businessLink" onClick={() => setAllShown(true)}>and {folded.more.length} more</button></li>
      ) : null}
    </ul>
  );
}

/**
 * Paste a stock list or choose a CSV file, check what it reads as, then save. Nothing is saved before the
 * operator brings the lines in. The list above is read again on Done, so nothing moves while the answer is read.
 */
export default function StockSheet({ venueId, onClose }: { venueId: string; onClose: (listMayHaveChanged: boolean) => void }) {
  const summaryLine = useRef<HTMLParagraphElement>(null);
  const asks = useRef(0);
  useEffect(() => () => { asks.current += 1; }, []);
  const [flow, send] = useReducer(transitionImport, IMPORT_OPEN);
  const [text, setText] = useState("");
  /** Once open, the columns stay open while the operator corrects them. */
  const [columnsOpen, setColumnsOpen] = useState(false);
  /** What is typed in a box for every row and not yet applied. A part not typed shows what the answer was read with. */
  const [typed, setTyped] = useState<{ supplier?: string; pack?: string }>({});
  const busy = flow.phase === "asking";
  const step = flow.phase === "saved" ? "saved" : flow.phase === "open" || (flow.phase === "asking" && !flow.shown) ? "open" : "checked";

  // Each step starts at its summary, for a person who does not see the screen change.
  useEffect(() => {
    if (step !== "open") summaryLine.current?.focus();
  }, [step]);

  async function ask(sheet: string, answers: ImportAnswersSent, confirm = false) {
    if (flow.phase === "saved" || flow.phase === "asking" || (confirm && flow.phase !== "checked")) return;
    if (sheet.length > IMPORT_TEXT_MAX) return send({ type: "refused", message: IMPORT_TOO_BIG });
    const id = (asks.current += 1);
    send({ type: "asked", ask: id, request: { text: sheet, answers, confirm } });
    try {
      const response = await authedActionFetch("/api/business/import", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, kind: "stock", text: sheet, ...answers, confirm, preview: confirm && flow.phase === "checked" ? stockPreview(flow.shown.read) : undefined }),
      }, { requiresIdentity: true });
      if (response.ok) {
        // A 200 that is not the import's own answer is no answer. It goes to the catch, which keeps what is on screen.
        const body: unknown = await response.json();
        if (!isImportAnswer(body, confirm)) throw new Error("The answer is not an import.");
        send({ type: "answered", ask: id, read: body });
      } else send({ type: "failed", ask: id, message: errorMessageFrom(await response.json().catch(() => ({})), confirm ? NOT_SAVED : NOT_READ) });
    } catch {
      send({ type: "failed", ask: id, message: confirm ? SAVE_NOT_HEARD : NOT_READ });
    }
    // A change that failed leaves the supplier and the pack the answer on screen was read with.
    if (asks.current === id) setTyped({});
  }

  async function choose(file: File | undefined) {
    if (!file || busy) return;
    const id = ++asks.current;
    if (/\.(xlsx?|numbers|ods)$/i.test(file.name)) return send({ type: "refused", message: "Save that sheet as a CSV file first, or copy its rows and paste them here." });
    try {
      const head = await file.slice(0, HEAD_BYTES).arrayBuffer();
      if (asks.current !== id) return;
      if (!isSheetText(decodeSheetBytes(new Uint8Array(head)))) return send({ type: "refused", message: NOT_A_SHEET });
      if (file.size > 3 * IMPORT_TEXT_MAX) return send({ type: "refused", message: IMPORT_TOO_BIG });
      const bytes = file.size <= HEAD_BYTES ? head : await file.arrayBuffer();
      if (asks.current !== id) return;
      const sheet = decodeSheetBytes(new Uint8Array(bytes));
      setText(sheet);
      void ask(sheet, {});
    } catch {
      if (asks.current === id) send({ type: "refused", message: NOT_READ });
    }
  }

  const shown = flow.phase === "open" || flow.phase === "saved" ? null : flow.shown;
  const read = flow.phase === "saved" ? flow.read : shown?.read;
  if (!read) {
    return (
      <PasteBox text={text} busy={busy} error={flow.phase === "open" ? flow.error : null} onType={(value) => { asks.current += 1; setText(value); }}
        onCheck={() => void ask(text, {})} onFile={(file) => void choose(file)} onCancel={() => onClose(false)} />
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
    void ask(from.text, recolumned(read, from.answers, field, column === "" ? null : Number(column)));
  /** The column a field shows: the operator's answer, or "choose" while the sheet could be read two ways, or what the sheet was read with. */
  const columnOf = (field: string) => (chosen.mapping && field in chosen.mapping ? chosen.mapping[field] ?? ""
    : read.missing.includes(field) ? "choose" : read.mapping[field] ?? "");
  return (
    <div className="businessSheet">
      <p ref={summaryLine} role="status" tabIndex={-1}>{summary.filter(Boolean).join(" ")}</p>
      {!saved && lines.length > 0 ? (
        <LinesReady lines={lines} fits={read.list.fits} />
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
      {!saved && read.missing.length === 0 && read.unread.length > 0 ? <p>Not read from your sheet: {read.unread.join(", ")}.</p> : null}
      {saved ? null : (
        <details open={columnsOpen || read.missing.length > 0} onToggle={(event) => setColumnsOpen(event.currentTarget.open)}>
          <summary>Change a column</summary>
          <div>
            {FIELDS.map(([field, label]) => (
              <label key={field} className="businessField">
                {label}
                <select value={columnOf(field)} disabled={busy} onChange={(event) => remap(field, event.target.value)}>
                  {columnOf(field) === "choose" ? <option value="choose" disabled>Choose a column</option> : null}
                  <option value="">Not on my sheet</option>
                  {read.columns.map((heading, at) => (
                    <option key={at} value={at}>{read.headed && heading ? heading : `Column ${at + 1}${heading ? `: ${heading}` : ""}`}</option>
                  ))}
                </select>
              </label>
            ))}
            {FOR_EVERY_ROW.map(([part, longest]) => (read.mapping[part] === null ? (
              <label key={part} className="businessField">
                One {part} for every row
                <input value={typed[part] ?? chosen[part] ?? ""} maxLength={longest} readOnly={busy} onChange={(event) => setTyped({ ...typed, [part]: event.target.value })}
                  onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                  onBlur={() => { if (!busy && typed[part] !== undefined && typed[part] !== (from.answers[part] ?? "")) void ask(from.text, { ...from.answers, [part]: typed[part] }); }} />
              </label>
            ) : null))}
          </div>
        </details>
      )}
      <div className="businessActions">
        {flow.phase === "checked" && flow.error ? (
          <button type="button" className="businessLink" onClick={() => void ask(from.text, from.answers)}>Check again</button>
        ) : null}
        {!saved && checked.bringIn ? (
          <Button shape="pill" type="button" variant="secondary" size="large" disabled={busy} onClick={() => void ask(from.text, from.answers, true)}>
            {checked.bringIn}
          </Button>
        ) : null}
        <button type="button" className="businessLink" disabled={saving}
          onClick={() => onClose(listMayHaveChanged(flow))}>{saved ? "Done" : "Cancel"}</button>
      </div>
      {flow.phase === "checked" && flow.error ? <p role="alert">{flow.error}</p> : null}
    </div>
  );
}
