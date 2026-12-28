"use client";

// Operator rail (Wayfinder 3.5) — a QUIET affordance for the person who actually
// runs the pub: on the venue sheet's pub fold (behind "Run this pub?", mounted
// by components/operators/VenueFromThePub.tsx) and in the Ledger footer.
// Value-first, nothing loud:
//   • signed out            → "Run this pub?" leads to /business, where setup starts.
//   • signed in, no claim    → "Run this pub?" opens a small verify form (how they
//                              can prove it + a note). Submitting files a claim.
//   • claim pending          → a calm "Verification pending" confirmation.
//   • claim rejected/revoked → the verify form again (re-open for review).
//   • verified operator      → a compact propose form (correction / event / offer
//                              / response) with immediate publication of dated deals,
//                              and the pub's "Ask for a table" requests.
//
// Only dated deals can appear before review.
// All writes use authedActionFetch so the server binds the account to the verified JWT.

import Link from "next/link";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { authedActionFetch } from "@/lib/authedFetch";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { BUSINESS_PATH } from "@/lib/businessRoute";
import { operatorServiceDay } from "@/lib/operatorFacts";
import { refreshOperatorFacts } from "./useOperatorFacts";
import {
  OPERATOR_EVIDENCE_KINDS,
  type OperatorClaimDTO,
  type OperatorEvidenceKind,
} from "@/lib/venueOperators";
import {
  OPERATOR_PROPOSAL_TYPES,
  type OperatorProposalType,
} from "@/lib/operatorProposals";

import { lazyPanel } from "@/components/map/lazyPanel";
import OperatorTableRequests from "./OperatorTableRequests";

import "./operatorRail.css";

const MatchFixturePicker = lazyPanel(
  () => import("@/components/plan/MatchFixturePicker"),
  "The fixtures did not load.",
  <p role="status">Checking fixtures…</p>,
);

export type OperatorRailPanelProps = {
  venueId: string;
  venueName: string;
  /** What the door calls the venue: "pub" or "bar". */
  venueNoun: string;
};

const EVIDENCE_LABELS: Record<OperatorEvidenceKind, string> = {
  "email-domain": "An email on your website domain",
  phone: "A phone answered behind the bar",
  document: "A document (licence, lease, or letterhead)",
};

const TYPE_LABELS: Record<OperatorProposalType, string> = {
  correction: "Correct a detail",
  event: "Add an event",
  offer: "Add an offer",
  response: "Respond to a note",
};

type Feedback = { kind: "ok" | "error"; text: string } | null;

export default function OperatorRailPanel(props: OperatorRailPanelProps) {
  const { accountRevision, session } = useAuth();
  // Discard the previous operator's claim and private inbox on a venue or account change.
  return <VenuePanel key={`${props.venueId}:${session?.user.id}:${accountRevision}`} {...props} />;
}

function VenuePanel({ venueId, venueName, venueNoun }: OperatorRailPanelProps) {
  const { session, loading, configured } = useAuth();
  const signedIn = Boolean(session);

  const [open, setOpen] = useState(false);
  const [claim, setClaim] = useState<OperatorClaimDTO | null>(null);
  const [checked, setChecked] = useState(false);

  // Claim form.
  const [evidenceKind, setEvidenceKind] = useState<OperatorEvidenceKind>("email-domain");
  const [evidenceNote, setEvidenceNote] = useState("");
  const [savingClaim, setSavingClaim] = useState(false);
  const [claimFeedback, setClaimFeedback] = useState<Feedback>(null);

  // Propose form.
  const [proposalType, setProposalType] = useState<OperatorProposalType | "screening" | "deal">("correction");
  const [fixture, setFixture] = useState("");
  const [field, setField] = useState("");
  const [title, setTitle] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [onDate, setOnDate] = useState("");
  const [pbody, setPbody] = useState("");
  const [savingProposal, setSavingProposal] = useState(false);
  const [proposalFeedback, setProposalFeedback] = useState<Feedback>(null);

  // Load the caller's own claim state when the card opens (signed in only). State
  // is set inside the async .then chain — never synchronously in the effect body —
  // and guarded by `active` so a close/unmount mid-flight is a no-op (the sanctioned
  // pattern, mirroring components/plan/NightCrawlMode.tsx).
  useEffect(() => {
    if (!open || !signedIn) return;
    let active = true;
    authedActionFetch(`/api/venue-operators/claim?venueId=${encodeURIComponent(venueId)}`, {}, { requiresIdentity: true })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { claim: OperatorClaimDTO | null } | null) => {
        if (!active) return;
        if (data) setClaim(data.claim);
        setChecked(true);
      })
      .catch(() => {
        // Leave claim null; the verify affordance still renders.
        if (active) setChecked(true);
      });
    return () => {
      active = false;
    };
  }, [open, signedIn, venueId]);

  const submitClaim = async () => {
    const note = evidenceNote.trim();
    if (!note) {
      setClaimFeedback({ kind: "error", text: "Add a short note so we can check your claim." });
      return;
    }
    setSavingClaim(true);
    setClaimFeedback(null);
    try {
      const res = await authedActionFetch("/api/venue-operators/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, evidenceKind, evidenceNote: note }),
      }, { requiresIdentity: true });
      const data = (await res.json().catch(() => ({}))) as { claim?: OperatorClaimDTO; error?: string };
      if (!res.ok) {
        setClaimFeedback({ kind: "error", text: errorMessageFrom(data, "Could not file your claim just now.") });
        return;
      }
      if (data.claim) setClaim(data.claim);
      setEvidenceNote("");
      setClaimFeedback({ kind: "ok", text: "Claim sent. We'll check it and be in touch." });
    } catch {
      setClaimFeedback({ kind: "error", text: "Could not reach the server." });
    } finally {
      setSavingClaim(false);
    }
  };

  const resetProposalForm = () => {
    setFixture("");
    setField("");
    setTitle("");
    setStartsAt("");
    setOnDate("");
    setPbody("");
  };

  const datedDeal = proposalType === "deal" || (proposalType === "offer" && Boolean(onDate));
  const submitProposal = async () => {
    const payload: Record<string, string | boolean> = {};
    const oneDay = proposalType === "deal";
    if (oneDay) payload.oneDay = true;
    if (field.trim()) payload.field = field.trim();
    if (title.trim()) payload.title = title.trim();
    if (startsAt.trim()) payload.startsAt = startsAt.trim();
    if (onDate.trim() && (proposalType === "event" || proposalType === "offer" || proposalType === "deal")) {
      payload.onDate = onDate.trim();
    }
    if (pbody.trim()) payload.body = pbody.trim();
    setSavingProposal(true);
    setProposalFeedback(null);
    try {
      const res = await authedActionFetch("/api/operator-proposals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(proposalType === "screening" ? { venueId, screening: fixture } : { venueId, type: oneDay ? "offer" : proposalType, payload }),
      }, { requiresIdentity: true });
      const data = (await res.json().catch(() => ({}))) as { error?: string; proposal?: { status?: string } };
      if (!res.ok) {
        setProposalFeedback({ kind: "error", text: errorMessageFrom(data, "Could not send your proposal.") });
        return;
      }
      resetProposalForm();
      const published = data.proposal?.status === "accepted";
      if (published) refreshOperatorFacts(venueId);
      setProposalFeedback({ kind: "ok", text: published ? "Deal published." : "Sent for review." });
    } catch {
      setProposalFeedback({ kind: "error", text: "Could not reach the server." });
    } finally {
      setSavingProposal(false);
    }
  };

  // Nothing to offer when auth is not configured on this deployment.
  if (!configured) return null;

  if (loading || !signedIn) {
    return (
      <section className="operatorRail" aria-label={`Run ${venueName}`}>
        <Link<string> className="operatorRailTrigger" prefetch={false} href={BUSINESS_PATH}>Run this {venueNoun}?</Link>
      </section>
    );
  }

  const state = claim?.verificationState;
  const canReclaim = !claim || state === "rejected" || state === "revoked";

  return (
    <section className="operatorRail" aria-label={`Run ${venueName}`}>
      {!open ? (
        <button type="button" className="operatorRailTrigger" onClick={() => setOpen(true)}>
          Run this {venueNoun}?
        </button>
      ) : (
        <div className="operatorRailCard">
          <div className="operatorRailHead">
            <span className="operatorRailTitle">Run {venueName}?</span>
            <button
              type="button"
              className="operatorRailClose"
              aria-label="Close"
              onClick={() => setOpen(false)}
            >
              ×
            </button>
          </div>

          {!checked ? (
            <p className="operatorRailBody">Checking your status…</p>
          ) : state === "pending" ? (
            <p className="operatorRailBody" role="status">
              {`Claim under review. We're checking that you run ${venueName}. Once we approve it, you can propose updates.`}
            </p>
          ) : state === "verified" ? (
            <div className="operatorRailForm">
              <p className="operatorRailBody">
                {`Your claim for ${venueName} is approved. Deals with a date show straight away. We check other updates first.`}
              </p>
              <label className="operatorRailField">
                <span>What kind</span>
                <select
                  value={proposalType}
                  onChange={(e) => {
                    const next = e.target.value as typeof proposalType;
                    setProposalFeedback(null);
                    setProposalType(next);
                    resetProposalForm();
                    if (next === "deal") setOnDate(operatorServiceDay(Date.now()));
                  }}
                >
                  <option value="deal">Add a deal of the day</option>
                  <option value="screening">Confirm a match screening</option>
                  {OPERATOR_PROPOSAL_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </label>

              {proposalType === "screening" ? <MatchFixturePicker value={fixture} onChange={setFixture} disabled={savingProposal} /> : null}
              {proposalType === "correction" ? (
                <label className="operatorRailField">
                  <span>Which detail</span>
                  <input
                    type="text"
                    value={field}
                    onChange={(e) => setField(e.target.value)}
                    placeholder="Opening hours, phone, address…"
                  />
                </label>
              ) : null}

              {proposalType === "event" || proposalType === "offer" || proposalType === "deal" ? (
                <label className="operatorRailField">
                  <span>Title</span>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={proposalType === "event" ? "Quiz night" : "Two-for-one Tuesdays"}
                  />
                </label>
              ) : null}

              {proposalType === "event" || proposalType === "offer" || proposalType === "deal" ? (
                <label className="operatorRailField">
                  <span>{proposalType === "deal" ? "Date (London)" : "Date, if it’s one night only"}</span>
                  <input
                    type="date"
                    min={datedDeal ? operatorServiceDay(Date.now()) : undefined}
                    value={onDate}
                    onChange={(e) => setOnDate(e.target.value)}
                  />
                </label>
              ) : null}

              {proposalType === "event" ? (
                <label className="operatorRailField">
                  <span>When</span>
                  <input
                    type="text"
                    value={startsAt}
                    onChange={(e) => setStartsAt(e.target.value)}
                    placeholder="Thursdays, 8pm"
                  />
                </label>
              ) : null}

              {proposalType !== "screening" ? <label className="operatorRailField">
                <span>
                  {proposalType === "correction"
                    ? "Corrected value"
                    : proposalType === "response"
                      ? "Your message"
                      : proposalType === "deal" ? "Times and conditions" : "Details"}
                </span>
                <textarea
                  value={pbody}
                  onChange={(e) => setPbody(e.target.value)}
                  rows={3}
                  placeholder="Keep it short and factual."
                />
              </label> : null}

              <button
                type="button"
                className="operatorRailSubmit"
                onClick={() => void submitProposal()}
                disabled={savingProposal || (proposalType === "screening" && !fixture)
                  || (proposalType === "deal" && (!onDate || !title.trim() || !pbody.trim()))}
              >
                {savingProposal ? "Sending…" : datedDeal ? "Publish deal" : "Send for review"}
              </button>
              {proposalFeedback ? (
                <span
                  className={proposalFeedback.kind === "error" ? "operatorRailError" : "operatorRailOk"}
                  role="status"
                >
                  {proposalFeedback.text}
                </span>
              ) : null}
              <OperatorTableRequests venueId={venueId} />
            </div>
          ) : (
            <div className="operatorRailForm">
              {state === "rejected" || state === "revoked" ? (
                <p className="operatorRailBody">
                  Your previous claim was {state}. You can send fresh details for another review.
                </p>
              ) : (
                <p className="operatorRailBody">
                  Tell us how we can check that you run {venueName}. Once we approve your claim, you can propose updates.
                </p>
              )}
              <label className="operatorRailField">
                <span>How should we check</span>
                <select
                  value={evidenceKind}
                  onChange={(e) => setEvidenceKind(e.target.value as OperatorEvidenceKind)}
                >
                  {OPERATOR_EVIDENCE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {EVIDENCE_LABELS[k]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="operatorRailField">
                <span>A short note</span>
                <textarea
                  value={evidenceNote}
                  onChange={(e) => setEvidenceNote(e.target.value)}
                  rows={3}
                  placeholder="e.g. My email is manager@thepub.co.uk, the pub's website domain."
                />
              </label>
              <button
                type="button"
                className="operatorRailSubmit"
                onClick={() => void submitClaim()}
                disabled={savingClaim || !canReclaim}
              >
                {savingClaim ? "Sending…" : "Send claim"}
              </button>
              {claimFeedback ? (
                <span
                  className={claimFeedback.kind === "error" ? "operatorRailError" : "operatorRailOk"}
                  role="status"
                >
                  {claimFeedback.text}
                </span>
              ) : null}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
