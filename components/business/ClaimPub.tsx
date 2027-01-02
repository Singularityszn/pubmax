"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { SearchField } from "@/components/ui/search-field";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import type { BusinessPub } from "@/lib/businessPubs";
import { discardBody } from "@/lib/responseBody";
import type { OperatorEvidenceKind } from "@/lib/venueOperators";

type FoundPub = { id: string; name: string; area?: string };

const MIN_QUERY = 2;
const DEBOUNCE_MS = 220;

const PROOF: Record<OperatorEvidenceKind, { choice: string; label: string; type: string }> = {
  "email-domain": { choice: "Email", label: "Your email address at the pub", type: "email" },
  phone: { choice: "Phone", label: "The number we should ring, and who to ask for", type: "text" },
  document: { choice: "Paperwork", label: "What you can show us, such as a licence or lease", type: "text" },
};

function usePubSearch(wanted: string) {
  const [found, setFound] = useState<{ query: string; pubs: FoundPub[] | null } | null>(null);
  useEffect(() => {
    if (wanted.length < MIN_QUERY) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      let pubs: FoundPub[] | null = null;
      try {
        const response = await fetch(`/api/venue-search?scope=business&q=${encodeURIComponent(wanted)}`, { signal: controller.signal });
        if (response.ok) pubs = (await response.json() as { venues: FoundPub[] }).venues;
      } catch {
        // A failed search says so below. It never reads as "no such pub".
      }
      if (!controller.signal.aborted) setFound({ query: wanted, pubs });
    }, DEBOUNCE_MS);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [wanted]);
  return wanted.length >= MIN_QUERY && found?.query === wanted ? found : null;
}

const sentDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "Europe/London" });

/** Pubs we are checking. We promise no time, so this says what happens and where the answer shows. */
export function PubsWaiting({ pubs }: { pubs: readonly BusinessPub[] }) {
  if (pubs.length === 0) return null;
  return (
    <section className="businessClaimState" role="status" aria-label="Pubs we’re checking">
      {pubs.map((pub) => (
        <p key={pub.venueId}><strong>{pub.name}</strong>, {pub.area}{pub.sentAt ? `, sent ${sentDay.format(new Date(pub.sentAt))}` : ""}. We’re checking what you sent.</p>
      ))}
      <p>Our answer shows on this page. If it’s yes, your pub opens here. If it’s no, you can send something else.</p>
    </section>
  );
}

/** Pubs we said no to, with the reviewer's reason when there is one. */
export function PubsRefused({ pubs, onRetry }: { pubs: readonly BusinessPub[]; onRetry?: (pub: BusinessPub) => void }) {
  if (pubs.length === 0) return null;
  return (
    <section className="businessClaimState" aria-label="Pubs we couldn’t confirm">
      {pubs.map((pub) => (
        <div key={pub.venueId}>
          <p>{pub.state === "revoked" ? <>You no longer have access to <strong>{pub.name}</strong>, {pub.area}.</> : <>We couldn’t confirm you run <strong>{pub.name}</strong>, {pub.area}.</>}</p>
          <p>{pub.reason ? `Reason: ${pub.reason}` : "Email us to ask why."}</p>
          {onRetry ? <button type="button" className="businessLink" aria-label={`Send something else for ${pub.name}, ${pub.area}`} onClick={() => onRetry(pub)}>Send something else</button> : null}
        </div>
      ))}
    </section>
  );
}

/** Two steps: which pub, then one way for us to check. */
export default function ClaimPub({ refused, again, onSent, onCancel }: {
  refused: readonly BusinessPub[];
  /** A pub we said no to, when the owner chose to send something else for it. */
  again?: BusinessPub | null;
  onSent: () => void;
  onCancel?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [pub, setPub] = useState<FoundPub | null>(() => (again ? { id: again.venueId, name: again.name, area: again.area } : null));
  const search = usePubSearch(query.trim());
  const back = onCancel ? <Button shape="pill" type="button" variant="ghost" onClick={onCancel}>Back</Button> : null;

  if (pub) return <ProveIt pub={pub} onSent={onSent} onBack={() => setPub(null)} />;
  return (
    <section className="businessClaim">
      <h1>Which pub or bar do you run?</h1>
      <PubsRefused pubs={refused} onRetry={(row) => setPub({ id: row.venueId, name: row.name, area: row.area })} />
      <SearchField label="Find your pub or bar" placeholder="Name, postcode or Eircode" value={query} onChange={setQuery} autoComplete="off" autoFocus />
      {search?.pubs?.length ? (
        <RowList label="Pubs">
          {search.pubs.map((row) => (
            <RowListItem
              key={row.id}
              title={<button type="button" className="businessPick" onClick={() => setPub(row)}>{row.name}</button>}
              meta={row.area}
            />
          ))}
        </RowList>
      ) : search ? (
        <>
          <p role="status">{search.pubs ? "No pub or bar by that name. Check the spelling, or add it." : "We couldn't search pubs just now. Try again."}</p>
          {search.pubs ? <a className="businessLink" href={`/add-a-pub?name=${encodeURIComponent(search.query)}`} target="_blank" rel="noopener">Add your pub</a> : null}
        </>
      ) : null}
      {back}
    </section>
  );
}

function ProveIt({ pub, onSent, onBack }: { pub: FoundPub; onSent: () => void; onBack: () => void }) {
  const [kind, setKind] = useState<OperatorEvidenceKind>("email-domain");
  const [notes, setNotes] = useState<Partial<Record<OperatorEvidenceKind, string>>>({});
  const note = notes[kind] ?? "";
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      const response = await authedActionFetch("/api/venue-operators/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId: pub.id, evidenceKind: kind, evidenceNote: note.trim() }),
      }, { requiresIdentity: true });
      if (response.ok) {
        discardBody(response);
        return onSent();
      }
      setError(errorMessageFrom(await response.json().catch(() => ({})), "We couldn't send that. Try again."));
    } catch {
      setError("We couldn't send that. Try again.");
    }
    setSending(false);
  }

  return (
    <form className="businessClaim" onSubmit={(event) => void send(event)}>
      <h1>How can we check you run {pub.name}?</h1>
      {pub.area ? <p>{pub.area}</p> : null}
      <fieldset className="businessChoices">
        <legend className="sr-only">How we check</legend>
        {(Object.keys(PROOF) as OperatorEvidenceKind[]).map((key) => (
          <label key={key}>
            <input type="radio" name="proof" checked={kind === key} onChange={() => setKind(key)} />
            {PROOF[key].choice}
          </label>
        ))}
      </fieldset>
      <label className="businessField">
        {PROOF[kind].label}
        <input key={kind} type={PROOF[kind].type} value={note} onChange={(event) => setNotes({ ...notes, [kind]: event.target.value })} required maxLength={500} />
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <div className="businessActions">
        <Button shape="pill" type="submit" size="large" disabled={sending}>{sending ? "Sending…" : "Send"}</Button>
        <Button shape="pill" type="button" variant="ghost" onClick={onBack}>Choose another pub</Button>
      </div>
    </form>
  );
}
