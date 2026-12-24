"use client";

import { MessageCircle, Search, SquarePen } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";

import RobinMark from "@/components/brand/RobinMark";
import EmptyState from "@/components/ui/empty-state";
import Screen from "@/components/ui/screen";
import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import MessageAvatar from "@/components/messages/MessageAvatar";
import GroupChatAvatar from "@/components/messages/GroupChatAvatar";
import MessageMateRows from "@/components/messages/MessageMateRows";
import { useMatesWithoutChat } from "@/components/messages/useMessageMates";
import { IconButton } from "@/components/ui/icon-button";
import MessageNotificationSettings from "@/components/messages/MessageNotificationSettings";
import { invalidateMessagesInbox } from "@/lib/messagesInboxClient";
import { InboxLoading, ThreadLoadingShell } from "@/components/messages/MessageLoading";
import { MOBILE_MEDIA_QUERY } from "@/lib/breakpoints";
import {
  conversationAcceptsMessages,
  conversationRowHandle,
  conversationRowMatches,
  conversationRowName,
} from "@/lib/messages";
import { MessageOnlineCount } from "@/components/messages/MessageOnlineLabels";
import { inboxTimeLabel } from "@/lib/messageTimeline";
import { readConnection, shouldPrefetch } from "@/lib/prefetchVenue";

import { useInboxThreadsLoader } from "./useInboxThreadsLoader";

// The messaging inbox (PRD E4 / Wave I2): conversations for the signed-in
// linked actor. Bearer via authedActionFetch; unsigned viewers get a sign-in prompt.
//
// LIVE THROUGH THE SAME SIGNAL LANE AS THE THREAD (lib/messagesRealtime.ts):
// the server nudges `live:inbox:<handle>` when a message lands in any of this
// handle's conversations, and the subscription owns the poll fallback and the
// hidden-tab backoff. Every signal is a refetch of the gated list; no content
// arrives on the socket.
//
// A PANE NOBODY CAN SEE FETCHES NOTHING. On a phone the thread route hides
// this pane (`.messagesInboxPane` at MOBILE_MEDIA_QUERY), yet it used to load
// the inbox on every thread open and poll it every 20s underneath the
// conversation. When the pane is hidden by the thread it reads nothing and
// subscribes to nothing; the list loads when the reader comes back to it.

// Both routes load the same inbox bundle. Only the conversation needs the thread.
export const MessageThread = dynamic(() => import("@/components/messages/MessageThread"), {
  loading: () => <ThreadLoadingShell />,
});

// The new-message dialog loads on demand to reduce the cold inbox download.
// Pointer-down or focus on New message starts that download before activation.
const loadMessagesNewGroup = () => import("@/components/messages/MessagesNewGroup");
const MessagesNewGroup = dynamic(loadMessagesNewGroup, { ssr: false });
const warmCompose = () => void loadMessagesNewGroup().catch(() => {});

type InboxFilter = "all" | "unread" | "groups";
const INBOX_FILTERS = [{ id: "all", label: "All" }, { id: "unread", label: "Unread" }, { id: "groups", label: "Groups" }] as const;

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

/**
 * What the empty thread pane says, decided by the LIVE session.
 *
 * The pane used to be server-rendered copy: "Choose someone from your inbox to
 * read the thread and reply." A page may not server-render per-account content
 * (the client-router-cache law), so it could not know it was saying that to
 * somebody with no account and therefore no inbox to choose from. It reads the
 * session here instead, the way every other surface that names or routes the
 * viewer does, and it says nothing at all until that session answers.
 */
export function MessagesThreadEmptyCopy(): React.JSX.Element | null {
  const viewerSession = useViewerSession();

  if (viewerSession.unresolved) return null;

  // Somebody with no account has no thread to choose, so the pane says nothing:
  // the inbox column carries the page's one empty state and one door, and the
  // two-pane frame folds away around it (app/messages/messages.css).
  if (viewerSession.signedOut) return null;

  return (
    <div>
      <MessageCircle className="messagesThreadEmptyIcon" size={44} aria-hidden="true" />
      <h2>Choose or start a chat</h2>
    </div>
  );
}

function filteredInboxCopy(hasSearch: boolean, filter: InboxFilter, partial: boolean, failed: boolean) {
  if (hasSearch) return { title: "No matching chats.", line: "Try another name.", action: "Clear search" };
  if (filter === "groups") return { title: "No group chats.", line: null, action: "Start a group" };
  const line = partial ? "Some unread counts couldn't be checked. Your conversations are in All."
    : failed ? "Couldn't check for new messages. Your conversations are in All."
      : null;
  return { title: "No unread chats.", line, action: "Show all chats" };
}

function ThreadWarmup() {
  useEffect(() => {
    function stop() {
      document.removeEventListener("visibilitychange", prepare);
      window.removeEventListener("online", prepare);
    }
    // Reading a conversation can mark it read. This import needs no thread ID.
    function prepare() {
      if (document.hidden || !navigator.onLine || !shouldPrefetch(readConnection(navigator))) return;
      stop();
      void import("@/components/messages/MessageThread").catch(() => {});
    }
    document.addEventListener("visibilitychange", prepare);
    window.addEventListener("online", prepare);
    prepare();
    return stop;
  }, []);
  return null;
}

export default function MessagesInboxClient({
  activeConversationId,
}: {
  activeConversationId?: string;
}): React.JSX.Element {
  const router = useRouter();
  const { accountRevision, user, handle: authHandle } = useAuth();
  const viewerSession = useViewerSession();
  const isMobileViewport = useSyncExternalStore(
    subscribeMobileViewport,
    getMobileViewportSnapshot,
    () => false,
  );
  // The thread route hides this pane on a phone; a hidden list owes no read.
  const paneHidden = Boolean(activeConversationId) && isMobileViewport;
  const [composeRevision, setComposeRevision] = useState<number | null>(null);
  const [inboxSearch, setInboxSearch] = useState<{ revision: number; query: string; filter: InboxFilter }>({ revision: accountRevision, query: "", filter: "all" });
  const {
    handle,
    conversations,
    needsSignIn,
    handleNotOwned,
    failed,
    partial,
    retrying,
    retry,
    refresh,
    accountDataReady,
  } = useInboxThreadsLoader({ accountRevision, user, authHandle, paneHidden, activeConversationId });

  const retryButton = (
    <button
      type="button"
      className="threadRetryBtn"
      onClick={retry}
      aria-busy={retrying || undefined}
    >
      {retrying ? "Trying again" : "Try again"}
    </button>
  );

  // One clock for the whole list per render, so every row's time is measured
  // from the same instant.
  const now = new Date();
  const searchQuery = inboxSearch.revision === accountRevision ? inboxSearch.query : "";
  const filter = inboxSearch.revision === accountRevision ? inboxSearch.filter : "all";
  const filteredConversations = conversations.filter((conversation) =>
    conversationRowMatches(conversation, handle, searchQuery) &&
    (filter !== "unread" || (conversation.unread ?? 0) > 0) &&
    (filter !== "groups" || conversation.kind === "group"),
  );
  const listed = [user, accountDataReady, !handleNotOwned, !viewerSession.signedOut].every(Boolean);
  const mateRows = useMatesWithoutChat(handle, {
    reads: listed && !paneHidden, shows: !failed && filter === "all", conversations, search: searchQuery,
  });
  const setFilter = (next: InboxFilter) => setInboxSearch({ revision: accountRevision, query: searchQuery, filter: next });
  const openCompose = () => setComposeRevision(accountRevision);
  const hasSearch = searchQuery.trim().length > 0;
  const { title, line, action } = filteredInboxCopy(hasSearch, filter, partial, failed);

  return (
    <Screen
      as="section"
      className={viewerSession.signedOut ? "messagesScreen messagesScreen--signedOut" : "messagesScreen"}
      title="Messages"
      titleId="messages-title"
      primary={
        viewerSession.signedOut ? (
          <Link href="/login?mode=signin&from=%2Fmessages">Sign in</Link>
        ) : (
          <div className="messagesInboxActions">
            <MessageNotificationSettings compact />
            <IconButton variant="ghost" className="pressable" type="button" onClick={openCompose} onPointerDown={warmCompose} onFocus={warmCompose} aria-label="New message" disabled={!user || !handle || handleNotOwned}>
              <SquarePen size={20} aria-hidden="true" />
            </IconButton>
          </div>
        )
      }
    >
      {!viewerSession.signedOut && user ? (
        <>
          {conversations.length > 0 ? <>
          <label className="messagesInboxSearch">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search conversations"
              placeholder="Name or handle"
              value={searchQuery}
              onChange={(event) => setInboxSearch({ revision: accountRevision, query: event.target.value, filter })}
            />
          </label>
          <div className="messagesInboxFilters" role="group" aria-label="Filter conversations">
            {INBOX_FILTERS.map((item) => (
              <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
          </> : null}
          {composeRevision === accountRevision ? <MessagesNewGroup
            key={`${accountRevision}:${handle}`}
            handle={handle}
            open={composeRevision === accountRevision}
            onClose={() => setComposeRevision(null)}
            allowDirect
            suggestedRecipients={accountDataReady ? conversations
              .filter((conversation) => conversation.kind !== "group" && conversationAcceptsMessages(conversation))
              .map((conversation) => ({
                handle: conversation.otherHandle,
                displayName: conversation.otherDisplayName,
                avatarUrl: conversation.otherAvatarUrl,
              })) : []}
            onOpened={(conversationId) => {
              setComposeRevision(null);
              invalidateMessagesInbox(handle);
              void refresh(undefined, true);
              router.push(`/messages/${encodeURIComponent(conversationId)}`);
            }}
          /> : null}
        </>
      ) : null}

      {viewerSession.signedOut && (needsSignIn || !user) ? (
        <EmptyState title="Chat with friends." />
      ) : !accountDataReady ? (
        <InboxLoading />
      ) : viewerSession.unresolved ? (
        <InboxLoading />
      ) : handleNotOwned ? (
        <EmptyState
          title={`@${handle} isn\u2019t linked to your account.`}
          action={<Link href="/u/you#account-settings">Claim a handle</Link>}
        >
          Messages open once your account claims this handle.
        </EmptyState>
      ) : failed && conversations.length === 0 ? (
        <div role="alert">
          <EmptyState title="Couldn&rsquo;t load your conversations." action={retryButton} />
        </div>
      ) : conversations.length === 0 ? mateRows.length > 0 ? null : (
        <div className="messagesInboxEmpty" role="status">
          <RobinMark />
          <EmptyState
            title="No messages yet."
            action={<Link href="/plan" prefetch={false}>Plan a night</Link>}
          />
        </div>
      ) : (
        <>
          {failed ? (
            <p className="inboxStaleNotice" role="status">
              <span>Couldn&rsquo;t refresh. Chats may be out of date.</span>
              {retryButton}
            </p>
          ) : partial ? (
            <p className="inboxStaleNotice" role="status">
              <span>Couldn&rsquo;t check for new messages.</span>
              {retryButton}
            </p>
          ) : null}
          {filteredConversations.length === 0 && mateRows.length === 0 ? (
            <div className="messagesFilteredEmpty" role="status">
              <MessageCircle size={24} aria-hidden="true" />
              <h2>{title}</h2>
              {line ? <p>{line}</p> : null}
              <button type="button" className="threadRetryBtn" onClick={() => {
                if (hasSearch) setInboxSearch({ revision: accountRevision, query: "", filter });
                else if (filter === "groups") openCompose();
                else setFilter("all");
              }}>
                {action}
              </button>
            </div>
          ) : null}
          {activeConversationId ? null : <ThreadWarmup />}
          <ul className="conversationList">
            {filteredConversations.map((c) => {
              const active = c.id === activeConversationId;
              const unread = (c.unread ?? 0) > 0;
              const classes = [
                "conversationItem",
                active ? "conversationItemActive" : "",
                unread ? "conversationItemUnread" : "",
              ]
                .filter(Boolean)
                .join(" ");
              const when = c.lastAt ? inboxTimeLabel(c.lastAt, now) : "";
              return (
                <li key={c.id} className={classes}>
                  <Link
                    href={`/messages/${encodeURIComponent(c.id)}`}
                    className="conversationLink"
                    data-pressable=""
                    aria-current={active ? "page" : undefined}
                  >
                    {c.kind === "group" ? (
                      <GroupChatAvatar key={`${accountRevision}:${c.id}:${c.photoGeneration}`}
                        conversationId={c.id} generation={c.photoGeneration} handle={handle} size={48} />
                    ) : (
                      <MessageAvatar handle={c.otherHandle} avatarUrl={c.otherAvatarUrl} label={c.otherDisplayName} size={48} onlineStatus />
                    )}
                    <div className="conversationBody">
                      {/* ONE naming rule for every kind (`conversationRowName`):
                          a DM is the other person, a group is its title or its
                          people, so the inbox and the thread head cannot each
                          invent a different name for one thread. */}
                      <div className="conversationHandle">
                        {conversationRowName(c, handle)}
                        {conversationRowHandle(c) ? (
                          <span className="conversationHandleSub">{conversationRowHandle(c)}</span>
                        ) : null}
                      </div>
                      <div className="conversationPreview">
                        {c.kind === "group" ? <span className="conversationGroupLabel">Group<MessageOnlineCount members={c.memberHandles} viewer={handle} /> · </span> : null}
                        {c.lastBody
                          ? `${c.lastFromMe && !c.lastGroupEvent ? "You: " : ""}${c.lastBody}`
                          : "No messages yet"}
                      </div>
                    </div>
                    <div className="conversationAside">
                      {when ? (
                        <time className="conversationTime" dateTime={c.lastAt}>
                          {when}
                        </time>
                      ) : null}
                      {unread ? (
                        <span className="conversationUnread" aria-label={`${c.unread ?? 0} unread`}>
                          {(c.unread ?? 0) > 99 ? "99+" : c.unread}
                        </span>
                      ) : null}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {listed ? (
        <MessageMateRows key={`${accountRevision}:${handle}`} viewer={handle} mates={mateRows} beside={Boolean(activeConversationId)} />
      ) : null}
    </Screen>
  );
}
