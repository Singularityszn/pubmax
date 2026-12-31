"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { authedActionFetch } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { listCaption, sharedLists } from "@/lib/chatCollections";
import { FriendsFreeTonight } from "@/components/profile/FriendsFreeTonight";
import { groupStopCity, pubChoice } from "@/lib/groupChatIdeas";
import { groupPicks } from "@/lib/groupPicks";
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
        <SharedCards controls={controls} key={messages[0]?.id} messages={messages} conversationId={conversationId} viewer={viewer}
          older={older} onClose={onClose} onAdd={onAdd} />
      </div>
    </div>, document.body,
  );
}

function SharedCards({ controls, messages, conversationId, viewer, older, onClose, onAdd }: {
  controls: GroupControls;
  messages: readonly MessageDTO[]; conversationId: string; viewer: string; older: boolean; onClose: () => void; onAdd?: (venue?: PickedVenue, caption?: string) => void;
}) {
  const [extra, setExtra] = useState<{ rows: MessageDTO[]; more: boolean }>({ rows: [], more: older });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const rows = [...extra.rows, ...messages];
  const [collection, select] = useState("");
  const lists = sharedLists(conversationId, rows);
  const selected = lists.get(collection);
  const all = groupPicks(conversationId, rows);
  const { nights } = all;
  const places = selected ? groupPicks(conversationId, selected.messages).places : all.places;
  const caption = selected ? listCaption(selected.name) : undefined;
  async function loadEarlier() {
    if (request.current) return;
    const controller = request.current = new AbortController();
    const signal = AbortSignal.any([readProviderAccountSignal(), controller.signal]);
    setBusy(true);
    setError(false);
    try {
      const before = rows.reduce<string | undefined>((old, row) => {
        const sequence = row.visibilitySequence;
        if (!sequence || !/^[1-9]\d*$/.test(sequence)) throw new Error("Missing position");
        return !old || BigInt(sequence) < BigInt(old) ? sequence : old;
      }, undefined);
      if (!before) throw new Error("Missing page");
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
      setExtra({ rows: [...page.messages, ...extra.rows], more: page.hasOlderMessages });
    } catch {
      if (!signal.aborted) setError(true);
    } finally {
      request.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  return <>
    {lists.size > 0 && <label className="groupCollection">Shared list
      <select value={selected ? collection : ""} onChange={event => select(event.target.value)}>
        <option value="">All places</option>
        {[...lists].map(([key, value]) => <option key={key} value={key}>{value.name}</option>)}
      </select>
    </label>}
    {controls.members.length > 1 && <FriendsFreeTonight key={JSON.stringify([controls.members, collection])} chat={{
      group: { id: conversationId, kind: "group", title: null, handles: controls.members },
      pubs: places.flatMap(({ card, people }) => {
        const cityId = groupStopCity(card);
        return cityId ? [{ id: card.venueId, name: card.name, label: pubChoice(card), cityId, people }] : [];
      }),
    }} />}
    <GroupChatIdeas key={collection} messages={messages} conversationId={conversationId} cards={places.map(place => place.card)}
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
