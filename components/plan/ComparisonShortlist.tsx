"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import { trackEvent } from "@/lib/analytics";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionJson } from "@/lib/authedFetch";
import { parseComparisonVenueIds } from "@/lib/pubComparison";
import type { ShortlistOption } from "@/lib/planShortlist";
import ShortlistDrinkComparison from "./ShortlistDrinkComparison";
import { ShortlistOptionDetails } from "./PlanShortlistCard";

export default function ComparisonShortlist({ comparison }: { comparison: string }) {
  const router = useRouter();
  const ids = parseComparisonVenueIds(comparison.split(","));
  const valid = !!ids && ids.length >= 2;
  const [options, setOptions] = useState<ShortlistOption[] | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const attempt = useRef<{ key: string; startTime: string } | null>(null);
  const submitting = useRef(false);
  const publication = useRef<AbortController | null>(null);

  useEffect(() => () => publication.current?.abort(), []);

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    void fetch(`/api/plans/shortlist?comparison=${encodeURIComponent(comparison)}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as { options?: ShortlistOption[] };
        if (!response.ok || !Array.isArray(body.options)) throw new Error();
        if (!controller.signal.aborted) setOptions(body.options);
      }).catch(() => {
        if (!controller.signal.aborted) setMessage(offlineOrMessage("Could not check these pubs. Try again."));
      });
    return () => controller.abort();
  }, [comparison, retry, valid]);

  async function publish() {
    if (!ids || !options || options.length !== ids.length || submitting.current) return;
    if (!attempt.current) {
      if (!globalThis.crypto?.randomUUID) { setMessage("Could not prepare the vote. Try another browser."); return; }
      attempt.current = { key: crypto.randomUUID(), startTime: new Date().toISOString() };
    }
    submitting.current = true;
    const controller = new AbortController();
    publication.current = controller;
    setBusy(true);
    setMessage("");
    try {
      const { response, body } = await authedActionJson<{ planId?: string; created?: boolean }>("/api/plans", {
        method: "POST", signal: controller.signal, headers: { "content-type": "application/json", "idempotency-key": attempt.current.key },
        body: JSON.stringify({ shortlist: { comparisonVenueIds: ids }, startTime: attempt.current.startTime }),
      }, { requiresIdentity: true });
      if (response.status === 409) { setOptions(null); attempt.current = null; }
      if (!response.ok || !body?.planId) throw new Error(errorMessageFrom(body, "Could not create the vote. Try again."));
      if (body.created) trackEvent("plan_shortlist_created");
      router.push(`/plan/${body.planId}`);
    } catch (error) {
      if (controller.signal.aborted) return;
      setMessage(offlineOrMessage(error instanceof Error ? error.message : "Could not create the vote. Try again."));
      submitting.current = false;
      setBusy(false);
    }
  }

  return <Screen title="Your pub vote" lede="Only the pubs go in your vote. Your order and price comparison stay private.">
    <div className="planShortlist">
      {!valid ? <p>This vote needs two or three different pubs.</p> : null}
      {options ? <ShortlistDrinkComparison options={options}>{(priceFor, labelFor) => (
        <div className="planShortlist__options" aria-label="Pubs in your vote">
          {options.map((option) => <article className="planShortlist__option" key={option.venueId}>
            <h2>{labelFor(option)}</h2><ShortlistOptionDetails option={option} price={priceFor(option.venueId)} />
          </article>)}
        </div>
      )}</ShortlistDrinkComparison> : null}
      {options && ids && options.length !== ids.length ? <p>Some of these pubs cannot be used in a vote. Return to the comparison and choose other pubs.</p> : null}
      {valid && !options && !message ? <p role="status">Checking pubs…</p> : null}
      {message ? <p role="status">{message}</p> : null}
      {valid && !options && message ? <Button variant="secondary" onClick={() => { setMessage(""); setRetry((value) => value + 1); }}>Try again</Button> : null}
      {options && ids && options.length === ids.length ? <Button type="button" disabled={busy} onClick={() => void publish()}>{busy ? "Creating vote…" : "Create vote"}</Button> : null}
      <Link href="/plan#compare-pubs" prefetch={false}>Back to pub comparison</Link>
    </div>
  </Screen>;
}
