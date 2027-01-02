"use client";

import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { authedActionFetch } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { listCaption, sharedLists } from "@/lib/chatCollections";
import { firstSequence, groupPicks, refreshShares, replaceEarlier, type SharePages } from "@/lib/groupPicks";
import { isGroupMember } from "@/lib/messageGroupThread";
import type { PickedVenue } from "./MessageVenuePicker";
import type { MessageDTO } from "@/lib/messages";
import { discardBody } from "@/lib/responseBody";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { assertOlderMessagePage } from "./MessageThreadRead";
import MessageEventCard from "./MessageEventCard";
import GroupChatIdeas, { type GroupControls } from "./GroupChatIdeas";
import GroupPassport from "./GroupPassport";
import MessageVenueCard from "./MessageVenueCard";

export default function GroupChatPicks({ controls, title, messages, conversationId, viewer, older, onClose, onAdd }: {
  controls: GroupControls;
  title: string; messages: readonly MessageDTO[]; conversationId: string; viewer: string; older: boolean;
  onClose: () => void; onAdd?: (venue?: PickedVenue, caption?: string) => void;
}) {
  const heading = useId();
  const card = useRef<HTMLDivElement>(null);
  useFocusTrap(true, card);
  useDismissOnEscape(true, onClose);
  useEffect(() => { card.current?.focus({ preventScroll: true }); }, []);

  return createPortal(
    <div className="messageConfirmOverlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={card} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={heading}
        className="messageConfirmCard groupDetailsCard groupChatPicks">
        <div className="groupChatPicksHead">
          <h2 id={heading} className="messageConfirmTitle">{title}</h2>
          <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
        </div>
        <SharedCards controls={controls} messages={messages} conversationId={conversationId} viewer={viewer}
          older={older} onClose={onClose} onAdd={onAdd} />
      </div>
    </div>, document.body,
  );
}

function SharedCards({ controls, messages, conversationId, viewer, older, onClose, onAdd }: {
  controls: GroupControls;
  messages: readonly MessageDTO[]; conversationId: string; viewer: string; older: boolean; onClose: () => void; onAdd?: (venue?: PickedVenue, caption?: string) => void;
}) {
  const [pages, setPages] = useState<SharePages>({ rows: [], latest: messages, more: older, run: 0 });
  const extra = pages.latest === messages ? pages : refreshShares(pages, messages, older);
  if (extra !== pages) setPages(extra);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const newest = useRef(messages);
  useEffect(() => () => request.current?.abort(), []);
  const rows = [...extra.rows, ...messages];
  const [collection, select] = useState("");
  const lists = sharedLists(conversationId, rows);
  const selected = lists.get(collection);
  const all = groupPicks(conversationId, rows);
  const { nights } = all;
  const places = selected ? groupPicks(conversationId, selected.messages).places : all.places;
  const caption = selected ? listCaption(selected.name) : undefined;
  async function readBefore(before: string, signal: AbortSignal) {
    const query = new URLSearchParams({ handle: viewer, beforeSequence: before });
    const result = await authedActionFetch(`/api/messages/${encodeURIComponent(conversationId)}?${query}`, { signal }, { requiresIdentity: true });
    if (signal.aborted) return discardBody(result);
    if (!result.ok) {
      discardBody(result);
      if ([401, 403, 404].includes(result.status)) return onClose();
      throw new Error("Unavailable");
    }
    const page: { conversation?: { kind: string; members: string[]; id: string }; messages?: MessageDTO[]; hasOlderMessages?: boolean } = await result.json();
    if (signal.aborted) return;
    const group = page.conversation;
    if (group?.kind !== "group" || group.id !== conversationId || !Array.isArray(group.members) || !isGroupMember(group.members, viewer)) return onClose();
    assertOlderMessagePage(page, before);
    return page;
  }
  async function loadEarlier() {
    if (request.current) return;
    const controller = request.current = new AbortController();
    const signal = AbortSignal.any([readProviderAccountSignal(), controller.signal]);
    setBusy(true);
    setError(false);
    try {
      const before = firstSequence(rows);
      // A reply asked for before a refresh may hold a pub withdrawn since, so ask again.
      let asked, page;
      do {
        asked = newest.current;
        page = await readBefore(before, signal);
      } while (page && asked !== newest.current);
      if (!page) return;
      const { messages: read, hasOlderMessages: more } = page;
      setPages(now => now.run === extra.run && now.latest === asked ? { ...now, rows: [...read, ...now.rows], more } : now);
    } catch {
      if (!signal.aborted) setError(true);
    } finally {
      request.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }
  // The chat only refreshes its latest page, so each refresh reads the earlier pages again.
  // If that fails they close, because a pub in them may have been withdrawn.
  const readAgain = useEffectEvent(async (signal: AbortSignal) => {
    const { rows: held, run } = extra;
    if (!held.length) return;
    try {
      const last = BigInt(firstSequence(held));
      const fresh: MessageDTO[] = [];
      let before = firstSequence(messages);
      let more = true;
      while (more && BigInt(before) > last) {
        const page = await readBefore(before, signal);
        if (!page) return;
        fresh.unshift(...page.messages);
        more = page.hasOlderMessages;
        if (page.messages.length) before = firstSequence(page.messages);
      }
      return { failed: false, next: (now: SharePages) => now.run === run ? replaceEarlier(now, fresh, last) : now };
    } catch {
      if (signal.aborted) return;
      return { failed: true, next: (now: SharePages) => now.run === run ? { ...now, rows: [], more: true, run: run + 1 } : now };
    }
  });
  useEffect(() => {
    newest.current = messages;
    const controller = new AbortController();
    void readAgain(AbortSignal.any([readProviderAccountSignal(), controller.signal])).then(result => {
      if (!result || controller.signal.aborted) return;
      setPages(result.next);
      if (result.failed) setError(true);
    });
    return () => controller.abort();
  }, [messages]);

  return <>
    {lists.size > 0 && <label className="groupCollection">Shared list
      <select value={selected ? collection : ""} onChange={event => select(event.target.value)}>
        <option value="">All places</option>
        {[...lists].map(([key, value]) => <option key={key} value={key}>{value.name}</option>)}
      </select>
    </label>}
    <GroupChatIdeas messages={rows} conversationId={conversationId} list={selected ? collection : ""} cards={places.map(place => place.card)}
      shared={all.places.map(place => place.card)}
      controls={controls} close={onClose} />
    {!!places.length && <h3>Places to try</h3>}
    {!places.length && !nights.length && <p className="messageConfirmLine">Pubs you send in this chat appear here.</p>}
    {places.map(({ card, people }) => (
      <div className="groupChatPick" key={card.venueId}>
        {people.size > 1 && <strong>Shared by {people.size} people</strong>}
        <MessageVenueCard card={card} />
        {onAdd && !people.has(viewer) && (
          <Button variant="ghost" onClick={() => {
            onClose();
            onAdd({ id: card.venueId, name: card.name, area: card.area }, caption);
          }}>Suggest this too</Button>
        )}
      </div>
    ))}
    {onAdd && <Button type="button" variant="secondary" onClick={() => { onClose(); onAdd(undefined, caption); }}>
      {selected ? "Add a pub to the list" : "Suggest a pub"}
    </Button>}
    {nights.length > 0 && <>
      <GroupPassport key={JSON.stringify(nights.slice(0, 8).map(night => night.planId))}
        nights={nights} groupId={conversationId} viewer={viewer} />
      <h3>Shared plans</h3>
      {nights.map(night => <MessageEventCard key={night.planId} card={night} />)}
    </>}
    {error && <p role="alert">Couldn’t load earlier messages.</p>}
    {extra.more && <Button variant="ghost" disabled={busy} onClick={() => void loadEarlier()}>
      {busy ? "Loading…" : error ? "Try again" : "Load earlier shares"}
    </Button>}
  </>;
}
