"use client";

import { useState } from "react";

import { useBusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import type { OperatorClaimDTO, OperatorEvidenceKind, OperatorVerificationState } from "@/lib/venueOperators";

type Claim = OperatorClaimDTO & { venueName: string | null; area: string | null; mapHref: string | null; own: boolean };
type Action = "verify" | "reject" | "revoke";
const states = { pending: "Pending", verified: "Approved", rejected: "Rejected", revoked: "Revoked" };
const proof: Record<OperatorEvidenceKind, string> = { "email-domain": "Email", phone: "Phone", document: "Paperwork" };
const decisions = { verify: "Approve", reject: "Reject", revoke: "Revoke access" };
const result = { verify: "approved", reject: "rejected", revoke: "revoked" };
const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });
const path = "/api/venue-operators/claim";

export default function BusinessRequests({ onExit }: { onExit: () => void }) {
  const [state, setState] = useState<OperatorVerificationState>("pending");
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);

  function show(next: OperatorVerificationState, number: number) {
    setNotice(null);
    setPage(number);
    setState(next);
  }

  async function decide(claim: Claim, action: Action, note = "") {
    const name = claim.venueName ?? claim.venueId;
    if (saving || (action === "verify" && !window.confirm(`${decisions[action]} for ${name}?`))) return;
    setSaving(true);
    setNotice(null);
    const unknown = "That may not have saved. Check the latest requests.";
    try {
      const response = await authedActionFetch(path, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, id: claim.id, createdAt: claim.createdAt, ...(note.trim() ? { note: note.trim() } : {}) }),
      }, { requiresIdentity: true });
      const body = await response.json();
      setNotice(response.ok && body.ok
        ? { text: `${name} · Access ${result[action]}.`, error: false }
        : { text: errorMessageFrom(body, unknown), error: true });
    } catch {
      setNotice({ text: unknown, error: true });
    } finally {
      setSaving(false);
      setRevision((current) => current + 1);
    }
  }

  return (
    <section className="businessPub businessReview ph-no-capture">
      <header className="businessHead">
        <h1>Business requests</h1>
        <button type="button" className="businessLink" disabled={saving} onClick={onExit}>My pubs</button>
      </header>
      <div className="businessHead">
        <fieldset className="businessChoices" disabled={saving}>
          <legend className="sr-only">Request status</legend>
          {(Object.keys(states) as OperatorVerificationState[]).map((key) => (
            <label key={key}>
              <input type="radio" name="status" checked={state === key} onChange={() => show(key, 0)} />
              {states[key]}
            </label>
          ))}
        </fieldset>
        <Button type="button" variant="secondary" shape="pill" disabled={saving}
          onClick={() => { setNotice(null); setRevision(revision + 1); }}>Refresh</Button>
      </div>
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
      <Requests key={`${state}:${page}:${revision}`} state={state} page={page} saving={saving}
        move={(next) => show(state, next)} decide={decide} />
    </section>
  );
}

function Requests({ state, page, saving, move, decide }: {
  state: OperatorVerificationState;
  page: number;
  saving: boolean;
  move: (page: number) => void;
  decide: (claim: Claim, action: Action, note?: string) => Promise<void>;
}) {
  const [refusing, setRefusing] = useState<{ id: string; action: Action } | null>(null);
  const [reason, setReason] = useState("");
  const ask = (id: string, action: Action) => { setReason(""); setRefusing({ id, action }); };
  const { data, failed } = useBusinessRead<{ claims: Claim[]; hasMore: boolean }>(`${path}?state=${state}&page=${page}`, null);
  if (failed) return <p role="alert">We couldn&apos;t load the requests. Check your account and refresh.</p>;
  if (!data) return <p role="status">Loading requests…</p>;
  return (
    <>
      {data.claims.length === 0 && <p role="status">{page ? "No more requests." : `No ${states[state].toLowerCase()} requests.`}</p>}
      {state === "pending" && data.claims.length > 0 && <p>Check the evidence with the pub before you approve access.</p>}
      {data.claims.map((claim) => (
        <article key={claim.id} className="businessReviewRow">
          <div>
            <h2>{claim.venueName ?? claim.venueId}</h2>
            {claim.area && <p>{claim.area}</p>}
            {claim.mapHref && <a className="businessLink" href={claim.mapHref} target="_blank" rel="noopener">View on map</a>}
          </div>
          <div>
            <p>{proof[claim.evidenceKind]} · {when.format(new Date(claim.createdAt))}</p>
            <strong>{claim.evidenceNote}</strong>
            {claim.reviewedAt && <p>{states[state]} · {when.format(new Date(claim.reviewedAt))}</p>}
            {claim.reviewerNote && <p>{claim.reviewerNote}</p>}
            {state === "pending" && claim.own && <p>A moderator must approve your own request.</p>}
          </div>
          {refusing?.id === claim.id ? (
            <form className="businessClaim" onSubmit={(event) => { event.preventDefault(); void decide(claim, refusing.action, reason); }}>
              <label className="businessField">Reason, if you want to give one
                <input autoFocus maxLength={300} value={reason} disabled={saving} onChange={(event) => setReason(event.target.value)} />
              </label>
              <p>The owner sees this on their page.</p>
              <div className="businessActions">
                <Button type="submit" shape="pill" variant="danger" disabled={saving}>{decisions[refusing.action]}</Button>
                <Button type="button" shape="pill" variant="ghost" disabled={saving} onClick={() => setRefusing(null)}>Cancel</Button>
              </div>
            </form>
          ) : <div className="businessActions">
            {state === "pending" && <>
              {!claim.own && <Button shape="pill" disabled={saving} onClick={() => void decide(claim, "verify")}>Approve</Button>}
              <Button shape="pill" variant="secondary" disabled={saving} onClick={() => ask(claim.id, "reject")}>Reject</Button>
            </>}
            {state === "verified" && <Button shape="pill" variant="danger" disabled={saving}
              onClick={() => ask(claim.id, "revoke")}>Revoke access</Button>}
          </div>}
        </article>
      ))}
      {(page > 0 || data.hasMore) && <div className="businessActions">
        <Button variant="secondary" disabled={saving || page === 0} onClick={() => move(page - 1)}>Previous</Button>
        <span>Page {page + 1}</span>
        <Button variant="secondary" disabled={saving || !data.hasMore} onClick={() => move(page + 1)}>Next</Button>
      </div>}
    </>
  );
}
