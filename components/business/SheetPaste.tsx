"use client";

import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { IMPORT_TEXT_MAX, IMPORT_TOO_BIG, NOT_A_SHEET } from "@/lib/pubImport";
import { decodeSheetBytes, isSheetText } from "@/lib/sheetText";

import "./sheetPaste.css";

/** Enough of a file to tell a sheet from a picture. */
const HEAD_BYTES = 4096;

/** The text of a CSV file the pub chose, or the line that says why it is not one we read. */
async function readSheetFile(file: File): Promise<{ text: string } | { refusal: string }> {
  if (/\.(xlsx?|numbers|ods)$/i.test(file.name)) return { refusal: "Save that sheet as a CSV file first, or copy its rows and paste them here." };
  // A picture is told that it is not a sheet, not that it is too big.
  const head = await file.slice(0, HEAD_BYTES).arrayBuffer();
  if (!isSheetText(decodeSheetBytes(new Uint8Array(head)))) return { refusal: NOT_A_SHEET };
  if (file.size > 3 * IMPORT_TEXT_MAX) return { refusal: IMPORT_TOO_BIG };
  return { text: decodeSheetBytes(new Uint8Array(file.size <= HEAD_BYTES ? head : await file.arrayBuffer())) };
}

/** The first step of bringing a sheet in: paste the rows, or choose a file. */
export default function SheetPaste({ label, placeholder, text, busy, error, onType, onCheck, onRefused, onCancel }: {
  label: string; placeholder: string; text: string; busy: boolean; error: string | null;
  onType: (text: string) => void; onCheck: (sheet: string) => void; onRefused: (message: string) => void; onCancel: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const attempt = useRef(0);
  useEffect(() => () => { attempt.current += 1; }, []);

  async function choose(file: File) {
    if (busy) return;
    const id = ++attempt.current;
    const result = await readSheetFile(file).catch(() => ({ refusal: "We could not read that file. Try again." }));
    if (id !== attempt.current) return;
    if ("refusal" in result) return onRefused(result.refusal);
    onType(result.text);
    onCheck(result.text);
  }

  return (
    <form className="businessSheetPaste" onSubmit={(event) => { event.preventDefault(); attempt.current += 1; onCheck(text); }}>
      <label className="businessField">
        {label}
        <textarea value={text} readOnly={busy} onChange={(event) => { attempt.current += 1; onType(event.target.value); }} required rows={6} autoFocus placeholder={placeholder} />
      </label>
      <p>Copy the rows from your spreadsheet, with the headings.</p>
      <input ref={picker} type="file" accept=".csv,.tsv,.txt,text/csv" hidden aria-label="CSV file"
        onChange={(event) => { const file = event.target.files?.[0]; if (file) void choose(file); event.target.value = ""; }} />
      <div className="businessActions">
        <Button shape="pill" type="submit" variant="secondary" size="large" disabled={busy}>{busy ? "Reading…" : "Check it"}</Button>
        <button type="button" className="businessLink" disabled={busy} onClick={() => picker.current?.click()}>Choose a CSV file</button>
        <button type="button" className="businessLink" onClick={() => { attempt.current += 1; onCancel(); }}>Cancel</button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}
