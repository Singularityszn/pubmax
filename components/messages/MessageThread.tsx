"use client";
import { ICON_SIZE } from "@/lib/iconScale";
import { Send, ChevronLeft, ImageIcon, MapPin, Plus } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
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
import { MessageOnlineThreadCount, MessageOnlineText } from "@/components/messages/MessageOnlineLabels";
import { personLabel, profileHref } from "@/lib/handleDisplay";
import GroupChatHome from "./GroupChatHome";
import GroupChatAvatar from "@/components/messages/GroupChatAvatar";
import { ThreadLoading, ThreadLoadingShell } from "@/components/messages/MessageLoading";
import MessageContactCard from "@/components/messages/MessageContactCard";
import MessageConfirmDialog from "@/components/messages/MessageConfirmDialog";
import MessageContactPicker from "@/components/messages/MessageContactPicker";
import MessagePlanCard from "@/components/messages/MessagePlanCard";
import MessageEventPicker from "@/components/messages/MessageEventPicker";
import MessagePhoto from "@/components/messages/MessagePhoto";
import MessagePhotoRecoveryNotice from "@/components/messages/MessagePhotoRecoveryNotice";
import { useMessageInputSize } from "@/components/messages/useMessageInputSize";
import MessagePollCard from "@/components/messages/MessagePollCard";
import MessagePollComposer from "@/components/messages/MessagePollComposer";
import MessageQuickReplies from "@/components/messages/MessageQuickReplies";
import { MessageBody, ThreadReadRecovery, sameThreadReadKey, assertOlderMessagePage, retainedThreadHead, type ThreadState, type ThreadReadKey, type ThreadHead } from "@/components/messages/MessageThreadRead";
import MessageThreadIntro from "@/components/messages/MessageThreadIntro";
import MessageThreadMenu from "@/components/messages/MessageThreadMenu";
import MessageNotificationSettings from "@/components/messages/MessageNotificationSettings";
import { useMessageThreadPresence } from "@/components/messages/useMessageThreadPresence";
import MessageVenueCard from "@/components/messages/MessageVenueCard";
import { useThreadViewportFit } from "@/components/messages/useThreadViewportFit";
import { useThreadReadingPosition } from "@/components/messages/useThreadReadingPosition";
import { useThreadReadRetry } from "@/components/messages/useThreadReadRetry";
import MessageVenuePicker from "@/components/messages/MessageVenuePicker";
import { authedActionFetch } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { trackEvent } from "@/lib/analytics";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { useFallThroughTap } from "@/lib/useFallThroughTap";
import { usePhoneLayout } from "@/lib/usePhoneLayout";
import { discardBody } from "@/lib/responseBody";
import {
  MESSAGE_ATTACH_PHOTO_LABEL,
  MESSAGE_ATTACH_VENUE_LABEL,
} from "@/lib/messageAttachments";
import {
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
import { submitMessageVote } from "@/lib/messageVoteClient";
import {
  MAX_MESSAGE_BODY,
  conversationAcceptsMessages,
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
import { safePlanReturnTo } from "@/lib/accountClaimReturnTo";
import { safeLocalStorage } from "@/lib/safeStorage";
import { forgetSurfaceSnapshot, readSurfaceSnapshot } from "@/lib/surfaceDataCache";
import { messageSnapshotKey, rememberMessageSnapshot, rememberSentMessage, type ThreadSnapshot } from "@/lib/messageReadSnapshots";
import {
  readSoftKeyboardOpen,
  serverSoftKeyboardOpen,
  subscribeSoftKeyboard,
} from "@/lib/softKeyboard";

import { useMessageComposer } from "@/components/messages/useMessageComposer";
import { composedBody, messagePhotos, pendingMessageLabel } from "@/lib/messageComposer";

import "@/app/messages/messages.css";
import "@/components/messages/messagePhotos.css";

// Realtime signals trigger a participant-gated read. Never render the signal payload.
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

type GroupRead = { key: string; incoming?: string; members: readonly string[] };

function announceIfWaitingRead(
  messages: readonly MessageDTO[], viewer: string, identity: ThreadIdentity | null,
  key: string | null, previous: GroupRead | null,
): GroupRead | null {
  const group = identity?.kind === "group" && key
    ? { key, members: identity.members, incoming: messages.findLast(row => row.senderHandle !== viewer)?.id }
    : null;
  // A lost response can still move the server's mark. The next read then
  // brings a new incoming message already marked read, but the badge is stale.
  if (unreadForViewer(messages, viewer) > 0 ||
      (group && group.key === previous?.key && (
        (group.incoming && group.incoming !== previous.incoming) ||
        previous.members.some(member => !group.members.includes(member))
      ))) {
    announceMessagesRead();
  }
  return group;
}

function sameBallot(row: MessageDTO, original: MessageDTO): boolean {
  if (row.id !== original.id || row.conversationId !== original.conversationId || row.unsent || row.flagged ||
      row.attachment?.kind !== "poll" || original.attachment?.kind !== "poll") return false;
  const current = row.attachment.poll;
  const previous = original.attachment.poll;
  if (!Array.isArray(current?.options) || !Array.isArray(previous?.options)) return false;
  return current.question === previous.question && current.totalVotes === previous.totalVotes &&
    current.viewerOptionIndex === previous.viewerOptionIndex && current.options.length === previous.options.length &&
    current.options.every(({ index, label, votes }, i) => {
      const prior = previous.options[i];
      return prior !== undefined && prior.index === index && prior.label === label && prior.votes === votes;
    });
}

export default function MessageThread({
  conversationId,
}: {
  conversationId: string;
}): React.JSX.Element {
  useMessageThreadPresence(conversationId);
  // A chat opened from a plan (lib/planChatSent.ts) goes back to that plan.
  const backHref = safePlanReturnTo(useSearchParams()?.get("from"));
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
  const [picking, setPicking] = useState<OpenPicker>(null);
  const dropFallThroughTap = useFallThroughTap();
  const [pickingFor, setPickingFor] = useState<{ conversationId: string; caption: string } | null>(null);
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
  const groupReadRef = useRef<GroupRead | null>(null);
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
  const isMobileViewport = usePhoneLayout();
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

  // Starting a new poll must not cancel a slow read. Only a newer answer
  // or a confirmed write can supersede it (see readFloorRef).
  const refresh = useCallback(
    async (signal?: AbortSignal, onReceiptFailure?: () => void) => {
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
      const showReadFailure = (status?: number) => {
        // A failed background receipt must not displace a valid message still in flight.
        if (status !== undefined && !onReceiptFailure) land();
        if (status === undefined || status >= 500) onReceiptFailure?.();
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
          discardBody(res);
          showReadFailure(res.status);
          return;
        }
        const body = (await res.json()) as {
          messages?: MessageDTO[];
          hasOlderMessages?: boolean;
          conversation?: {
            kind?: string;
            members?: unknown;
            title?: unknown;
            photoGeneration?: unknown;
          };
        };
        if (!stillCurrent()) return;
        if (!body || !Array.isArray(body.messages)) throw new Error("Malformed thread history");
        land();
        setFailedRead(null);
        const next = body.messages;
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
        groupReadRef.current = announceIfWaitingRead(next, h, head.identity, snapshotKey, groupReadRef.current);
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
  } = useMessageComposer({ conversationId, accountRevision, user, authHandle, refresh, onStored, onSignedOut });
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

  const removed = (state === "deleted" || state === "left") &&
    sameThreadReadKey(viewRevision, conversationId, accountRevision);
  // ONE OWNER OF THE POLL. subscribeToMessages owns every timer: the fallback
  // cadence when the socket is not live, a slow safety poll when it is, and no
  // poll at all while the tab is hidden. A second interval here used to poll
  // every ten seconds whatever the socket was doing and whether anyone was
  // looking. `handle` is deliberately not a dependency: the read derives the
  // handle itself, and re-keying on the state copy fetched the thread twice.
  useEffect(() => {
    if (removed) return;
    const controller = new AbortController();
    const account = readProviderAccountSignal();
    void Promise.resolve().then(() => refresh(controller.signal));
    const readNow = () => void refresh(controller.signal);
    window.addEventListener("focus", readNow);
    // Realtime signal-only nudge with a mandatory polling fallback. The nudge
    // never carries content - it just triggers the same gated refetch.
    const unsub = subscribeToMessages(conversationId, readNow, {
      poll: readNow,
      groupReceipts: {
        enabled: () => !account.aborted && groupReadRef.current?.key === snapshotKey &&
          sameThreadReadKey(loadedForRef.current, conversationId, accountRevision),
        refresh,
      },
    });
    const stop = () => {
      controller.abort();
      window.removeEventListener("focus", readNow);
      unsub();
    };
    account.addEventListener("abort", stop, { once: true });
    return () => {
      account.removeEventListener("abort", stop);
      stop();
      // A read sent for the reader or thread this effect was keyed on may not
      // land on the next one.
      readFloorRef.current = requestGenerationRef.current + 1;
    };
  }, [accountRevision, conversationId, refresh, removed, snapshotKey]);

  const { attachViewport } = useThreadViewportFit();
  const manualRead = useThreadReadRetry(snapshotKey, refresh);

  useThreadReadingPosition({
    listRef, scope: snapshotKey,
    ready: state === "ready", current: sameThreadReadKey(viewRevision, conversationId, accountRevision),
    history: messages, outbox, keyboardOpen, revealedId,
    recovery: sameThreadReadKey(failedRead, conversationId, accountRevision),
  });

  const length = Math.max(draft.length, composedBody(draft, pending).length);
  const over = length > MAX_MESSAGE_BODY;
  const hasSomething = draft.trim().length > 0 || pending !== null;
  const composerBusy = sending || preparing;
  const canSend = hasSomething && !over && !composerBusy;
  const openPicker = useCallback((next: Exclude<OpenPicker, null>) => {
    setPickingFor(null);
    setPicking(current => current === next ? null : next);
  }, []);
  const handleAttachKindSelected = useCallback((kind: MessageAttachKind) => {
    trackEvent("message_attach_selected", { kind });
  }, []);

  function sendMessage(): void {
    setPicking(null); setMobileAttachOpen(false); void send();
  }

  const vote = useCallback(
    async (message: MessageDTO, optionIndex: number, owner: AbortSignal): Promise<boolean> => {
      const h = readHandle(authHandle);
      if (!user || !h) return false;
      const epoch = removalEpochRef.current;
      const poll = await submitMessageVote(conversationId, h, message.id, optionIndex);
      if (!poll || owner.aborted || removalEpochRef.current !== epoch ||
          !sameThreadReadKey(loadedForRef.current, conversationId, accountRevision) ||
          sameThreadReadKey(removedForRef.current, conversationId, accountRevision)) return false;

      // Fence older reads. A read that already landed replaces the entire row
      // even when its ballot is unchanged. Keep any genuinely changed result.
      readFloorRef.current = requestGenerationRef.current + 1;
      const apply = (rows: MessageDTO[]) => rows.map((row): MessageDTO =>
        sameBallot(row, message) ? { ...row, attachment: { kind: "poll", poll } } : row,
      );
      setMessages(apply);
      const held = snapshotKey && readSurfaceSnapshot<ThreadSnapshot>(snapshotKey);
      if (held) rememberMessageSnapshot(snapshotKey, { ...held, messages: apply(held.messages) }, true);
      void refresh();
      return true;
    },
    [conversationId, user, authHandle, accountRevision, snapshotKey, refresh],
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
        if (hasOlderMessages) failedLine = "Couldn't load the full chat. Refresh and try again.";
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
            offlineOrMessage(errorMessageFrom(body, "Couldn't report that message. Try again."))
          );
          return;
        }
        discardBody(res);
        await refresh();
      } catch {
        setReportError(
          offlineOrMessage("Couldn't report that message. Try again.")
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
        Chat not found. <Link href="/messages">Back to inbox</Link>
      </p>
    );
  }
  if (state === "unreachable") {
    return (
      <div className="threadFailure" role="status">
        <p>Couldn&rsquo;t load this chat. Your messages are safe.</p>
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
    if (attachment.kind === "event") return <MessagePlanCard planId={attachment.planId} card={attachment.card} threadRead={messages} />;
    return (
      <MessagePollCard
        poll={attachment.poll}
        disabled={sendingRow}
        onVote={(optionIndex, signal) => vote(m, optionIndex, signal)}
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

  const showCounter = length >= COUNTER_FROM;
  const isGroup = identity?.kind === "group";
  const acceptsMessages = conversationAcceptsMessages({ kind: identity?.kind, otherHandle });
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
            setPending({ kind: "venue", venue, caption: pickingFor?.conversationId === conversationId ? pickingFor.caption : undefined });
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
          onPick={(planId, invite) => {
            setPicking(null);
            if (planId) setPending({ kind: "event", planId }); else setDraft([draft.trim(), invite].filter(Boolean).join(" "));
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

  function renderThreadWith(): React.JSX.Element {
    if (isGroup) {
      const current = sameThreadReadKey(deletionRead?.key ?? null, conversationId, accountRevision);
      return (
        <GroupChatHome key={`${accountRevision}:${conversationId}:${current}`} title={threadName ?? "Group"} viewer={handle}
          controls={{ render: renderAttachment, attachPoll: composerBusy || pending || picking
            ? undefined : poll => setPending({ kind: "poll", poll }) }}
          conversationId={conversationId} messages={current ? messages : null} older={!!deletionRead?.hasOlderMessages}
          onAdd={composerBusy || pending || picking || draft.trim() ? undefined : (venue, caption) => {
            if (venue) return setPending({ kind: "venue", venue, caption });
            setPickingFor(caption ? { conversationId, caption } : null);
            setPicking("venue");
          }}>
          <GroupChatAvatar key={`${accountRevision}:${conversationId}:${identity?.photoGeneration}`}
            conversationId={conversationId} generation={identity?.photoGeneration} handle={handle} size={36} />
          <span className="threadWithGroup">
            <span className="threadWithHandle">{threadName}</span>
            <span className="threadWithMembers">
              {groupMemberCountLine(identity?.members.length ?? 0)}<MessageOnlineThreadCount identity={identity} viewer={handle} />
            </span>
          </span>
        </GroupChatHome>
      );
    }
    if (threadName) {
      const names = (<>
        <MessageAvatar handle={otherHandle} avatarUrl={card?.avatarUrl} label={card?.displayName} size={36} onlineStatus />
        <span className="threadWithNames">
          <span className="threadWithHandle">{threadName}</span>
          <MessageOnlineText handle={otherHandle} displayHandle={threadHandle} />
        </span>
      </>);
      const href = profileHref(otherHandle);
      return href ? <Link<string> data-pressable href={href} className="threadWith">{names}</Link> : <span className="threadWith">{names}</span>;
    }
    return (
      <span className="threadWith">
        <span className="threadWithHandle">Conversation</span>
      </span>
    );
  }

  function renderComposer(): React.JSX.Element {
    if (!acceptsMessages) return <div className="composerDock"><p className="threadEmptyLine composerClosedNote">This account was deleted.</p></div>;
    return (
      <div className="composerDock">
        <MessagePhotoRecoveryNotice activeConversationId={conversationId} />
        {renderPickerRegion()}
        <MessageQuickReplies messages={messages} hidden={Boolean(draft || pending || picking || preparationProgress)} disabled={composerBusy} onSend={(text) => { setMobileAttachOpen(false); void send(text); }} />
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
                disabled={composerBusy}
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
                disabled={composerBusy}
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
              disabled={composerBusy}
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
              disabled={composerBusy}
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
              placeholder={!isGroup && threadName ? `Message ${threadName}…` : "Message…"}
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
                {length}/{MAX_MESSAGE_BODY}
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
    <div className="messageThread" onClickCapture={dropFallThroughTap}>
      {/* The shell owns the visible viewport on phones and tablets. */}
      <div
        ref={attachViewport}
        className="messageThreadShell"
        data-keyboard-open={keyboardOpen ? "" : undefined}
      >
      <div className="threadHeaderGroup">
      <div className="threadHeader">
        <Link<string> data-pressable href={backHref ?? "/messages"} className="threadBackLink" aria-label={backHref ? "Back to the plan" : "Back to inbox"}>
          <ChevronLeft size={ICON_SIZE.control} aria-hidden="true" />
        </Link>
        {renderThreadWith()}
        <MessageNotificationSettings key={conversationId} conversationId={conversationId} />
        <MessageThreadMenu
          key={`${accountRevision}:${conversationId}`}
          groupDetails={identity?.kind === "group" ? {
            conversationId, handle, title: identity.title, hasPhoto: Boolean(identity.photoGeneration),
            onSaved: () => void refresh(),
          } : undefined}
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
          <MessageThreadIntro name={threadName} otherHandle={otherHandle} card={card} isGroup={isGroup}
            empty={timeline.length === 0} acceptsMessages={acceptsMessages} disabled={composerBusy} onPick={openPicker} />
          {timeline.map((item) => {
            if (item.kind === "day") {
              return (
                <li key={`day-${item.key}`} className="threadDay" aria-label={item.label}>
                  <span>{item.label}</span>
                </li>
              );
            }
            const m = item.message;
            if (m.groupEvent && !m.unsent) {
              return <li key={m.id} className="messageGroupEvent">{m.body}</li>;
            }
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
                  {isGroup && !mine && item.first ? <span className="messageSender">{personLabel(m.senderHandle)}</span> : null}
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
                      (m.attachment?.kind === "photo" || m.attachment?.kind === "venue" || pendingPhoto) && !m.body ? "messageBubblePhoto" : "",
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
        disabled={composerBusy}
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
      {renderConfirm()}
    </div>
  );
}
