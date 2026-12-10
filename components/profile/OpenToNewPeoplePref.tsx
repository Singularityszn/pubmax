"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { OPEN_TO_NEW_PEOPLE_CHANGED } from "@/lib/openToNewPeople";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { authedActionFetch, authedFetch } from "@/lib/authedFetch";
import "./openToNewPeoplePref.css";

export default function OpenToNewPeoplePref() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [accountSignal] = useState(readProviderAccountSignal);
  useEffect(() => {
    const controller = new AbortController();
    void authedFetch("/api/account", { signal: controller.signal, cache: "no-store" }, { requiresIdentity: true })
      .then(async response => {
        const body = await response.json();
        if (controller.signal.aborted || accountSignal.aborted) return;
        if (!response.ok || typeof body.openToNewPeople !== "boolean") throw new Error();
        setEnabled(body.openToNewPeople);
      }).catch(() => {
        if (!controller.signal.aborted && !accountSignal.aborted) setNotice("Your preference could not be checked. Try again.");
      });
    return () => controller.abort();
  }, [accountSignal, readAttempt]);
  async function save(value: boolean) {
    if (busy || accountSignal.aborted) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await authedActionFetch("/api/account", {
        method: "PATCH", signal: accountSignal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ openToNewPeople: value }),
      }, { requiresIdentity: true });
      const body = await response.json();
      if (accountSignal.aborted) return;
      if (!response.ok || body.openToNewPeople !== value) throw new Error();
      setEnabled(value);
      window.dispatchEvent(new Event(OPEN_TO_NEW_PEOPLE_CHANGED));
      setNotice(value ? "Open to new people is on." : "Open to new people is off.");
    } catch {
      if (!accountSignal.aborted) setNotice("Your preference could not be saved. Try again.");
    } finally { if (!accountSignal.aborted) setBusy(false); }
  }
  return <div id="open-to-new-people" className="openToNewPeoplePref">
    <h3>Open to new people</h3>
    <p>Off by default. Turn this on to see which crawl hosts welcome new faces. Your choice stays private.</p>
    <p>You choose whether to ask to join. The host decides. Your public crawls stay public, and your plans and mates stay as they are.</p>
    <p>Turning this off hides welcome labels on your crawls. Turning it back on restores labels on crawls you marked New faces welcome.</p>
    <button type="button" className="openToNewPeoplePref__switch" role="switch" aria-label="Open to new people" aria-checked={enabled === true} disabled={busy || enabled === null} onClick={() => void save(enabled !== true)}>
      <span>{busy ? "Saving…" : "Open to new people"}</span>
      <span className="openToNewPeoplePref__state" data-on={enabled === true ? "" : undefined}>{enabled === null ? "Loading" : enabled ? "On" : "Off"}</span>
    </button>
    {enabled === null && notice ? <Button variant="ghost" onClick={() => { setNotice(""); setReadAttempt(value => value + 1); }}>Retry</Button> : null}
    {notice ? <p role="status">{notice}</p> : null}
  </div>;
}
