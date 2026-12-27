"use client";

import { useState } from "react";

import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import { downloadBlob } from "@/lib/routePanelIcs";

type Sheet = { name: string; title: string };

/** Everything the pub holds with us, one CSV file for each list. */
export default function ListDownload({ venueId }: { venueId: string }) {
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function get<T>(sheet: string, take: (response: Response) => Promise<T>): Promise<T | null> {
    setBusy(true);
    let got: T | null = null;
    try {
      const response = await authedActionFetch(`/api/business/export?venueId=${encodeURIComponent(venueId)}${sheet}`, {}, { requiresIdentity: true });
      if (response.ok) got = await take(response);
      else discardBody(response);
    } catch {
      // The line below says so.
    }
    setFailed(got === null);
    setBusy(false);
    return got;
  }

  return (
    <>
      {sheets ? sheets.map(({ name, title }) => (
        <button key={name} type="button" className="businessLink" disabled={busy} aria-label={`Download ${title}`}
          onClick={() => void get(`&sheet=${encodeURIComponent(name)}`, (response) => response.blob()).then((file) => { if (file) downloadBlob(`pubmaxx-${name}.csv`, file); })}>
          {title}
        </button>
      )) : (
        <button type="button" className="businessLink" disabled={busy}
          onClick={() => void get("", async (response) => (await response.json() as { sheets: Sheet[] }).sheets).then(setSheets)}>
          Download
        </button>
      )}
      {failed ? <p role="alert">That did not download. Try again.</p> : null}
    </>
  );
}
