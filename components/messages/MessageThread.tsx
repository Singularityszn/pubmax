"use client";

import { Send, ChevronLeft, ImageIcon, MapPin, Plus, CalendarDays, UsersRound } from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import SignInButton from "@/components/auth/SignInButton";
import MessageAttachmentPicker, {
  type MessageAttachKind,
  type MessageAttachmentPickerHandle,
} from "@/components/messages/MessageAttachmentPicker";
import { usePublicProfileCard } from "@/components/auth/usePublicProfileCard";
import MessageAvatar from "@/components/messages/MessageAvatar";
import { ThreadLoading, ThreadLoadingShell } from "@/components/messages/MessageLoading";
import MessageContactCard from "@/components/messages/MessageContactCard";
import MessageConfirmDialog from "@/components/messages/MessageConfirmDialog";
import MessageContactPicker from "@/components/messages/MessageContactPicker";
import MessageEventCard from "@/components/messages/MessageEventCard";
import MessageEventPicker from "@/components/messages/MessageEventPicker";
import MessagePhoto from "@/components/messages/MessagePhoto";
import MessagePhotoRecoveryNotice from "@/components/messages/MessagePhotoRecoveryNotice";
import { useMessageInputSize } from "@/components/messages/useMessageInputSize";
import MessagePollCard from "@/components/messages/MessagePollCard";
import MessagePollComposer from "@/components/messages/MessagePollComposer";
import MessageThreadMenu from "@/components/messages/MessageThreadMenu";
import MessageNotificationSettings from "@/components/messages/MessageNotificationSettings";
import { useMessageThreadPresence } from "@/components/messages/useMessageThreadPresence";
import MessageVenueCard from "@/components/messages/MessageVenueCard";
import { useMessageAdultGate } from "@/components/messages/useMessageAdultGate";
import { useThreadViewportFit } from "@/components/messages/useThreadViewportFit";
import { useThreadReadingPosition } from "@/components/messages/useThreadReadingPosition";
import { useThreadReadRetry } from "@/components/messages/useThreadReadRetry";
import MessageVenuePicker from "@/components/messages/MessageVenuePicker";
import { authedActionFetch } from "@/lib/authedFetch";
import { trackEvent } from "@/lib/analytics";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { MOBILE_MEDIA_QUERY } from "@/lib/breakpoints";
import { discardBody } from "@/lib/responseBody";
import {
  MESSAGE_ATTACH_PHOTO_LABEL,
  MESSAGE_ATTACH_VENUE_LABEL,
} from "@/lib/messageAttachments";
import {
  GROUP_EMPTY_THREAD_LINE,
  GROUP_LEAVE_CONFIRM_LINE,
  GROUP_LEAVE_CONFIRM_TITLE,
  GROUP_LEAVE_FAILED_LINE,
  GROUP_LEAVE_LABEL,
  GROUP_LEFT_LINE,
  groupMemberCountLine,
} from "@/lib/messageGroupThread";
import {
  CHAT_DELETE_CONFIRM_LINE,
  CHAT_DELETE_CONFIRM_TITLE,
  CHAT_DELETE_FAILED_LINE,
  CHAT_DELETE_LABEL,
  CHAT_DELETED_LINE,
  MESSAGE_UNSEND_CONFIRM_LINE,
  MESSAGE_UNSEND_CONFIRM_TITLE,
  MESSAGE_UNSEND_FAILED_LINE,
  MESSAGE_UNSEND_LABEL,
  MESSAGE_UNSENT_LINE,
} from "@/lib/messageRemovals";
import { announceMessagesRead } from "@/lib/messagesUnreadSignal";
import type { MessagePollView } from "@/lib/messagePoll";
import {
  linkifyMessageBody,
  MAX_MESSAGE_BODY,
  otherHandleFromThreadRead,
  threadHeaderPrimaryLine,
  threadCardHandle,
  threadHeaderSecondaryLine,
  threadIdentityFromInboxRow,
  threadIdentityFromWire,
  type ConversationDTO,
  type MessageDTO,
  type ThreadIdentity,
  unreadForViewer,
} from "@/lib/messages";
import { subscribeToMessages } from "@/lib/messagesRealtime";
import {
  buildMessageTimeline,
  MESSAGE_READ_STATE_LABEL,
  type TimelineItem,
} from "@/lib/messageTimeline";
import { normalizeHandle } from "@/lib/profiles";
import { safeLocalStorage } from "@/lib/safeStorage";
import { forgetSurfaceSnapshot, readSurfaceSnapshot } from "@/lib/surfaceDataCache";
import { messageSnapshotKey, rememberMessageSnapshot, rememberSentMessage, type ThreadSnapshot } from "@/lib/messageReadSnapshots";
import {
  readSoftKeyboardOpen,
  serverSoftKeyboardOpen,
  subscribeSoftKeyboard,
} from "@/lib/softKeyboard";

import { useMessageComposer } from "@/components/messages/useMessageComposer";
import { messagePhotos, pendingMessageLabel } from "@/lib/messageComposer";

import "@/app/messages/messages.css";
import "@/components/messages/messagePhotos.css";

// The message thread (PRD E4): bubbles (mine right / coral, theirs left /
// panel), a composer with the 1000-char cap, and a light abuse "Report"
// affordance per received message. Live via realtime SIGNALS
// (subscribeToMessages) with a MANDATORY polling fallback — the payload is never
// rendered; every signal refetches through the participant-gated API so the
// courtesy check re-applies to every row.
//
// COURTESY-CURTAIN, NOT PRIVACY: the viewer's own self-asserted `pubmax_handle`
// decides which bubbles are "mine". A GET that isn't a participant returns 404 —
// the page below shows a friendly not-found rather than a leak.
//
// Bubble width constraints: app/messages/messages.css.
//
// Timeline, layout, reveal and read-state rules:
// docs/rules/components-venue-plan-and-message-surfaces.md.
//
// Delivery and retry rules:
// docs/rules/lib-shared-seams-stores-http-freshness-brand.md#message-retries.
//
// Attachment rules: lib/messageAttachments.ts.

const HANDLE_KEY = "pubmax_handle";
/** The counter shows only once a message is close to the cap. */
const COUNTER_FROM = MAX_MESSAGE_BODY - 100;

function readHandle(authHandle?: string | null): string {
  const canonical = normalizeHandle(authHandle ?? "");
  if (canonical) return canonical;
  return normalizeHandle(safeLocalStorage()?.getItem(HANDLE_KEY) ?? "");
}

/**
 * Whether Enter alone should SEND. A physical keyboard has a modifier to reach
 * for; a phone keyboard's return key is how a person starts a new line, so
 * hijacking it there would make a two-line message impossible to type. Read
 * once per mount and re-read when the pointer changes (a tablet with a keyboard
 * attached is both).
 */
function useEnterSends(): boolean {
  const [enterSends, setEnterSends] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(pointer: fine)");
    const apply = () => setEnterSends(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);
  return enterSends;
}

function subscribeMobileViewport(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const query = window.matchMedia(MOBILE_MEDIA_QUERY);
  query.addEventListener("change", onStoreChange);
  return () => query.removeEventListener("change", onStoreChange);
}

function getMobileViewportSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia(MOBILE_MEDIA_QUERY).matches;
}

// lib/messages validates league invitation links before they become app navigation.
function MessageBody({ body }: { body: string }): React.JSX.Element {
  const segments = useMemo(() => linkifyMessageBody(body), [body]);
  return (
    <>
      {segments.map((seg, i) =>
        seg.type === "mention" ? (
          <Link key={i} href={`/u/${encodeURIComponent(seg.handle)}`} className="messageMention">
            {seg.raw}
          </Link>
        ) : seg.type === "league-invite" ? (
          <Link key={i} href={seg.href} className="messageMention">{seg.text}</Link>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
    </>
  );
}

function ThreadReadRecovery({ visible, pending, onRetry }: { visible: boolean; pending: boolean; onRetry: () => void }) {
  if (!visible) return null;
  return <p className="inboxStaleNotice threadReadRecovery" role="status">
    Couldn&rsquo;t refresh these messages. They show what loaded last.
    <button type="button" className="threadRetryBtn" aria-disabled={pending} aria-busy={pending} onClick={onRetry}>
      {pending ? "Trying again…" : "Try again"}
    </button>
  </p>;
}

type ThreadState =
  | "loading"
  | "ready"
  | "notfound"
  | "signedout"
  | "unreachable"
  /** This reader has just left a group. The thread stays; the way in does not. */
  | "left"
  /** This reader has just deleted the chat from their own inbox. */
  | "deleted";

type ThreadReadKey = {
  conversationId: string;
  accountRevision: number;
};

function sameThreadReadKey(
  key: ThreadReadKey | null,
  conversationId: string,
  accountRevision: number,
): boolean {
  return key?.conversationId === conversationId && key?.accountRevision === accountRevision;
}

function assertOlderMessagePage(
  body: { messages?: MessageDTO[]; hasOlderMessages?: boolean },
  before: string,
): asserts body is { messages: MessageDTO[]; hasOlderMessages: boolean } {
  if (!Array.isArray(body.messages) || typeof body.hasOlderMessages !== "boolean" || body.messages.some(message =>
    !message.visibilitySequence || !/^[1-9]\d*$/.test(message.visibilitySequence) || BigInt(message.visibilitySequence) >= BigInt(before),
  ) || (body.hasOlderMessages && body.messages.length === 0)) throw new Error("Incomplete chat history");
}

type ThreadHead = { key: ThreadReadKey; identity: ThreadIdentity | null; otherHandle: string };

function retainedThreadHead(key: ThreadReadKey, identity: ThreadIdentity | null, messages: MessageDTO[], viewer: string, previous: ThreadHead | null): ThreadHead {
  const held = sameThreadReadKey(previous?.key ?? null, key.conversationId, key.accountRevision) ? previous : null;
  return {
    key,
    identity: identity ?? held?.identity ?? null,
    otherHandle: otherHandleFromThreadRead(identity, messages, viewer) || held?.otherHandle || "",
  };
}

/** Which picker is open. One at a time, because one attachment rides at a time. */
type OpenPicker = "venue" | "contact" | "event" | "poll" | null;

/** A removal waiting on its confirm. */
type PendingRemoval =
  | { kind: "unsend"; messageId: string }
  | { kind: "delete" }
  | { kind: "leave" };

/**
 * The inbox row for one conversation, for naming an EMPTY thread's head.
 *
 * Never throws and never rejects: a head with no name is a cosmetic gap, not a
 * thread that failed to read, and this runs inside the read. Null means the
 * inbox could not be asked at all, so the caller may ask again; a resolved read
 * with no matching row answers with an empty name and is not asked twice.
 */
async function nameFromInboxRow(
  viewerHandle: string,
  conversationId: string,
): Promise<{ identity: ThreadIdentity | null; otherHandle: string } | null> {
  try {
    const res = await authedActionFetch(
      `/api/messages?handle=${encodeURIComponent(viewerHandle)}`,
      {},
      { requiresIdentity: true },
    );
    if (!res.ok) {
      discardBody(res);
      return null;
    }
    const body = (await res.json()) as { conversations?: ConversationDTO[] };
    const row = (body.conversations ?? []).find(
      (conversation) => conversation.id === conversationId,
    );
    if (!row) return { identity: null, otherHandle: "" };
    return {
      identity: threadIdentityFromInboxRow(row),
      otherHandle: row.otherHandle ?? "",
    };
  } catch {
    return null;
  }
}

/** The thread route marks what was waiting as read in the same read it answers. */
function announceIfWaitingRead(messages: readonly MessageDTO[], viewer: string): void {
  if (unreadForViewer(messages, viewer) > 0) announceMessagesRead();
}

export default function MessageThread({
  conversationId,
}: {
  conversationId: string;
}): React.JSX.Element {
  useMessageThreadPresence(conversationId);
  const { accountRevision, user, handle: authHandle } = useAuth();
  // The phase settles once per boot, and the refresh below re-keys on it so a
  // thread that waited for the session reloads the moment it answers.
  const viewerSession = useViewerSession();
  const snapshotKey = messageSnapshotKey(user?.id, accountRevision, readHandle(authHandle), conversationId);
  const [handle, setHandle] = useState("");
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [deletionRead, setDeletionRead] = useState<{ key: ThreadReadKey; messages: MessageDTO[]; hasOlderMessages: boolean } | null>(null);
  const [otherHandle, setOtherHandle] = useState("");
  const [state, setState] = useState<ThreadState>("loading");
  const [reportFailure, setReportFailure] = useState<{ owner: string; message: string } | null>(null);
  const [failedRead, setFailedRead] = useState<ThreadReadKey | null>(null);
  const { fromRefusal, adultGateDialog } = useMessageAdultGate();
  const [picking, setPicking] = useState<OpenPicker>(null);
  const [identity, setIdentity] = useState<ThreadIdentity | null>(null);
  // The other person's own face and name. A group is not a person, so it asks
  // for nobody; a direct thread falls back to the handle until the card lands.
  const card = usePublicProfileCard(threadCardHandle(identity, otherHandle));
  const [mobileAttachOpen, setMobileAttachOpen] = useState(false);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  // ONE removal asked at a time, and the thread's own confirm answers it.
  const [confirming, setConfirming] = useState<PendingRemoval | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removalError, setRemovalError] = useState("");
  const [removalAccountRevision, setRemovalAccountRevision] = useState(accountRevision);
  if (removalAccountRevision !== accountRevision) {
    setRemovalAccountRevision(accountRevision);
    setDeletionRead(null);
    setConfirming(null);
    setRemoving(false);
    setRemovalError("");
  }
  const listRef = useRef<HTMLUListElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const loadedForRef = useRef<ThreadReadKey | null>(null);
  const headRef = useRef<ThreadHead | null>(null);
  const [viewRevision, setViewRevision] = useState<ThreadReadKey | null>(null);
  const requestGenerationRef = useRef(0);
  /**
   * The oldest read whose answer may still land. A read that lands raises it
   * to its own generation, so an older read answering later is dropped; a new
   * conversation or reader raises it past every read already sent.
   * A confirmed write also outranks reads that started before it.
   */
  const readFloorRef = useRef(0);
  const removedForRef = useRef<ThreadReadKey | null>(null);
  const removalEpochRef = useRef(0);
  useLayoutEffect(() => () => {
    removalEpochRef.current += 1;
    removedForRef.current = null;
  }, [accountRevision, conversationId]);
  const conversationIdRef = useRef(conversationId);
  /** Whether the inbox has already been asked to name THIS empty thread. */
  const askedInboxForNameRef = useRef(false);
  const accountRevisionRef = useRef(accountRevision);
  useLayoutEffect(() => {
    if (conversationIdRef.current === conversationId) return;
    readFloorRef.current = requestGenerationRef.current + 1;
    loadedForRef.current = null;
    setViewRevision(null);
    setRevealedId(null);
    setConfirming(null);
    setRemoving(false);
    setRemovalError("");
    setIdentity(null);
    setOtherHandle("");
    setMessages([]);
    setDeletionRead(null);
    askedInboxForNameRef.current = false;
    conversationIdRef.current = conversationId;
  }, [conversationId]);
  useLayoutEffect(() => {
    accountRevisionRef.current = accountRevision;
  }, [accountRevision]);
  const attachmentPickerRef = useRef<MessageAttachmentPickerHandle | null>(null);
  const enterSends = useEnterSends();
  const isMobileViewport = useSyncExternalStore(
    subscribeMobileViewport,
    getMobileViewportSnapshot,
    () => false,
  );
  const keyboardOpen = useSyncExternalStore(
    subscribeSoftKeyboard,
    readSoftKeyboardOpen,
    serverSoftKeyboardOpen,
  );

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const fromAuth = normalizeHandle(authHandle ?? "");
      setHandle(fromAuth || readHandle());
    });
    return () => {
      active = false;
    };
  }, [authHandle]);

  const restoreSnapshot = useCallback((key: string | null, requestKey: ThreadReadKey) => {
    if (!key || sameThreadReadKey(loadedForRef.current, requestKey.conversationId, requestKey.accountRevision)) return;
    const held = readSurfaceSnapshot<ThreadSnapshot>(key);
    if (!held) return;
    loadedForRef.current = requestKey;
    headRef.current = { key: requestKey, identity: held.identity, otherHandle: held.otherHandle };
    setViewRevision(requestKey);
    setMessages(held.messages);
    setIdentity(held.identity);
    setOtherHandle(held.otherHandle);
    setState("ready");
  }, []);

  // Refetch the thread through the participant-gated API. A 404 = we're not a
  // participant (or the conversation is gone) → show not-found, never a leak.
  // Wave I2: 401 without sign-in -> signedout; Bearer via authedActionFetch.
  // A fetch that fails before THIS conversation has loaded lands on
  // "unreachable" so the loading line only ever stands for a load that is still
  // running; once this conversation HAS loaded, a failed poll keeps the messages
  // already on screen. The ref is keyed by id, not a bare flag: the thread pane
  // sits beside the inbox, so switching conversations reuses this instance.
  // A NEWER READ DOES NOT CANCEL AN OLDER ONE. An upstream outage the SDK
  // retries can hold a read past the next poll; when each poll superseded the
  // read before it, no answer ever landed. Every read of this thread may land
  // unless a newer one already has (see readFloorRef).
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const requestRevision = accountRevision;
      if (requestRevision !== accountRevisionRef.current) return;
      if (sameThreadReadKey(removedForRef.current, conversationId, requestRevision)) return;
      const requestKey: ThreadReadKey = { conversationId, accountRevision: requestRevision };
      const generation = requestGenerationRef.current + 1;
      requestGenerationRef.current = generation;
      const stillCurrent = () =>
        !signal?.aborted &&
        generation >= readFloorRef.current &&
        conversationIdRef.current === requestKey.conversationId &&
        accountRevisionRef.current === requestKey.accountRevision;
      const land = () => {
        readFloorRef.current = generation;
      };
      const showReadFailure = () => {
        setFailedRead(requestKey);
        setViewRevision(requestKey);
        if (!sameThreadReadKey(loadedForRef.current, conversationId, requestRevision)) {
          setState("unreachable");
        }
      };
      if (!stillCurrent()) return;
      if (!user) {
        land();
        loadedForRef.current = null;
        setViewRevision(viewerSession.unresolved ? null : requestKey);
        // The live session has not answered yet: a thread that cannot be read
        // is still loading. Calling it signed-out here showed a signed-in
        // drinker the sign-in door on their own conversation.
        setState(viewerSession.unresolved ? "loading" : "signedout");
        return;
      }
      const h = readHandle(authHandle);
      if (!h) {
        land();
        loadedForRef.current = null;
        setViewRevision(requestKey);
        setState("signedout");
        return;
      }
      restoreSnapshot(snapshotKey, requestKey);
      try {
        const res = await authedActionFetch(
          `/api/messages/${encodeURIComponent(conversationId)}?handle=${encodeURIComponent(h)}`,
          { signal }, { requiresIdentity: true },
        );
        if (!stillCurrent()) {
          discardBody(res);
          return;
        }
        if (res.status === 401) {
          land();
          if (snapshotKey) forgetSurfaceSnapshot(snapshotKey);
          discardBody(res);
          loadedForRef.current = null;
          setViewRevision(requestKey);
          setState("signedout");
          return;
        }
        if ([403, 404].includes(res.status)) {
          land();
          if (snapshotKey) forgetSurfaceSnapshot(snapshotKey);
          discardBody(res);
          loadedForRef.current = null;
          setViewRevision(requestKey);
          setState("notfound");
          return;
        }
        if (!res.ok) {
          land();
          discardBody(res);
          showReadFailure();
          return;
        }
        const body = (await res.json()) as {
          messages?: MessageDTO[];
          hasOlderMessages?: boolean;
          conversation?: {
            kind?: string;
            members?: unknown;
            title?: unknown;
          };
        };
        if (!stillCurrent()) return;
        if (!body || !Array.isArray(body.messages)) throw new Error("Malformed thread history");
        land();
        setFailedRead(null);
        const next = body.messages;
        // The thread route marks what was waiting as read in this same read, so
        // the nav's unread badge is told now instead of at its next poll.
        announceIfWaitingRead(next, h);
        loadedForRef.current = requestKey;
        setViewRevision(requestKey);
        setDeletionRead(typeof body.hasOlderMessages === "boolean"
          ? { key: requestKey, messages: next, hasOlderMessages: body.hasOlderMessages }
          : null);
        setMessages(next);
        setState("ready");
        // WHO THE THREAD IS WITH comes from the read's membership when it has
        // one; only then may a group title win. An empty direct thread has no
        // message to read a name off, so the inbox row for this id names it.
        // A GROUP is named by its title or its people, never by one of them,
        // so its head keeps drawing from the group's own name.
        const identityFromRead = threadIdentityFromWire(body.conversation);
        const head = retainedThreadHead(requestKey, identityFromRead, next, h, headRef.current);
        let nextIdentity = head.identity;
        let nextOther = head.otherHandle;
        rememberMessageSnapshot(snapshotKey, { messages: next, identity: nextIdentity, otherHandle: nextOther });
        if (!identityFromRead && next.length === 0 && !askedInboxForNameRef.current) {
          // ONE read of the inbox per thread, and only for an empty one with
          // no membership: it names the head and nothing else leans on it, so
          // it may never fail a thread read that already succeeded, and a
          // request that never landed is asked again on the next refresh.
          const named = await nameFromInboxRow(h, conversationId);
          if (!stillCurrent()) return;
          if (named) {
            askedInboxForNameRef.current = true;
            nextIdentity = named.identity ?? nextIdentity;
            if (named.identity?.kind !== "group") nextOther = named.otherHandle || nextOther;
          }
        }
        if (!stillCurrent()) return;
        // A NAME ALREADY LEARNED FOR THIS THREAD IS NEVER TAKEN BACK. A later
        // read that carries no membership leaves the head as it was rather than
        // flipping a named person back to the neutral word.
        headRef.current = { key: requestKey, identity: nextIdentity, otherHandle: nextOther };
        setIdentity(nextIdentity);
        setOtherHandle(nextOther);
        rememberMessageSnapshot(snapshotKey, { messages: next, identity: nextIdentity, otherHandle: nextOther }, true);
        setState("ready");
      } catch (err) {
        // An abort is our own teardown, never a failure the reader should see.
        const aborted =
          signal?.aborted || (err instanceof Error && err.name === "AbortError");
        if (!aborted && stillCurrent()) {
          showReadFailure();
        }
      }
    },
    [accountRevision, conversationId, user, authHandle, viewerSession.unresolved, snapshotKey, restoreSnapshot],
  );

  const onStored = useCallback((stored: MessageDTO) => {
    readFloorRef.current = requestGenerationRef.current + 1;
    setDeletionRead(null);
    rememberSentMessage(snapshotKey, stored);
    setMessages(rows => rows.some(row => row.id === stored.id) ? rows : [...rows, stored]);
    void refresh();
  }, [snapshotKey, refresh]);
  const onSignedOut = useCallback(() => setState("signedout"), []);
  const {
    sentPhotos, releaseSentPhoto, draft, setDraft, pending, setPending, outbox, sending, preparing, preparationProgress, error,
    selectPhotos, clearPending, cancelPreparation, abandon, send, retrySend,
  } = useMessageComposer({ conversationId, accountRevision, user, authHandle, refresh, onStored, onSignedOut, fromRefusal });
  const inputRef = useMessageInputSize(draft);

  useEffect(() => {
    for (const [id, sent] of Object.entries(sentPhotos)) {
      const row = messages.find(message => message.id === id);
      if (sent.handle !== handle || !row || row.unsent || row.attachment?.kind !== "photo" || row.attachment.url !== sent.url) {
        releaseSentPhoto(id, sent.photo.previewUrl);
      }
    }
  }, [messages, handle, sentPhotos, releaseSentPhoto]);

  useLayoutEffect(() => {
    if (state === "deleted" || state === "left" || state === "notfound") abandon();
  }, [state, abandon]);

  // ONE OWNER OF THE POLL. subscribeToMessages owns every timer: the fallback
  // cadence when the socket is not live, a slow safety poll when it is, and no
  // poll at all while the tab is hidden. A second interval here used to poll
  // every ten seconds whatever the socket was doing and whether anyone was
  // looking. `handle` is deliberately not a dependency: the read derives the
  // handle itself, and re-keying on the state copy fetched the thread twice.
  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => refresh(controller.signal));
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    // Realtime signal-only nudge with a mandatory polling fallback. The nudge
    // never carries content - it just triggers the same gated refetch.
    const unsub = subscribeToMessages(conversationId, () => void refresh(), {
      poll: () => void refresh(),
    });
    return () => {
      controller.abort();
      // A read sent for the reader or thread this effect was keyed on may not
      // land on the next one.
      readFloorRef.current = requestGenerationRef.current + 1;
      window.removeEventListener("focus", onFocus);
      unsub();
    };
  }, [conversationId, refresh]);

  const { attachViewport } = useThreadViewportFit();
  const manualRead = useThreadReadRetry(snapshotKey, refresh);

  useThreadReadingPosition({
    listRef, scope: snapshotKey,
    ready: state === "ready", current: sameThreadReadKey(viewRevision, conversationId, accountRevision),
    history: messages, outbox, keyboardOpen, revealedId,
    recovery: sameThreadReadKey(failedRead, conversationId, accountRevision),
  });

  const over = draft.length > MAX_MESSAGE_BODY;
  const hasSomething = draft.trim().length > 0 || pending !== null;
  const canSend = hasSomething && !over && !sending && !preparing;
  const openPicker = useCallback((next: Exclude<OpenPicker, null>) => {
    setPicking(current => current === next ? null : next);
  }, []);
  const handleAttachKindSelected = useCallback((kind: MessageAttachKind) => {
    trackEvent("message_attach_selected", { kind });
  }, []);

  function sendMessage(): void {
    setPicking(null); setMobileAttachOpen(false); void send();
  }

  /**
   * Answering a poll. The card shows the server's OWN tally rather than one
   * counted here, because a count derived in two places is two counts.
   */
  const vote = useCallback(
    async (messageId: string, optionIndex: number): Promise<MessagePollView | null> => {
      const h = readHandle(authHandle);
      if (!user || !h) return null;
      const res = await authedActionFetch(
        `/api/messages/${encodeURIComponent(conversationId)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "vote", handle: h, messageId, optionIndex }),
        },
        { requiresIdentity: true },
      );
      if (!res.ok) {
        discardBody(res);
        return null;
      }
      const body = (await res.json().catch(() => null)) as { poll?: MessagePollView } | null;
      return body?.poll ?? null;
    },
    [conversationId, user, authHandle],
  );

  /**
   * The one door every removal goes through: unsend a message, delete the
   * chat, leave a group. The confirm stays open while the request runs and
   * shows the server's own sentence if it is refused, so nothing is taken away
   * on screen that the server did not take away.
   */
  const remove = useCallback(async () => {
    const pendingRemoval = confirming;
    const h = readHandle(authHandle);
    if (!pendingRemoval || !user || !h) return;
    const requestRevision = accountRevision;
    const removalEpoch = removalEpochRef.current;
    const stillCurrent = () =>
      removalEpochRef.current === removalEpoch &&
      conversationIdRef.current === conversationId &&
      accountRevisionRef.current === requestRevision;
    if (!stillCurrent()) return;
    let failedLine =
      pendingRemoval.kind === "unsend"
        ? MESSAGE_UNSEND_FAILED_LINE
        : pendingRemoval.kind === "delete"
          ? CHAT_DELETE_FAILED_LINE
          : GROUP_LEAVE_FAILED_LINE;
    if (pendingRemoval.kind === "delete" && (
      !deletionRead ||
      !sameThreadReadKey(deletionRead.key, conversationId, requestRevision) ||
      deletionRead.messages.some(message => !message.visibilitySequence || !/^\d+$/.test(message.visibilitySequence))
    )) {
      setRemovalError(CHAT_DELETE_FAILED_LINE);
      return;
    }
    setRemoving(true);
    setRemovalError("");
    try {
      let throughMessageId: string | null = null;
      if (pendingRemoval.kind === "delete") {
        const snapshot = deletionRead!;
        let history = snapshot.messages;
        let hasOlderMessages = snapshot.hasOlderMessages;
        if (hasOlderMessages) failedLine = "Couldn't load the full chat. Refresh it and try again.";
        while (hasOlderMessages) {
          const before = history.reduce<MessageDTO | null>((oldest, message) =>
            !oldest || BigInt(message.visibilitySequence!) < BigInt(oldest.visibilitySequence!) ? message : oldest, null,
          )?.visibilitySequence;
          if (!before) throw new Error("Incomplete chat history");
          const page = await authedActionFetch(
            `/api/messages/${encodeURIComponent(conversationId)}?handle=${encodeURIComponent(h)}&beforeSequence=${before}`,
            {}, { requiresIdentity: true },
          );
          if (!stillCurrent()) {
            discardBody(page);
            return;
          }
          if (!page.ok) {
            discardBody(page);
            throw new Error("Incomplete chat history");
          }
          const body = await page.json() as { messages?: MessageDTO[]; hasOlderMessages?: boolean };
          if (!stillCurrent()) return;
          assertOlderMessagePage(body, before);
          history = [...body.messages, ...history];
          hasOlderMessages = body.hasOlderMessages;
          setMessages(history);
          setDeletionRead({ ...snapshot, messages: history, hasOlderMessages });
        }
        throughMessageId = snapshot.messages.reduce<MessageDTO | null>((latest, message) =>
          !latest || BigInt(message.visibilitySequence!) > BigInt(latest.visibilitySequence!) ? message : latest, null,
        )?.id ?? null;
        failedLine = CHAT_DELETE_FAILED_LINE;
      }
      if (!stillCurrent()) return;
      const res = await authedActionFetch(
        `/api/messages/${encodeURIComponent(conversationId)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: pendingRemoval.kind,
            handle: h,
            ...(pendingRemoval.kind === "unsend" ? { messageId: pendingRemoval.messageId } : {}),
            ...(pendingRemoval.kind === "delete" ? { throughMessageId } : {}),
          }),
        },
        { requiresIdentity: true },
      );
      if (!stillCurrent()) {
        discardBody(res);
        return;
      }
      if (!res.ok) {
        const body: unknown = await res.json().catch(() => null);
        if (!stillCurrent()) return;
        setRemovalError(offlineOrMessage(errorMessageFrom(body, failedLine)));
        return;
      }
      discardBody(res);
      readFloorRef.current = requestGenerationRef.current + 1;
      if (snapshotKey) forgetSurfaceSnapshot(snapshotKey);
      const inboxKey = messageSnapshotKey(user.id, accountRevision, readHandle(authHandle));
      if (inboxKey) forgetSurfaceSnapshot(inboxKey);
      setConfirming(null);
      if (pendingRemoval.kind === "unsend") {
        const unsentId = pendingRemoval.messageId;
        setRevealedId(null);
        setMessages((rows) =>
          rows.map((row) =>
            row.id === unsentId
              ? { ...row, body: "", attachment: undefined, unsent: true }
              : row,
          ),
        );
        return;
      }
      removedForRef.current = { conversationId, accountRevision: requestRevision };
      // The inbox beside the thread and the nav badge both re-read now: a
      // chat that left this person's inbox takes its unread count with it.
      announceMessagesRead();
      // NO NAVIGATION. The honest thing is to SAY what happened and offer the
      // way back, the same shape every other finished state here takes.
      setState(pendingRemoval.kind === "delete" ? "deleted" : "left");
    } catch {
      if (stillCurrent()) setRemovalError(offlineOrMessage(failedLine));
    } finally {
      if (stillCurrent()) setRemoving(false);
    }
  }, [confirming, conversationId, user, authHandle, accountRevision, snapshotKey, deletionRead]);

  const ask = useCallback((removal: PendingRemoval) => {
    setRemovalError("");
    setConfirming(removal);
  }, []);

  const setReportError = useCallback((message: string) => {
    if (conversationIdRef.current !== conversationId || accountRevisionRef.current !== accountRevision) return;
    setReportFailure(message ? { owner: `${conversationId}:${accountRevision}`, message } : null);
  }, [conversationId, accountRevision]);
  const report = useCallback(
    async (messageId: string) => {
      const h = readHandle(authHandle);
      if (!user || !h) return;
      setReportError("");
      try {
        const res = await authedActionFetch(`/api/messages/${encodeURIComponent(conversationId)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "report", handle: h, messageId }),
        }, { requiresIdentity: true });
        if (!res.ok) {
          const body: unknown = await res.json().catch(() => null);
          setReportError(
            offlineOrMessage(errorMessageFrom(body, "Could not report that message. Try again."))
          );
          return;
        }
        discardBody(res);
        await refresh();
      } catch {
        setReportError(
          offlineOrMessage("Could not report that message. Try again.")
        );
      }
    },
    [conversationId, refresh, user, authHandle, setReportError],
  );

  const timeline = useMemo<TimelineItem[]>(() => {
    const rows: MessageDTO[] = outbox.length > 0 ? [...messages, ...outbox] : messages;
    return buildMessageTimeline(rows, handle, new Date(), { kind: identity?.kind });
  }, [messages, outbox, handle, identity?.kind]);
  const outboxIds = useMemo(() => new Set(outbox.map((row) => row.id)), [outbox]);
  const outboxPhotoUrls = useMemo(
    () => new Map(outbox.map((row) => [row.id, row.pendingPhoto])),
    [outbox],
  );

  if (!sameThreadReadKey(viewRevision, conversationId, accountRevision)) {
    return <ThreadLoadingShell attachViewport={attachViewport} />;
  }

  if (state === "signedout" && viewerSession.signedOut) {
    return (
      <div className="conversationPreview messagesSignInPrompt">
        <p>Sign in to read and send messages.</p>
        <SignInButton />
      </div>
    );
  }
  if (state === "signedout") {
    return <ThreadLoadingShell attachViewport={attachViewport} />;
  }
  if (state === "left") {
    return (
      <p className="conversationPreview" role="status">
        {GROUP_LEFT_LINE} <Link href="/messages">Back to inbox</Link>
      </p>
    );
  }
  if (state === "deleted") {
    return (
      <p className="conversationPreview" role="status">
        {CHAT_DELETED_LINE} <Link href="/messages">Back to inbox</Link>
      </p>
    );
  }
  if (state === "notfound") {
    return (
      <p className="conversationPreview">
        Conversation not found. <Link href="/messages">Back to inbox</Link>
      </p>
    );
  }
  if (state === "unreachable") {
    return (
      <div className="threadFailure" role="status">
        <p>This conversation won&rsquo;t open right now. Your messages are safe.</p>
        <button
          type="button"
          className="threadRetryBtn"
          onClick={() => {
            setViewRevision(null);
            setState("loading");
            void refresh();
          }}
        >
          Try again
        </button>
        <Link href="/messages">Back to inbox</Link>
      </div>
    );
  }

  /**
   * WHAT RODE WITH ONE MESSAGE. A nested function rather than a component, the
   * decomposition idiom this tree already uses: the element tree stays
   * identical where a component would add a fibre, and ESLint scores the
   * branch count here rather than on the whole thread.
   */
  function renderAttachment(m: MessageDTO, sendingRow: boolean): React.JSX.Element | null {
    const attachment = m.attachment;
    if (!attachment) return null;
    if (attachment.kind === "photo") {
      return (
        <MessagePhoto
          key={`${user?.id ?? ""}:${accountRevision}:${conversationId}:${m.id}:${attachment.url}:${handle}`}
          previewUrl={sentPhotos[m.id]?.url === attachment.url && sentPhotos[m.id]?.handle === handle ? sentPhotos[m.id]?.photo.previewUrl : undefined}
          onStoredLoad={() => releaseSentPhoto(m.id, sentPhotos[m.id]?.photo.previewUrl)}
          url={attachment.url}
          width={attachment.width}
          height={attachment.height}
          senderHandle={m.senderHandle}
          handle={handle}
        />
      );
    }
    if (attachment.kind === "venue") return <MessageVenueCard card={attachment.card} />;
    if (attachment.kind === "contact") return <MessageContactCard card={attachment.card} />;
    if (attachment.kind === "event") return <MessageEventCard card={attachment.card} />;
    return (
      <MessagePollCard
        poll={attachment.poll}
        disabled={sendingRow}
        onVote={(optionIndex) => vote(m.id, optionIndex)}
      />
    );
  }

  /** What a revealed message offers: Unsend on your own, Report on theirs. */
  function renderMessageAction(
    m: MessageDTO,
    mine: boolean,
    sendingRow: boolean,
  ): React.JSX.Element | null {
    if (m.unsent || sendingRow) return null;
    if (mine) {
      return (
        <button
          type="button"
          className="messageUnsendBtn"
          onClick={() => ask({ kind: "unsend", messageId: m.id })}
        >
          {MESSAGE_UNSEND_LABEL}
        </button>
      );
    }
    if (m.flagged) return <span className="messageFlagged">Reported</span>;
    return (
      <button type="button" className="messageReportBtn" onClick={() => void report(m.id)}>
        Report
      </button>
    );
  }

  /** The confirm for whichever removal is being asked. */
  function renderConfirm(): React.JSX.Element | null {
    if (!confirming) return null;
    const copy =
      confirming.kind === "unsend"
        ? {
            title: MESSAGE_UNSEND_CONFIRM_TITLE,
            line: MESSAGE_UNSEND_CONFIRM_LINE,
            label: MESSAGE_UNSEND_LABEL,
          }
        : confirming.kind === "delete"
          ? {
              title: CHAT_DELETE_CONFIRM_TITLE,
              line: CHAT_DELETE_CONFIRM_LINE,
              label: CHAT_DELETE_LABEL,
            }
          : {
              title: GROUP_LEAVE_CONFIRM_TITLE,
              line: GROUP_LEAVE_CONFIRM_LINE,
              label: GROUP_LEAVE_LABEL,
            };
    return (
      <MessageConfirmDialog
        title={copy.title}
        line={copy.line}
        confirmLabel={copy.label}
        busy={removing}
        error={removalError}
        onConfirm={() => void remove()}
        onCancel={() => setConfirming(null)}
      />
    );
  }

  const showCounter = draft.length >= COUNTER_FROM;
  const isGroup = identity?.kind === "group";
  // ONE naming rule for every kind (`threadHeaderPrimaryLine`), the same one
  // the inbox row reads through `conversationRowName`: a direct thread is the
  // other person, a group is its title or its people. Null is the neutral word.
  const threadName = threadHeaderPrimaryLine(identity, otherHandle, handle, card?.displayName);
  const threadHandle = threadHeaderSecondaryLine(identity, otherHandle, card?.displayName);

  /** Whichever picker is open, in the composer dock. One at a time, by design. */
  function renderPicker(): React.JSX.Element | null {
    if (picking === "venue") {
      return (
        <MessageVenuePicker
          onCancel={() => setPicking(null)}
          onPick={(venue) => {
            setPicking(null);
            setPending({ kind: "venue", venue });
          }}
        />
      );
    }
    if (picking === "contact") {
      return (
        <MessageContactPicker
          onCancel={() => setPicking(null)}
          onPick={(contactHandle) => {
            setPicking(null);
            setPending({ kind: "contact", handle: contactHandle });
          }}
        />
      );
    }
    if (picking === "event") {
      return (
        <MessageEventPicker
          onCancel={() => setPicking(null)}
          onPick={(planId) => {
            setPicking(null);
            setPending({ kind: "event", planId });
          }}
        />
      );
    }
    if (picking === "poll") {
      return (
        <MessagePollComposer
          onCancel={() => setPicking(null)}
          onPick={(poll) => {
            setPicking(null);
            setPending({ kind: "poll", poll });
          }}
        />
      );
    }
    return null;
  }

  function renderPickerRegion(): React.JSX.Element | null {
    const visibleError = error || (reportFailure?.owner === `${conversationId}:${accountRevision}` ? reportFailure.message : "");
    return visibleError || preparationProgress || picking || pending ? (
      <div className="composerPickerRegion">
        {visibleError ? <div className="threadError" role="alert">{visibleError}
          {retrySend && pending ? <button type="button" className="composerPhotoRetry" disabled={!canSend} onClick={() => sendMessage()}>Retry send</button> : null}
        </div> : null}
        {preparationProgress ? <p className="composerPreparing" role="status">Preparing photos… <span role="progressbar" aria-label="Photo preparation" aria-valuenow={preparationProgress.completed} aria-valuemin={0} aria-valuemax={preparationProgress.total}>{preparationProgress.completed} of {preparationProgress.total}</span> <button type="button" className="composerPhotoRetry" onClick={cancelPreparation}>Cancel</button></p> : null}

        {renderPicker()}

        {pending ? (
          <div className="composerPending">
            {pending.kind === "photo" ? (
              <span className="composerPhotoPreviews">
                {/* eslint-disable-next-line @next/next/no-img-element -- local previews */}
                {messagePhotos(pending).map((photo, index) => <img key={photo.previewUrl} className="composerPendingThumb" src={photo.previewUrl} width={photo.width} height={photo.height} alt={`Selected photo ${index + 1}`} />)}
              </span>
            ) : (
              <MapPin size={16} aria-hidden="true" className="composerPendingIcon" />
            )}
            <span className="composerPendingLabel" role="status">{pendingMessageLabel(pending)}</span>
            <button type="button" className="composerPendingRemove" onClick={clearPending}>
              Remove
            </button>
          </div>
        ) : null}
      </div>
    ) : null;
  }

  /** Who the thread is with. A group is named by its people, never linked to. */
  function renderThreadWith(): React.JSX.Element {
    if (isGroup) {
      // A GROUP IS NOT A PERSON, so its head is not a link to a profile: its
      // name is the title or the people in it.
      return (
        <span className="threadWith">
          <span className="messageAvatar messageAvatarGroup" style={{ "--message-avatar-size": "36px" } as React.CSSProperties} aria-hidden="true"><UsersRound size={20} /></span>
          <span className="threadWithGroup">
            <span className="threadWithHandle">{threadName}</span>
            <span className="threadWithMembers">
              {groupMemberCountLine(identity?.members.length ?? 0)}
            </span>
          </span>
        </span>
      );
    }
    if (threadName) {
      return (
        <Link data-pressable href={`/u/${encodeURIComponent(otherHandle)}`} className="threadWith">
          <MessageAvatar
            handle={otherHandle}
            avatarUrl={card?.avatarUrl}
            label={card?.displayName}
            size={36}
          />
          <span className="threadWithNames">
            <span className="threadWithHandle">{threadName}</span>
            {threadHandle ? <span className="threadWithSub">{threadHandle}</span> : null}
          </span>
        </Link>
      );
    }
    return (
      <span className="threadWith">
        <span className="threadWithHandle">Conversation</span>
      </span>
    );
  }

  function renderComposer(): React.JSX.Element {
    return (
      <div className="composerDock">
        <MessagePhotoRecoveryNotice activeConversationId={conversationId} />
        {renderPickerRegion()}

        <div className="composer">
          <div className="composerControls">
            {/* THE SHEET IS THE ONE HOME FOR EVERY KIND, at every width: five
                kinds is five icons, and a composer row cannot hold five and a
                field and Send on a 320px screen. The two shortcuts beside it
                are the two a drinker reaches for most. */}
            {isMobileViewport ? (
              <button
                type="button"
                className="composerMobileAttach"
                aria-label="Add an attachment"
                aria-expanded={mobileAttachOpen}
                disabled={sending || preparing}
                onClick={() => {
                  setPicking(null);
                  setMobileAttachOpen(true);
                }}
              >
                <Plus size={20} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                className="composerAttach composerMoreDesktop"
                aria-label="More to attach"
                aria-expanded={mobileAttachOpen}
                disabled={sending || preparing}
                onClick={() => {
                  setPicking(null);
                  setMobileAttachOpen(true);
                }}
              >
                <Plus size={20} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="composerAttach composerPhotoDesktop"
              aria-label={MESSAGE_ATTACH_PHOTO_LABEL}
              aria-pressed={pending?.kind === "photo"}
              disabled={sending || preparing}
              onClick={() => {
                setPicking(null);
                attachmentPickerRef.current?.select("photos");
              }}
            >
              <ImageIcon size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="composerAttach composerVenueDesktop"
              aria-label={MESSAGE_ATTACH_VENUE_LABEL}
              aria-pressed={pending?.kind === "venue"}
              disabled={sending || preparing}
              onClick={() => openPicker("venue")}
            >
              <MapPin size={20} aria-hidden="true" />
            </button>
          </div>
          <div className="composerField">
            <textarea
              ref={inputRef}
              className="composerInput"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Message…"
              maxLength={MAX_MESSAGE_BODY + 100}
              rows={1}
              aria-label="Message"
              /* A message is somebody talking. The keyboard helps them the way it
                 helps them everywhere else: sentence case, autocorrect on, spelling
                 checked. Turning these off is what makes a web composer feel unlike
                 the messaging app beside it. */
              autoCapitalize="sentences"
              autoCorrect="on"
              spellCheck
              enterKeyHint={enterSends ? "send" : "enter"}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey) return;
                // On a phone the return key writes a new line; only a keyboard with
                // a modifier to spare sends on it.
                if (!enterSends) return;
                e.preventDefault();
                if (canSend) sendMessage();
              }}
            />
            {showCounter ? (
              <span
                className={over ? "composerCount composerCountOver" : "composerCount"}
                aria-live="polite"
              >
                {draft.length}/{MAX_MESSAGE_BODY}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            className="composerSend"
            aria-label="Send"
            disabled={!canSend}
            onMouseDown={(event) => {
              if (document.activeElement === event.currentTarget.parentElement?.querySelector(".composerInput")) event.preventDefault();
            }}
            onClick={() => sendMessage()}
          >
            <Send size={20} aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="messageThread">
      {/* The shell owns the visible viewport on phones and tablets. */}
      <div
        ref={attachViewport}
        className="messageThreadShell"
        data-keyboard-open={keyboardOpen ? "" : undefined}
      >
      <div className="threadHeaderGroup">
      <div className="threadHeader">
        <Link data-pressable href="/messages" className="threadBackLink" aria-label="Back to inbox">
          <ChevronLeft size={24} aria-hidden="true" />
        </Link>
        {renderThreadWith()}
        <MessageNotificationSettings key={conversationId} conversationId={conversationId} />
        <MessageThreadMenu
          isGroup={isGroup}
          onDeleteChat={() => ask({ kind: "delete" })}
          onLeaveGroup={() => ask({ kind: "leave" })}
        />
      </div>

      <ThreadReadRecovery
        visible={sameThreadReadKey(failedRead, conversationId, accountRevision)}
        pending={manualRead.pending}
        onRetry={() => void manualRead.retry()}
      />
      </div>
      {state === "loading" ? (
        <ThreadLoading />
      ) : (
        <ul className="threadMessages" ref={listRef}>
          {timeline.length === 0 ? (
            <li className="threadEmpty" aria-live="polite">
              {otherHandle ? (
                <MessageAvatar
                  handle={otherHandle}
                  avatarUrl={card?.avatarUrl}
                  label={card?.displayName}
                  size={72}
                />
              ) : null}
              <p className="threadEmptyTitle">
                {threadName ?? "Nothing here yet."}
              </p>
              <p className="threadEmptyLine">
                {isGroup
                  ? GROUP_EMPTY_THREAD_LINE
                  : "Say hello. This one stays between the two of you."}
              </p>
              <div className="threadStarters" role="group" aria-label="Start the conversation">
                <button type="button" disabled={sending || preparing} onClick={() => openPicker("venue")}>
                  <MapPin size={16} aria-hidden="true" /> Share a pub
                </button>
                <button type="button" disabled={sending || preparing} onClick={() => openPicker("event")}>
                  <CalendarDays size={16} aria-hidden="true" /> Share a plan
                </button>
              </div>
            </li>
          ) : null}
          {timeline.map((item) => {
            if (item.kind === "day") {
              return (
                <li key={`day-${item.key}`} className="threadDay" aria-label={item.label}>
                  <span>{item.label}</span>
                </li>
              );
            }
            const m = item.message;
            const mine = item.mine;
            const sendingRow = outboxIds.has(m.id);
            const revealed = revealedId === m.id;
            const pendingPhoto = outboxPhotoUrls.get(m.id);
            return (
              <li
                key={m.id}
                className={mine ? "messageRow messageRowMine" : "messageRow"}
                data-first={item.first ? "" : undefined}
                data-last={item.last ? "" : undefined}
                data-revealed={revealed ? "" : undefined}
                data-sending={sendingRow ? "" : undefined}
              >
                <div className="messageLine">
                  {isGroup && !mine && item.first ? <span className="messageSender">@{m.senderHandle}</span> : null}
                  <div className="messageBubbleGroup">
                  {m.unsent ? (
                    <div
                      className="messageUnsent"
                      onClick={() => setRevealedId((current) => (current === m.id ? null : m.id))}
                    >
                      {MESSAGE_UNSENT_LINE}
                    </div>
                  ) : (
                  <div
                    className={[
                      mine ? "messageBubble messageBubbleMine" : "messageBubble messageBubbleTheirs",
                      (m.attachment?.kind === "photo" || pendingPhoto) && !m.body ? "messageBubblePhoto" : "",
                    ].filter(Boolean).join(" ")}
                    onClick={() => setRevealedId((current) => (current === m.id ? null : m.id))}
                  >
                    {renderAttachment(m, sendingRow)}
                    {pendingPhoto ? (
                      <figure className="messagePhotoFigure" style={{ "--message-photo-aspect": pendingPhoto.width / pendingPhoto.height } as React.CSSProperties}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- local preview while the upload is pending */}
                        <img className="messagePhoto messagePhotoSending" src={pendingPhoto.previewUrl} width={pendingPhoto.width} height={pendingPhoto.height} alt="Photo being sent" />
                      </figure>
                    ) : null}
                    {m.body ? <MessageBody body={m.body} /> : null}
                  </div>
                  )}
                  <div className="messageMeta">
                    <time className="messageClock" dateTime={m.createdAt}>
                      {item.clock}
                    </time>
                    {renderMessageAction(m, mine, sendingRow)}
                  </div>
                  </div>
                  {sendingRow ? (
                    <span className="messageReadState" role="status">
                      {outbox.find(row => row.id === m.id)?.queued ? "Waiting to send" : pendingPhoto ? <><progress aria-label="Sending photo" /> Sending photo</> : "Sending"}
                    </span>
                  ) : item.readState ? (
                    <span className="messageReadState">
                      {MESSAGE_READ_STATE_LABEL[item.readState]}
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
          <li className="threadListEnd" aria-hidden="true">
            <div ref={listEndRef} />
          </li>
        </ul>
      )}

      <MessageAttachmentPicker
        ref={attachmentPickerRef}
        open={mobileAttachOpen}
        disabled={sending || preparing}
        onOpenChange={setMobileAttachOpen}
        onFileChange={event => { setPicking(null); void selectPhotos(event); }}
        onKindSelected={handleAttachKindSelected}
        onAttachmentKind={(kind) => {
          trackEvent("message_attach_selected", { kind });
          openPicker(kind);
        }}
      />

      {renderComposer()}
      </div>
      {adultGateDialog}
      {renderConfirm()}
    </div>
  );
}
