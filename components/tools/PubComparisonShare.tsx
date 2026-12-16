"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { authedActionJson, compositeActionSignal } from "@/lib/authedFetch";
import { conversationAcceptsMessages, conversationRowName, type ConversationDTO } from "@/lib/messages";
import { comparisonDepartureNote, comparisonPoll, comparisonPubLabel, comparisonShareText, type PubChoice, type StationDeadline } from "@/lib/pubComparisonPresentation";
import { ukMeetingTime } from "@/lib/ukMeetingTime";
import PubReplyTally from "./PubReplyTally";
import { whatsappShareHref } from "@/lib/shareArtifacts";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";

type PollDelivery = { conversation: string; pending: boolean };

function usePollSession() {
  const attempts = useRef(new Map<string, string>());
  const [delivery, setDelivery] = useState<(PollDelivery & { owner: string; when: string }) | null>(null);
  return { attempts, delivery, setDelivery };
}

const PollContext = createContext<ReturnType<typeof usePollSession> | null>(null);

// The quick question and the order results replace one another in the same session.
export function ComparisonPollSession({ children }: { children: ReactNode }) {
  const session = usePollSession();
  return <PollContext value={session}>{children}</PollContext>;
}

export function useComparisonSending() {
  return useContext(PollContext)?.delivery?.pending ?? false;
}

function PrivatePoll({ venues, handle, either, when, time, attemptId, report, unconfirmed }: {
  venues: PubChoice[]; handle: string; either: boolean; when: string; time: string;
  attemptId: (conversation: string) => string | null;
  report: (delivery: PollDelivery | null) => void;
  unconfirmed?: string;
}) {
  const [conversations, setConversations] = useState<ConversationDTO[]>([]);
  const [selected, setSelected] = useState("");
  const [message, setMessage] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const poll = comparisonPoll(venues, either, when);

  useEffect(() => () => controllerRef.current?.abort(), []);

  async function load() {
    if (controllerRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setMessage("");
    try {
      const { response, body } = await authedActionJson<{ conversations?: ConversationDTO[]; status?: string; error?: string }>(
        `/api/messages?handle=${encodeURIComponent(handle)}`, { signal: controller.signal, cache: "no-store" }, { requiresIdentity: true });
      if (controller.signal.aborted) return;
      if (!response.ok || body.status !== "ready") {
        setMessage("Could not load your conversations. Try again.");
        return;
      }
      setConversations((body.conversations ?? []).filter(conversationAcceptsMessages));
      setLoaded(true);
    } catch {
      if (!controller.signal.aborted) setMessage("Could not load your conversations. Try again.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }

  async function send() {
    if (!poll || !selected || !conversations.some((row) => row.id === selected) || controllerRef.current || sent) return;
    if (time && !ukMeetingTime(time)) {
      setMessage("Choose a future UK time.");
      return;
    }
    const clientMessageId = attemptId(selected);
    if (!clientMessageId) {
      setMessage("This browser cannot prepare a safe send. Open Messages to create your poll.");
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setMessage("");
    report({ conversation: selected, pending: true });
    trackEvent("pub_comparison_poll_requested");
    try {
      const { response } = await authedActionJson<unknown>(`/api/messages/${encodeURIComponent(selected)}`, {
        method: "POST", headers: { "content-type": "application/json" },
        signal: compositeActionSignal([controller.signal, AbortSignal.timeout(15_000)]),
        body: JSON.stringify({ action: "send", handle, clientMessageId, poll,
          body: venues.map((venue, index) => `${index + 1}. ${PRODUCTION_SITE_ORIGIN}/pubs/${encodeURIComponent(venue.id)}${either ? "" : "#ledger"}`).join("\n"),
        }),
      }, { requiresIdentity: true });
      if (controller.signal.aborted || response.status >= 500 || response.status === 408) {
        report({ conversation: selected, pending: false });
        return;
      }
      report(null);
      if (!response.ok) { setMessage("Could not send the poll. Try again or open Messages."); return; }
      setSent(true);
      setMessage("Poll sent. Open the conversation to see the answers.");
      trackEvent("pub_comparison_poll_sent");
    } catch {
      report({ conversation: selected, pending: false });
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }

  if (!poll) return null;
  return <div className="pubComparisonPoll">
    <h3>Ask your friends</h3>
    <p>{poll.question}</p>
    <ul>{poll.options.map((option) => <li key={option}>{option}</li>)}</ul>
    <p>Only the question, choices and public pub links go into the chat.</p>
    {!loaded ? <Button variant="secondary" type="button" disabled={busy} onClick={() => void load()}>Load my conversations</Button>
      : conversations.length === 0 ? <p>No conversations are available. <Link href="/messages">Open Messages</Link> to start one.</p>
        : <>
          <label htmlFor="comparison-conversation">Send to</label>
          <select id="comparison-conversation" value={selected} disabled={busy || sent} onChange={(event) => setSelected(event.target.value)}>
            <option value="">Choose a conversation</option>
            {conversations.map((row) => <option key={row.id} value={row.id}>{conversationRowName(row, handle)}</option>)}
          </select>
          <Button variant="secondary" type="button" disabled={!selected || busy || sent} onClick={() => void send()}>{busy ? "Sending…" : "Send this poll"}</Button>
        </>}
    {message ? <p role="status">{message}</p> : null}
    {selected && unconfirmed !== selected ? <Link href={`/messages/${encodeURIComponent(selected)}`}>Open the conversation</Link> : null}
  </div>;
}

export function ComparisonVoteLink({ ids, children }: { ids: string[]; children: string }) {
  return <Button asChild variant="secondary">
    <Link<string> href={`/plan?shortlist=1&comparison=${encodeURIComponent(ids.join(","))}`} prefetch={false}>{children}</Link>
  </Button>;
}

function HostedVote({ venues }: { venues: PubChoice[] }) {
  const session = useViewerSession();
  const { handle } = useAuth();
  const [votePreview, setVotePreview] = useState(false);
  const guestPreviewTracked = useRef(false);
  const guestPreviewOpenPhase = useRef<"unresolved" | "signed-in" | "signed-out" | null>(null);
  const completeVenueCount = venues.filter((venue) => typeof venue.totalPence === "number").length;

  useEffect(() => {
    if (!votePreview) {
      guestPreviewTracked.current = false;
      return;
    }
    if (guestPreviewOpenPhase.current === "unresolved" && session.signedIn) {
      guestPreviewOpenPhase.current = "signed-in";
      return;
    }
    if (guestPreviewOpenPhase.current === "signed-in") return;
    if (!session.signedOut || completeVenueCount < 2 || guestPreviewTracked.current) return;
    guestPreviewTracked.current = true;
    trackEvent("plan_shortlist_guest_previewed");
  }, [completeVenueCount, session.phase, session.signedIn, session.signedOut, votePreview]);

  return <div className="pubComparisonPoll">
    <Button type="button" variant="secondary" aria-expanded={votePreview} onClick={() => {
      if (votePreview) {
        guestPreviewOpenPhase.current = null;
        guestPreviewTracked.current = false;
        setVotePreview(false);
      } else {
        guestPreviewOpenPhase.current = session.phase;
        guestPreviewTracked.current = false;
        setVotePreview(true);
      }
    }}>
      Let my mates choose
    </Button>
    {votePreview ? <div className="pubComparisonVotePreview">
      <h3>Preview your vote</h3>
      <p>Your mates can vote for one of these pubs.</p>
      <ul>{venues.map((venue) => <li key={venue.id}>{comparisonPubLabel(venue)}</li>)}</ul>
      <p>{session.signedIn && handle ? "Create a vote to share with your mates." : "Sign in or create an account to publish and manage the vote."}</p>
      <ComparisonVoteLink ids={venues.map((venue) => venue.id)}>Continue to vote</ComparisonVoteLink>
    </div> : null}
  </div>;
}

function DepartureFields({ venues, busy, deadline, updateDeadline }: {
  venues: PubChoice[]; busy: boolean; deadline: StationDeadline | null;
  updateDeadline: (next: StationDeadline | null) => void;
}) {
  return <>
    <Button type="button" variant="secondary" aria-expanded={!!deadline} disabled={busy}
      onClick={() => updateDeadline(deadline ? null : { by: "", minutes: {} })}>
      {deadline ? "Remove station deadline" : "Add a station deadline"}
    </Button>
    {deadline ? <div>
      <p>Check the train and the walk from each pub. Use the earliest time anyone needs to be back. Only the times go in the message.</p>
      <label>Back at the station by (UK time)
        <input type="time" value={deadline.by} disabled={busy}
          onChange={(event) => updateDeadline({ ...deadline, by: event.target.value })} />
      </label>
      <p>Allow time for the walk and a little extra. Check the clocks on nights they change.</p>
      {venues.map((venue, index) => <label key={venue.id}>
        {index + 1}. {comparisonPubLabel(venue)}<br />
        Minutes to allow{" "}
        <input type="number" min={1} max={1439} step={1} inputMode="numeric" disabled={busy}
          value={deadline.minutes[venue.id] ?? ""}
          onChange={(event) => updateDeadline({
            ...deadline, minutes: { ...deadline.minutes, [venue.id]: event.target.value },
          })} />
      </label>)}
      <p role="status">{comparisonDepartureNote(venues, deadline) ? "Check your times in the message below." : "Enter a time and whole minutes for each pub, or remove the deadline."}</p>
    </div> : null}
  </>;
}

function ShareActions({ text, time, busy, message, either, share }: {
  text: string | null; time: string; busy: boolean; message: string; either: boolean;
  share: (copy: boolean) => Promise<void>;
}) {
  const preview = text ? <textarea aria-label="Pub links to share" readOnly value={text} rows={8} /> : null;
  return <>
    {either && preview ? <details className="pubPairMessage"><summary>Preview message</summary>{preview}</details> : preview}
    <div className="pubComparisonActions">
      {either && text ? <Button variant="secondary" asChild>
        <a href={whatsappShareHref(text)} target="_blank" rel="noopener noreferrer"
          onClick={event => { if (time && !ukMeetingTime(time)) { event.preventDefault(); void share(false); } }}>Open WhatsApp</a>
      </Button> : null}
      <Button variant="secondary" type="button" disabled={busy || !text} onClick={() => void share(false)}>Share pub links</Button>
      <Button variant="secondary" type="button" disabled={busy || !text} onClick={() => void share(true)}>Copy pub links</Button>
    </div>
    {message ? <p role="status">{message}</p> : null}
  </>;
}

function usePollDelivery(venues: PubChoice[], either: boolean, time: string) {
  const { user, handle, accountRevision } = useAuth();
  const session = useViewerSession();
  const owner = JSON.stringify([accountRevision, user?.id, handle, session.signedIn, venues.map(pub => pub.id)]);
  const local = usePollSession();
  const { attempts, delivery: last, setDelivery } = useContext(PollContext) ?? local;
  const delivery = last?.owner === owner ? last : null;
  // Keep the question mounted if the meeting time passes while Messages replies.
  const when = delivery?.pending ? delivery.when : either && time ? ukMeetingTime(time) : "";
  const pollKey = JSON.stringify([owner, either, when]);
  const unconfirmed = delivery && !delivery.pending ? delivery.conversation : undefined;
  function attemptId(conversation: string) {
    const key = JSON.stringify([pollKey, conversation]);
    const id = attempts.current.get(key) ?? globalThis.crypto?.randomUUID?.();
    if (!id) return null;
    attempts.current.set(key, id);
    return id;
  }

  function report(next: PollDelivery | null) {
    setDelivery(next && when !== null ? { ...next, owner, when } : null);
  }

  return {
    when, pollKey, attemptId, unconfirmed, report,
    handle: session.signedIn && user ? handle : null,
    signedOut: session.signedOut,
    sending: delivery?.pending,
  };
}

export default function PubComparisonShare({ venues, quick = false }: { venues: PubChoice[]; quick?: boolean }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [askEither, setAskEither] = useState(quick);
  const either = venues.length === 2 && askEither;
  const [time, setTime] = useState("");
  const { when, pollKey, attemptId, unconfirmed, sending, handle, signedOut, report } = usePollDelivery(venues, either, time);
  const locked = busy || sending;
  const [deadline, setDeadline] = useState<StationDeadline | null>(null);
  const departure = !either && deadline && comparisonDepartureNote(venues, deadline);
  const incomplete = (!either && deadline !== null && !departure) || when === null;
  const links = comparisonShareText(venues, either ? "either" : "links", when ?? "");
  const text = departure ? `${departure}\n\n${links}` : links;

  function updateDeadline(next: StationDeadline | null) {
    setDeadline(next);
    setMessage("");
  }

  async function share(copy: boolean) {
    if (busy || incomplete) return;
    if (either && time && !ukMeetingTime(time)) {
      setMessage("Choose a future UK time.");
      return;
    }
    setBusy(true);
    setMessage("");
    trackEvent("pub_comparison_share_requested");
    try {
      if (!copy && navigator.share) {
        await navigator.share({ title: "Choose a pub together", text });
        setMessage("The share sheet closed. PUBMAXX cannot tell whether anyone received the link.");
      } else {
        await navigator.clipboard.writeText(text);
        setMessage("Pub links copied. You can paste them into a message.");
        trackEvent("pub_comparison_links_copied");
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        setMessage(either ? "Open Preview message to copy the text." : "Select and copy the message above.");
      }
    } finally { setBusy(false); }
  }

  return <section className="pubComparisonShare" aria-labelledby="comparison-share-title">
    <h2 id="comparison-share-title">{quick ? "Which pub works?" : "Choose with friends"}</h2>
    {!quick ? <p>Your order, totals and meeting point stay private.</p> : null}
    {!quick && venues.length === 2 ? <div className="pubComparisonActions">
      <Button type="button" variant={either ? "primary" : "secondary"} aria-pressed={either} disabled={locked}
        onClick={() => { setAskEither(!either); setMessage(""); }}>
        Ask if either pub works
      </Button>
    </div> : null}
    {either ? <label>Meet when? (UK time, optional)
      <input type="datetime-local" value={time} disabled={locked} aria-invalid={when === null}
        onChange={event => { setTime(event.target.value); setMessage(""); }} />
      {when === null ? <span role="alert">Choose a future UK time outside the clock change.</span> : null}
    </label> : null}
    {!either ? <DepartureFields venues={venues} busy={busy} deadline={deadline} updateDeadline={updateDeadline} /> : null}
    <ShareActions text={incomplete ? null : text} time={time} busy={busy} message={message} either={either} share={share} />
    {either && when !== null ? <PubReplyTally
      key={`tally:${pollKey}`} venues={venues} when={when} time={time} /> : null}
    {!either && venues.length >= 2 ? <HostedVote venues={venues} /> : null}
    {handle && when !== null ? <PrivatePoll
      key={pollKey} venues={venues} handle={handle} either={either} when={when}
      time={either ? time : ""} attemptId={attemptId} unconfirmed={unconfirmed}
      report={report} /> : null}
    {unconfirmed ? <p role="status">
      The send was not confirmed. Check the conversation before retrying.{" "}
      <Link href={`/messages/${encodeURIComponent(unconfirmed)}`}>Open the conversation</Link>
    </p> : null}
    {/* Only an answered session that named nobody may invite a sign-in. */}
    {signedOut && !quick ? <p><Link href="/login?from=%2Fplan%23compare-pubs">Sign in</Link> to send a private poll. You can compare and share pub links without an account.</p> : null}
  </section>;
}
