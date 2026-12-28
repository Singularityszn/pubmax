"use client";

import { useEffect, useId, useMemo, useReducer, useRef, useState } from "react";

import SheetPaste from "@/components/business/SheetPaste";
import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { COST_COLUMN_MAX, unitsInPack, COST_ROLES, COST_SHEET_SEPARATORS, COST_SHEET_SKIP_MAX, readCostSheet, shownOf, type CostRole, type CostSheetAnswers, type CostSheetRead, type CostSheetSeparator } from "@/lib/costSheet";
import { answersFrom, asksFigures, COST_SHEET_OPEN, costLineWords, costsMayHaveChanged, transitionCostSheet, withAnswer, withRole, type CostSheetDraft } from "@/lib/costSheetFlow";
import { resplitCostSheet, suggestCostSheet } from "@/lib/costSheetSuggest";
import type { PriceCurrency } from "@/lib/formatGbp";
import { londonDayKey } from "@/lib/londonHour";
import { packFromWords } from "@/lib/packMaths";
import { VAT_PERCENT } from "@/lib/pubCosts";
import { IMPORT_ROWS_MAX, IMPORT_TEXT_MAX, IMPORT_TOO_BIG, NOT_A_SHEET, type ImportSaved } from "@/lib/pubImport";
import { isSheetText, readSheetRows, type SheetRow } from "@/lib/sheetText";

const NOT_SAVED = "That did not save. Try again.";
/** No answer came back, so the save may have landed. The same attempt is never stored twice. */
const SAVE_NOT_HEARD = "We did not hear back. Try again: a cost that did save is not added twice.";
const ROLE: Record<CostRole, string> = { product: "Product", pack: "Pack", inPack: "Number in a pack", cost: "Cost", supplier: "Supplier", quantity: "How many", date: "Date" };
const SPLIT: Record<CostSheetSeparator, string> = { "\t": "Tabs", ",": "Commas", ";": "Semicolons" };
/** Rows of costs shown under the headings: enough to see what each column holds. */
const PEEK = 3;
const HEADING_MAX = 40;
/** A list longer than this has "Bring in" above it too, so the control is not screens below the questions. */
const LONG_LIST = 20;

const count = (many: number, one: string) => `${many} ${one}${many === 1 ? "" : "s"}`;

type Answer = (change: Parameters<typeof withAnswer>[1]) => void;

/** The first rows of the sheet as the pub wrote them, with what each column holds above it. */
function Columns({ rows, draft, saving, answer, onRole, onSplit }: { rows: SheetRow[]; draft: CostSheetDraft; saving: boolean; answer: Answer; onRole: (column: number, role: CostRole | null) => void; onSplit: (separator: CostSheetSeparator) => void }) {
  /** The heading a column has on the sheet: the cell in the row above the first cost. */
  const heading = (column: number) => (rows[draft.skip - 1]?.cells[column] ?? "").slice(0, HEADING_MAX);
  return (
    <>
      <div className="businessCostSheetCells" role="region" aria-label="The first rows of your sheet" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <td />
              {draft.roles.map((role, column) => (
                <th key={column} scope="col">
                  <select aria-label={`Column ${column + 1}${heading(column) ? `, ${heading(column)},` : ""} holds`} value={role ?? ""} disabled={saving} data-used={role !== null}
                    onChange={(event) => onRole(column, COST_ROLES.find((part) => part === event.target.value) ?? null)}>
                    <option value="">Not used</option>
                    {COST_ROLES.map((part) => <option key={part} value={part}>{ROLE[part]}</option>)}
                  </select>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, draft.skip + PEEK).map((row, at) => (
              <tr key={row.row} data-above={at < draft.skip}>
                <th scope="row">{row.row}</th>
                {draft.roles.map((_, column) => <td key={column}>{row.cells[column] ?? ""}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="businessCostSheetStart">
        <label className="businessField">
          First cost is on row
          <select value={draft.skip} disabled={saving} onChange={(event) => answer({ skip: Number(event.target.value) })}>
            {rows.slice(0, COST_SHEET_SKIP_MAX + 1).map((row, at) => <option key={row.row} value={at}>{row.row}</option>)}
          </select>
        </label>
        <label className="businessField">
          Cells are split by
          <select value={draft.separator} disabled={saving} onChange={(event) => onSplit(COST_SHEET_SEPARATORS.find((mark) => mark === event.target.value) ?? draft.separator)}>
            {COST_SHEET_SEPARATORS.map((mark) => <option key={mark} value={mark}>{SPLIT[mark]}</option>)}
          </select>
        </label>
      </div>
    </>
  );
}

/**
 * What no column says, and the questions no heading answers: what the cost is for, whether VAT is in it and, when a
 * figure holds a comma, what the comma is. NO ANSWER STARTS CHOSEN.
 */
function Questions({ draft, example, today, saving, commas, answer }: { draft: CostSheetDraft; example: string | undefined; today: string; saving: boolean; commas: boolean; answer: Answer }) {
  const group = useId();
  return (
    <>
      {draft.roles.includes("pack") ? null : (
        <label className="businessField">
          One pack for every row
          <input value={draft.pack} maxLength={40} readOnly={saving} placeholder="11 gal keg" onChange={(event) => answer({ pack: event.target.value })} />
        </label>
      )}
      {draft.roles.includes("supplier") ? null : (
        <label className="businessField">
          Supplier of these costs
          <input value={draft.supplier} maxLength={80} readOnly={saving} onChange={(event) => answer({ supplier: event.target.value })} />
        </label>
      )}
      {draft.roles.includes("date") ? null : (
        <label className="businessField">
          Date of these costs
          <input type="date" value={draft.date} max={today} readOnly={saving} onChange={(event) => answer({ date: event.target.value })} />
        </label>
      )}
      <fieldset className="businessCostSheetAsk" disabled={saving}>
        <legend>This cost is for</legend>
        <div className="businessChoices">
          <label>
            <input type="radio" name={`${group}-for`} checked={draft.costFor === "pack"} onChange={() => answer({ costFor: "pack" })} />
            One pack{example ? `, like ${example}` : ""}
          </label>
          <label>
            <input type="radio" name={`${group}-for`} checked={draft.costFor === "unit"} onChange={() => answer({ costFor: "unit" })} />
            One single bottle or can
          </label>
          <label>
            <input type="radio" name={`${group}-for`} checked={draft.costFor === "row"} onChange={() => answer({ costFor: "row" })} />
            All the packs on the row
          </label>
        </div>
      </fieldset>
      <fieldset className="businessCostSheetAsk" disabled={saving}>
        <legend>VAT</legend>
        <div className="businessChoices">
          <label>
            <input type="radio" name={`${group}-vat`} checked={draft.vat === "out"} onChange={() => answer({ vat: "out" })} />
            Not in these costs
          </label>
          {/* The rate stays beside the answer it belongs to. */}
          <span className="businessCostSheetRate">
            <label>
              <input type="radio" name={`${group}-vat`} checked={draft.vat === "in"} onChange={() => answer({ vat: "in" })} />
              In these costs at
            </label>
            <span>
              <input aria-label="VAT rate, percent" inputMode="decimal" maxLength={4} value={draft.vatPercent} onChange={(event) => answer({ vatPercent: event.target.value })} />
              %
            </span>
          </span>
        </div>
      </fieldset>
      {commas ? (
        <fieldset className="businessCostSheetAsk" disabled={saving}>
          <legend>This sheet writes one thousand two hundred and a half as</legend>
          <div className="businessChoices">
            <label>
              <input type="radio" name={`${group}-figures`} checked={draft.figures === "point"} onChange={() => answer({ figures: "point" })} />
              1,200.50
            </label>
            <label>
              <input type="radio" name={`${group}-figures`} checked={draft.figures === "comma"} onChange={() => answer({ figures: "comma" })} />
              1.200,50
            </label>
          </div>
        </fieldset>
      ) : null}
    </>
  );
}

/** The rows left out, each with its reason, then EVERY LINE AS IT WILL BE STORED. No line is stored that was not on screen. */
function Lines({ read, answers, written, currency }: { read: CostSheetRead; answers: CostSheetAnswers; written: (row: number) => string; currency: PriceCurrency }) {
  return (
    <>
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
      {read.lines.length > 0 ? (
        <>
          <h3>As they will be stored</h3>
          <ul aria-label="Costs ready">
            {read.lines.map((line) => {
              const words = costLineWords(line, written(line.row), answers, currency);
              return (
                <li key={line.row}>
                  <span>{words.name}</span>
                  <strong>{words.each}</strong>
                  <p>{words.rest}</p>
                  {words.worked ? <p>{words.worked}</p> : null}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </>
  );
}

/**
 * Paste a sheet of supplier costs or choose its CSV file, say what each column holds, what the cost is for and
 * whether VAT is in it, then bring the lines in. Only what a column holds starts chosen, from the headings. The lines on screen are worked out here by the function the
 * server runs, from the same answers the request carries. Nothing is stored before "Bring in".
 */
export default function CostSheet({ venueId, currency, onClose }: { venueId: string; currency: PriceCurrency; onClose: (costsMayHaveChanged: boolean) => void }) {
  const head = useRef<HTMLHeadingElement>(null);
  const done = useRef<HTMLParagraphElement>(null);
  /** True while a save is out, so a second tap in the same moment sends nothing. */
  const out = useRef(false);
  const [flow, send] = useReducer(transitionCostSheet, COST_SHEET_OPEN);
  const [text, setText] = useState("");
  /** The day the lines are checked against. It is read again when a save fails, so a sheet left open past midnight reads as the server reads it. */
  const [today, setToday] = useState(() => londonDayKey(Date.now()));
  const step = flow.phase === "saving" ? "checked" : flow.phase;

  // Each step starts at its first line, for a person who does not see the screen change.
  useEffect(() => {
    (step === "saved" ? done : head).current?.focus();
  }, [step]);

  const sheet = flow.phase === "checked" || flow.phase === "saving" ? flow.text : null;
  const draft = flow.phase === "checked" || flow.phase === "saving" ? flow.draft : null;
  const worked = useMemo(() => {
    if (sheet === null || draft === null) return null;
    const rows = readSheetRows(sheet, draft.separator);
    const answers = answersFrom(draft, rows);
    const read = "needs" in answers ? null : readCostSheet(sheet, answers, today, currency);
    return { rows, answers, read: read && "lines" in read ? read : null };
  }, [sheet, draft, today, currency]);

  function open(pasted: string) {
    if (pasted.length > IMPORT_TEXT_MAX) return send({ type: "refused", message: IMPORT_TOO_BIG });
    if (!isSheetText(pasted)) return send({ type: "refused", message: NOT_A_SHEET });
    send({ type: "opened", text: pasted, draft: suggestCostSheet(pasted, VAT_PERCENT[currency]) });
  }

  async function save() {
    if (flow.phase !== "checked" || out.current || !worked?.read || "needs" in worked.answers) return;
    // The key belongs to the attempt: a retry of the same answers sends the key it had.
    const key = flow.key ?? crypto.randomUUID();
    out.current = true;
    send({ type: "save", key });
    try {
      const response = await authedActionFetch("/api/business/import", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, kind: "costs", text: flow.text, ...worked.answers, key, shown: { ...shownOf(worked.read.lines), day: today } }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { kind?: string; saved?: ImportSaved };
      const saved = body?.saved;
      if (response.ok && body?.kind === "costs" && saved && saved.unfinished === false
        && [saved.added, saved.alreadyThere].every((n) => Number.isSafeInteger(n) && n >= 0)
        && saved.added + saved.alreadyThere === worked.read.lines.length && saved.refused === worked.read.problems.length) {
        send({ type: "saved", key, saved });
      } else send({ type: "failed", key, message: response.ok ? SAVE_NOT_HEARD : errorMessageFrom(body, NOT_SAVED) });
    } catch {
      send({ type: "failed", key, message: SAVE_NOT_HEARD });
    }
    out.current = false;
    setToday(londonDayKey(Date.now()));
  }

  if (flow.phase === "open") {
    return (
      <SheetPaste label="Paste your costs" placeholder={"Product\tPack\tCost"} text={text} busy={false} error={flow.error}
        onType={setText} onCheck={open} onRefused={(message) => send({ type: "refused", message })} onCancel={() => onClose(false)} />
    );
  }
  if (flow.phase === "saved") {
    const { added, alreadyThere, refused } = flow.saved;
    return (
      <div className="businessCostSheet">
        <p ref={done} role="status" tabIndex={-1}>
          {[`${count(added, "cost")} added.`, alreadyThere > 0 ? `${alreadyThere} already in your costs.` : "", refused > 0 ? `${count(refused, "row")} left out.` : ""].filter(Boolean).join(" ")}
        </p>
        <div className="businessActions">
          <Button shape="pill" type="button" variant="secondary" size="large" onClick={() => onClose(true)}>Done</Button>
        </div>
      </div>
    );
  }
  if (!worked || !draft) return null;

  const { rows, answers, read } = worked;
  const saving = flow.phase === "saving";
  // Every change goes through the flow, which takes back each answer the change is about.
  const answer: Answer = (change) => send({ type: "answered", draft: withAnswer(draft, change) });
  const packColumn = draft.roles.indexOf("pack");
  const costColumn = draft.roles.indexOf("cost");
  const inPackColumn = draft.roles.indexOf("inPack");
  // A pack as it will be stored, for the example beside "One pack": the number in a pack goes in front of a size that has none.
  const packs = rows.slice(draft.skip).map((row) => {
    const pack = packColumn === -1 ? draft.pack.trim() : row.cells[packColumn] ?? "";
    const inPack = unitsInPack(row.cells[inPackColumn] ?? "") ?? 1;
    return pack && inPack > 1 && packFromWords(pack)?.units === 1 ? `${inPack} x ${pack}` : pack;
  }).filter(Boolean);
  const written = new Map(rows.map((row) => [row.row, row.cells[costColumn] ?? ""]));
  // A sheet over the limit is told so here. The server would refuse it whole.
  const shown = read && read.rowCount <= IMPORT_ROWS_MAX ? read : null;
  const leftOut = shown && shown.problems.length > 0 ? `${count(shown.problems.length, "row")} left out.` : "";
  const summary = "needs" in answers ? `${count(answers.needs.length, "answer")} to give before your costs show.`
    : !shown ? `Bring in up to ${IMPORT_ROWS_MAX} rows at a time. This sheet has ${read?.rowCount}.`
      : shown.lines.length === 0 ? `No row on that sheet reads yet. ${leftOut}` : `${count(shown.lines.length, "cost")} ready. ${leftOut}`;
  const error = flow.phase === "checked" ? flow.error : null;
  const bringIn = shown && shown.lines.length > 0 ? (
    <Button shape="pill" type="button" variant="secondary" size="large" disabled={saving} onClick={() => void save()}>
      {saving ? "Bringing in…" : `Bring in ${count(shown.lines.length, "cost")}`}
    </Button>
  ) : null;
  return (
    <div className="businessCostSheet">
      <h3 ref={head} tabIndex={-1}>What each column holds</h3>
      {/* Other cells are other columns, so the starting values are read again. What was typed stays. */}
      {rows.some((row) => row.cells.length > COST_COLUMN_MAX) ? <p>Only the first {COST_COLUMN_MAX} columns are available. Move any columns you need to the left.</p> : null}
      <Columns rows={rows} draft={draft} saving={saving} answer={answer}
        onRole={(column, role) => send({ type: "answered", draft: withRole(draft, column, role) })}
        onSplit={(separator) => send({ type: "answered", draft: resplitCostSheet(flow.text, VAT_PERCENT[currency], separator, draft) })} />
      <Questions draft={draft} example={packs.find((pack) => (packFromWords(pack)?.units ?? 1) > 1) ?? packs[0]} today={today} saving={saving} commas={asksFigures(draft, rows)} answer={answer} />
      <p role="status">{summary}</p>
      {/* The same control as under the list. */}
      {shown && shown.lines.length > LONG_LIST ? <div className="businessActions">{bringIn}</div> : null}
      {"needs" in answers ? (
        <ul className="businessCostSheetNeeds" aria-label="Still to answer">
          {answers.needs.map((need) => <li key={need}>{need}</li>)}
        </ul>
      ) : shown ? <Lines read={shown} answers={answers} written={(row) => written.get(row) ?? ""} currency={currency} /> : null}
      <div className="businessActions">
        {bringIn}
        <button type="button" className="businessLink" disabled={saving} onClick={() => onClose(costsMayHaveChanged(flow))}>
          {flow.phase === "checked" && flow.saveTried ? "Close" : "Cancel"}
        </button>
      </div>
      {error ? <p role="alert">{error}</p> : <p>Nothing is saved until you press Bring in.</p>}
    </div>
  );
}
