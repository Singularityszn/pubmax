"use client";

import type { Route } from "next";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowLeft, MessageCircle, QrCode } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useFriendPlanRecipients } from "@/components/plan/FriendPlanRecipients";
import { InviteFace, repliesLine } from "@/components/plan/InviteReplySummary";
import { NightFact, NightSheet } from "@/components/plan/nightScreen";
import { canonicalStateFromBody } from "@/components/plan/PlanSummary";
import { useTimeVote } from "@/components/plan/PlanTimeVote";
import { readPlanMemberResult } from "@/components/plan/usePlanMemberRead";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { authedActionFetch, signedInActionFetch } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import type { FriendInviteSource } from "@/lib/friendAvailability";
import { londonDayKey } from "@/lib/londonHour";
import { canInviteGroup, groupNightView } from "@/lib/groupNightView";
import { conversationRowName, type ConversationDTO } from "@/lib/messages";
import { readMessagesInbox } from "@/lib/messagesInboxClient";
import { displayHandle } from "@/lib/handleDisplay";
import { INVITE_TEXT_MAX, invitedNight, inviteMessageId, mateNames, onAskToInviteMates } from "@/lib/inviteMates";
import { openExternalTab } from "@/lib/openExternalTab";
import type { PlanState } from "@/lib/plan";
import { isPlanInviteRsvpSummary, type PlanInviteRsvpSummary } from "@/lib/planInvite";
import { planChatHref } from "@/lib/planChatSent";
import { isPlanPreviewProjection } from "@/lib/planPrivacy";
import { finishPlanActionShare } from "@/lib/planSignIn";
import { discardBody } from "@/lib/responseBody";
import { safeSessionStorage } from "@/lib/safeStorage";
import { whatsappShareHref } from "@/lib/shareArtifacts";
import { recordShare } from "@/lib/shareSheet";
import { SUMMON_MAX_MATES } from "@/lib/summonMates";
import { venueMapUrl } from "@/lib/venueMapUrl";

import "./planInviteMates.css";

const InviteQr = dynamic(() => import("@/components/ui/qr-code"), { ssr: false });

const REPLIES_EVERY_MS = 15_000;
const LATEST_PLAN_WAIT_MS = 5_000;

type Mates = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; handles: string[] };
/** How often one invite can be taken back and sent again before it counts as missed. */
const INVITE_REPLACEMENTS = 10;

type InviteProps = { state: PlanState; inviteToken: string; link: string; voting?: boolean };

/** The host asks particular mates to this night. Nothing is sent until they press "Invite" with names on it. */
export default function PlanInviteMates({ state, inviteToken, link, open, voting, onOpenChange }: InviteProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // Kept here, so closing the sheet never invites the same mate twice.
  const [invited, setInvited] = useState<ReadonlySet<string>>(() => new Set());
  const { user, accountRevision } = useAuth();

  const startFromCard = useEffectEvent(() => onOpenChange(true));
  useEffect(() => onAskToInviteMates(state.plan.id, () => startFromCard()), [state.plan.id]);

  return (
    <>
      <Button type="button" variant="secondary" size="large" onClick={() => onOpenChange(true)}>Invite friends</Button>
      {open && user ? (
        <InviteSheet key={user.id + ":" + accountRevision}
          state={state} inviteToken={inviteToken} link={link} invited={invited} voting={voting}
          onInvited={(handle) => setInvited((now) => new Set(now).add(handle))}
          onClose={() => onOpenChange(false)}
        />
      ) : null}
    </>
  );
}

function useInviteChoices(state: PlanState, mates: Mates, group: string[] | undefined, invited: ReadonlySet<string>) {
  const day = londonDayKey(Date.parse(state.plan.startTime));
  const { proposed, eligible, changed, retry: checkFriends } = useFriendPlanRecipients({ planId: state.plan.id }, day);
  const initial = eligible.map(friend => friend.handle);
  const choices: Mates = group ? { kind: "ready", handles: group } : proposed.length && mates.kind === "ready"
    ? { kind: "ready", handles: [...initial, ...mates.handles.filter(name => !proposed.includes(name))] } : mates;
  const [edited, setPicked] = useState<readonly string[] | null>(null);
  const picked = choices.kind === "ready" ? (edited ?? initial).filter(name => choices.handles.includes(name) && !invited.has(name)) : [];
  const sourceFor = (mate: string) => group ? undefined : eligible.find(friend => friend.handle === mate)?.source;
  return { choices, picked, setPicked, changed: !group && changed, sourceFor, checkFriends };
}

function useMates(): [Mates, () => void] {
  const [mates, setMates] = useState<Mates>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void signedInActionFetch("/api/summon", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response) throw new Error("mates");
        if (!response.ok) { discardBody(response); throw new Error("mates"); }
        const { mates: handles } = await response.json() as { mates?: unknown };
        if (!Array.isArray(handles)) throw new Error("mates");
        if (!controller.signal.aborted) setMates({ kind: "ready", handles: handles.filter((handle): handle is string => typeof handle === "string") });
      })
      .catch(() => { if (!controller.signal.aborted) setMates({ kind: "failed" }); });
    return () => controller.abort();
  }, [attempt]);
  return [mates, () => { setMates({ kind: "loading" }); setAttempt((value) => value + 1); }];
}

/** The plan as it stands now: the page's copy can be older than the host's last edit. */
function useLatestPlan(held: PlanState): { state: PlanState; checked: boolean } {
  const [latest, setLatest] = useState<PlanState | null>(null);
  const [checked, setChecked] = useState(false);
  const planId = held.plan.id;
  useEffect(() => {
    let live = true;
    // A read that never answers must not hold the invite back.
    const deadline = setTimeout(() => setChecked(true), LATEST_PLAN_WAIT_MS);
    void readPlanMemberResult(planId, "refresh").then((result) => {
      if (!live) return;
      const body = result.state === "received" && !isPlanPreviewProjection(result.body) ? canonicalStateFromBody(result.body) : null;
      if (body?.plan.id === planId) setLatest(body);
      setChecked(true);
    });
    return () => { live = false; clearTimeout(deadline); };
  }, [planId]);
  return { state: latest ?? held, checked };
}

/** True when the mate holds this invite, sent now or by an earlier try whose answer was lost. */
async function sendInvite({ hostId, handle, mate, inviteToken, body, signal, sourceGroup, sourceAvailability }: {
  hostId: string; handle: string | null; mate: string; inviteToken: string; body: string; signal: AbortSignal; sourceGroup?: string; sourceAvailability?: FriendInviteSource;
}): Promise<boolean> {
  let unsentId = "";
  try {
    for (let tries = 0; tries < INVITE_REPLACEMENTS; tries += 1) {
      const clientMessageId = await inviteMessageId(hostId, inviteToken, mate, unsentId);
      const response = await authedActionFetch("/api/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "send", handle, other: mate, body, clientMessageId, sourceGroup, sourceAvailability }),
        signal,
      }, { requiresIdentity: true });
      if (!response.ok) { discardBody(response); return false; }
      const { message } = await response.json().catch(() => ({})) as { message?: { id: string; unsent?: true } };
      if (!message?.unsent) return true;
      unsentId = message.id;
    }
  } catch {
    // The caller counts it as missed.
  }
  return false;
}

/** Who has replied, read again while the sheet is on screen. A failed read keeps the last answer. */
function useReplies(inviteToken: string): PlanInviteRsvpSummary | null {
  const [replies, setReplies] = useState<PlanInviteRsvpSummary | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const read = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const response = await fetch(`/api/invite/${encodeURIComponent(inviteToken)}/rsvp`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) return discardBody(response);
        const { summary } = await response.json() as { summary?: unknown };
        if (!controller.signal.aborted && isPlanInviteRsvpSummary(summary)) setReplies(summary);
      } catch {
        // The next read asks again.
      }
    };
    void read();
    const timer = setInterval(() => void read(), REPLIES_EVERY_MS);
    return () => { clearInterval(timer); controller.abort(); };
  }, [inviteToken]);
  return replies;
}

export function InviteSheet({ state: held, inviteToken, link, invited, onInvited, onClose, previous, onShared, voting }: InviteProps & {
  previous?: string[];
  onShared?: (line: string) => void;
  invited: ReadonlySet<string>;
  onInvited: (handle: string) => void;
  onClose: () => void;
}) {
  const { user, handle } = useAuth();
  const { state, checked } = useLatestPlan(held);
  const night = invitedNight(state);
  const [typed, setTyped] = useState<string | null>(null);
  const repeat = useTimeVote(state.plan.id, undefined, !!previous);
  const timeOpen = voting || !!repeat.options;
  const defaultText = timeOpen ? `${night.title}. Vote for a time on the invite.` : night.text;
  const text = typed ?? defaultText;
  const [view, setView] = useState<"mates" | "link">("mates");
  const [mates, retryMates] = useMates();
  const [groups, setGroups] = useState<ConversationDTO[] | null>(null);
  const [source, setSource] = useState("");
  const group = groups?.find(chat => chat.id === source);
  const people = group?.kind === "group" && group.memberHandles && handle
    ? groupNightView({ id: group.id, kind: group.kind, title: group.title ?? null, handles: group.memberHandles }, handle, group.memberHandles)
    : null;
  const { choices, picked, setPicked, changed, sourceFor, checkFriends } = useInviteChoices(state, mates, people?.invitees, invited);
  const replies = useReplies(inviteToken);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [problem, setProblem] = useState("");
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const message = text.trim() || defaultText;
  const shared = useCallback(() => finishPlanActionShare(safeSessionStorage(), user?.id, state.plan.id), [user?.id, state.plan.id]);

  async function findGroups() {
    if (!handle || !user || busy) return;
    const account = readProviderAccountSignal();
    setBusy(true);
    setProblem("");
    try {
      const inbox = await readMessagesInbox(user.id, handle, account);
      if (inbox.status !== 200 || inbox.degraded) throw new Error("inbox");
      if (!account.aborted) setGroups(inbox.conversations.filter(chat => canInviteGroup(chat, handle)));
    } catch {
      if (!account.aborted) setProblem("Couldn’t load your groups. Try again.");
    } finally {
      if (!account.aborted) setBusy(false);
    }
  }

  function toggle(mate: string) {
    setPicked(picked.includes(mate) ? picked.filter(other => other !== mate) : [...picked, mate]);
  }

  async function invite() {
    if (busy || !checked || !picked.length || !user || choices.kind !== "ready" ||
        picked.some(mate => !choices.handles.includes(mate)) || (source && !people)) return;
    const account = readProviderAccountSignal();
    setBusy(true);
    setSaid("");
    setProblem("");
    const sent: string[] = [];
    const missed: string[] = [];
    for (const mate of picked) {
      const sourceAvailability = sourceFor(mate);
      const ok = await sendInvite({ hostId: user.id, handle, mate, inviteToken, body: `${message} ${link}`, signal: account, sourceGroup: people?.groupId, sourceAvailability });
      if (account.aborted) return;
      if (ok) { sent.push(mate); onInvited(mate); } else missed.push(mate);
      // Closing the sheet stops the mates who have not been asked yet.
      if (!live.current) break;
    }
    if (sent.length) {
      trackEvent("plan_invite_sent", { channel: "message" });
      shared();
      onShared?.(`Invited ${mateNames(sent)}.`);
    }
    if (!live.current) return;
    setPicked(missed);
    setBusy(false);
    if (sent.length) setSaid(`Invited ${mateNames(sent)}.`);
    if (missed.some(sourceFor)) {
      checkFriends();
      setProblem("Couldn’t confirm every invite. Check who’s free.");
    } else if (missed.length) setProblem(`Couldn’t invite ${mateNames(missed)}. Try again, or send them the link.`);
  }

  function whatsapp() {
    setProblem("");
    if (!openExternalTab(whatsappShareHref(message, link))) return setProblem("WhatsApp didn’t open. Copy the invite instead.");
    recordShare("plan", "whatsapp");
    trackEvent("plan_invite_sent", { channel: "whatsapp" });
    shared();
    setSaid("Choose who to send it to in WhatsApp.");
    onShared?.("Choose who to send it to in WhatsApp.");
  }

  async function copy(name?: string) {
    setProblem("");
    try {
      await navigator.clipboard.writeText(`${message} ${link}`);
    } catch {
      return setProblem("Couldn’t copy the invite. Try again.");
    }
    recordShare("plan", "copy");
    trackEvent("plan_invite_link_copied");
    shared();
    const result = name ? `Invite for ${name} copied. Paste it to send.` : "Invite copied.";
    setSaid(result);
    onShared?.(result);
  }

  function show(next: "mates" | "link") {
    setSaid("");
    setProblem("");
    setView(next);
  }

  const outcome = <InviteOutcome said={said} problem={problem} changed={view === "mates" && changed} />;

  return (
    <NightSheet
      title={view === "link" ? "Invite link" : "Invite friends"}
      onClose={onClose}
      actions={view === "link" ? <>
        {outcome}
        <Button size="large" shape="pill" onClick={whatsapp}><MessageCircle size={ICON_SIZE.inline} aria-hidden="true" />Share on WhatsApp</Button>
        <button type="button" className="nightAction" onClick={() => void copy()}>Copy message and link</button>
      </> : <>
        {outcome}
        {choices.kind === "ready" && choices.handles.length ? (
          <Button size="large" shape="pill" disabled={busy || !checked || !picked.length} aria-busy={busy} onClick={() => void invite()}>
            <span className="inviteMates__confirmation">{busy ? "Inviting…" : picked.length ? `Invite ${mateNames(picked)}` : "Choose friends"}</span>
          </Button>
        ) : (
          <Button size="large" shape="pill" onClick={() => show("link")}>Show QR code and link</Button>
        )}
      </>}
    >
      {view === "link" ? <>
        <button type="button" className="nightAction inviteMates__back" onClick={() => show("mates")}><ArrowLeft size={ICON_SIZE.inline} aria-hidden="true" />Back to friends</button>
        <div className="inviteMates__qr"><InviteQr url={link} label="QR code for your invite link" /></div>
      </> : null}
      <div className="nightSheet__card">
        <strong>{night.title}</strong>
        <p>{timeOpen ? "Time: vote open" : night.when}</p>
        <p className="nightScreen__soft">{night.where}</p>
        {night.mapVenueId ? <Link<string> className="nightAction inviteMates__map" href={venueMapUrl(night.mapVenueId)} prefetch={false}>See the pub on the map</Link> : null}
      </div>
      <Replies replies={replies} />
      <label className="nightSheet__field">
        Your message
        <textarea rows={3} maxLength={INVITE_TEXT_MAX} value={text} disabled={busy} onChange={(event) => setTyped(event.target.value)} />
      </label>
      {view === "mates" ? <>
        <NightFact icon={QrCode} title="QR code or invite link" onClick={() => show("link")} />
        {previous && <Link<string> prefetch={false} className="nightAction" href={`/plan/${state.plan.id}#share` as Route}>
          {timeOpen ? "See the time votes" : "Vote on a time first"}
        </Link>}
        {previous?.length ? <details>
          <summary>Last time with {previous.join(", ")}</summary>
          <p>Tick their handle below, or copy an invite to send yourself.</p>
          {previous.map(name => <Button key={name} variant="secondary" disabled={busy} onClick={() => void copy(name)}>Copy for {name}</Button>)}
        </details> : null}
        {groups === null ? (
          <Button variant="secondary" disabled={busy} onClick={() => void findGroups()}>Pick from a group chat</Button>
        ) : groups.length ? (
          <label className="nightSheet__field">Pick from
            <select disabled={busy} value={source} onChange={event => { setPicked([]); setSource(event.target.value); }}>
              <option value="">Your friends</option>
              {groups.map(chat => <option key={chat.id} value={chat.id}>{conversationRowName(chat, handle ?? "")}</option>)}
            </select>
          </label>
        ) : <p>No group chats yet.</p>}
        {people ? <>
          <p>Only the people you tick get a message.</p>
          <Link<string> className="nightAction" prefetch={false} href={planChatHref(people.groupId, state.plan.id)}>Open the chat</Link>
        </> : null}
        <MateList mates={choices} previous={previous} fromGroup={!!people} picked={picked} invited={invited} busy={busy} onToggle={toggle} onRetry={retryMates} />
      </> : null}
    </NightSheet>
  );
}

function InviteOutcome({ said, problem, changed }: { said: string; problem: string; changed: boolean }) {
  return <>
    {said && <p className="nightNote" role="status">{said}</p>}
    {problem ? <p role="alert">{problem}</p> : changed && <p role="status">Availability changed. Check your choices.</p>}
  </>;
}

function Replies({ replies }: { replies: PlanInviteRsvpSummary | null }) {
  if (!replies) return null;
  const { guests, counts } = replies;
  if (!guests.length) return <p className="inviteMates__replies"><strong>No replies yet</strong></p>;
  return (
    <div className="inviteMates__replies" role="group" aria-label="Replies">
      <strong aria-live="polite">{repliesLine(counts)}</strong>
      <ul className="nightSheet__list">
        {guests.map((guest, index) => (
          <li key={guest.id} className="inviteMates__row">
            <InviteFace order={guests.length - 1 - index} />
            <span>{guest.displayName}</span>
            <small>{guest.status === "going" ? "Going" : "Maybe"}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MateList({ mates, picked, invited, busy, onToggle, onRetry, previous, fromGroup }: {
  previous?: string[]; fromGroup: boolean;
  mates: Mates; picked: readonly string[]; invited: ReadonlySet<string>; busy: boolean;
  onToggle: (mate: string) => void; onRetry: () => void;
}) {
  if (mates.kind === "loading") return <p className="nightScreen__soft" role="status">Loading friends…</p>;
  if (mates.kind === "failed") {
    return <div><p role="status">Couldn’t load your friends.</p><button type="button" className="nightAction" onClick={onRetry}>Try again</button></div>;
  }
  if (!mates.handles.length) return <p className="nightScreen__soft">No friends yet. Friends follow each other. Anyone can use the link.</p>;
  return (
    <fieldset className="inviteMates__mates" disabled={busy}>
      <legend>{fromGroup ? "Current members" : "Your friends"}</legend>
      <ul className="nightSheet__list">
        {mates.handles.map((mate) => (
          <li key={mate}>
            <label className="inviteMates__row">
              <HandleAvatar handle={mate} className="inviteMates__avatar" />
              <span>{displayHandle(mate)}{previous?.includes(displayHandle(mate)) ? " · Last time" : ""}</span>
              {invited.has(mate) ? <small>Invited</small> : (
                <input
                  type="checkbox" checked={picked.includes(mate)}
                  disabled={!picked.includes(mate) && picked.length >= SUMMON_MAX_MATES}
                  onChange={() => onToggle(mate)}
                />
              )}
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
