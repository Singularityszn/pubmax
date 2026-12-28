"use client";

import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { IMPORT_TEXT_MAX, IMPORT_TOO_BIG, NOT_A_SHEET } from "@/lib/pubImport";
import { decodeSheetBytes, isSheetText } from "@/lib/sheetText";

import "./sheetPaste.css";

/** Enough of a file to tell a sheet from a picture. */
const HEAD_BYTES = 4096;

/** The text of a CSV file the pub chose, or the line that says why it is not one we read. */
export async function readSheetFile(file: File): Promise<{ text: string } | { refusal: string }> {
  if (/\.(xlsx?|numbers|ods)$/i.test(file.name)) return { refusal: "Save that sheet as a CSV file first, or copy its rows and paste them here." };
  // A picture is told that it is not a sheet, not that it is too big.
  if (!isSheetText(decodeSheetBytes(new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer())))) return { refusal: NOT_A_SHEET };
  if (file.size > 3 * IMPORT_TEXT_MAX) return { refusal: IMPORT_TOO_BIG };
  return { text: decodeSheetBytes(new Uint8Array(await file.arrayBuffer())) };
}

/** The first step of bringing a sheet in: paste the rows, or choose a file. */
export default function SheetPaste({ label, placeholder, text, busy, error, onType, onCheck, onFile, onCancel }: {
  label: string; placeholder: string; text: string; busy: boolean; error: string | null;
  onType: (text: string) => void; onCheck: () => void; onFile: (file: File) => void; onCancel: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <form className="businessSheetPaste" onSubmit={(event) => { event.preventDefault(); onCheck(); }}>
      <label className="businessField">
        {label}
        <textarea value={text} onChange={(event) => onType(event.target.value)} required rows={6} autoFocus placeholder={placeholder} />
      </label>
      <p>Copy the rows from your spreadsheet, headings and all.</p>
      <input ref={picker} type="file" accept=".csv,.tsv,.txt,text/csv" hidden aria-label="CSV file"
        onChange={(event) => { const file = event.target.files?.[0]; if (file) onFile(file); event.target.value = ""; }} />
      <div className="businessActions">
        <Button shape="pill" type="submit" variant="secondary" size="large" disabled={busy}>{busy ? "Reading…" : "Check it"}</Button>
        <button type="button" className="businessLink" disabled={busy} onClick={() => picker.current?.click()}>Choose a CSV file</button>
        <button type="button" className="businessLink" onClick={onCancel}>Cancel</button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}
