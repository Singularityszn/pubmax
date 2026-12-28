"use client";

import { useEffect, useReducer, useRef } from "react";

import { authedActionFetch } from "@/lib/authedFetch";
import { transitionDownload, type ExportSheet } from "@/lib/pubDownloadFlow";
import { discardBody } from "@/lib/responseBody";
import { downloadBlob } from "@/lib/routePanelIcs";

/** Everything the pub holds with us, one CSV file for each list. */
export default function ListDownload({ venueId }: { venueId: string }) {
  const [state, send] = useReducer(transitionDownload, { phase: "ready", sheets: null });
  const current = useRef(0);
  useEffect(() => () => { current.current += 1; }, []);
  const busy = state.phase === "asking";

  async function get(sheet?: string) {
    if (busy) return;
    const attempt = ++current.current;
    send({ type: "ask", attempt });
    try {
      const query = new URLSearchParams({ venueId });
      if (sheet) query.set("sheet", sheet);
      const response = await authedActionFetch(`/api/business/export?${query}`, {}, { requiresIdentity: true });
      if (!response.ok || (sheet && !response.headers.get("content-type")?.startsWith("text/csv"))) {
        discardBody(response);
        return send({ type: "failed", attempt });
      }
      if (sheet) {
        const file = await response.blob();
        if (attempt !== current.current) return;
        downloadBlob(`pubmaxx-${sheet}.csv`, file);
        send({ type: "done", attempt });
      } else {
        const { sheets } = await response.json() as { sheets: ExportSheet[] };
        if (!Array.isArray(sheets) || !sheets.length || !sheets.every((item) => item && typeof item.title === "string" && typeof item.name === "string" && item.name)) {
          return send({ type: "failed", attempt });
        }
        send({ type: "done", attempt, sheets });
      }
    } catch {
      send({ type: "failed", attempt });
    }
  }

  return (
    <>
      {state.sheets ? state.sheets.map(({ name, title }) => (
        <button key={name} type="button" className="businessLink" disabled={busy} aria-label={`Download ${title}`} onClick={() => void get(name)}>
          {title}
        </button>
      )) : (
        <button type="button" className="businessLink" disabled={busy} onClick={() => void get()}>Download</button>
      )}
      {state.phase === "failed" ? <p role="alert">That did not download. Try again.</p> : null}
    </>
  );
}
