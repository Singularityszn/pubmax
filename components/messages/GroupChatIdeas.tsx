"use client";

import { ChartNoAxesColumn, ChevronDown, Images, MessagesSquare, Route, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { activityPoll, currentPoll, distinctPubs, editPoll, pollActivity, groupPalPrompt, groupMemories, groupStopCity, pubChoice, sharedRoute, wherePoll, type PollDraft } from "@/lib/groupChatIdeas";
import { ICON_SIZE } from "@/lib/iconScale";
import type { MessageVenueCard } from "@/lib/messageAttachments";
import type { MessagePollWrite } from "@/lib/messagePoll";
import type { MessageDTO } from "@/lib/messages";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { startPlanDraft } from "@/lib/startPlanDraft";
import MessagePollComposer from "./MessagePollComposer";
import "./groupChatIdeas.css";

export type GroupControls = {
  render: (message: MessageDTO, sending: boolean) => ReactNode;
  attachPoll?: (poll: MessagePollWrite) => void;
};

function IdeaTitle({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return <summary>
    <Icon size={ICON_SIZE.control} aria-hidden="true" />
    <span>{children}</span>
    <ChevronDown size={ICON_SIZE.inline} aria-hidden="true" />
  </summary>;
}

function ChoosePubs({ cards, close, lead }: {
  cards: MessageVenueCard[]; close: () => void; lead: ReturnType<typeof pollActivity>;
}) {
  const router = useRouter();
  const [picked, choose] = useState<string[]>([]);
  const chosen = picked.filter(id => cards.some(card => card.venueId === id));
  const [notice, setNotice] = useState("");
  const route = sharedRoute(cards, chosen);
  // A tick answers for one poll and its winner. A new poll starts unticked.
  const [asked, ask] = useState<string | null>(null);
  const vote = lead && `${lead.pollId}:${lead.activity}`;
  const include = asked === vote;
  const extra = lead && groupPalPrompt(cards, chosen, lead.activity);
  const prompt = include && extra ? extra : groupPalPrompt(cards, chosen);
  function start() {
    if (!route) return;
    const result = startPlanDraft(route.stops, () => window.confirm("Replace the plan you started? Cancel to keep it."),
      { cityId: route.cityId });
    if (result === "started" || result === "withheld") {
      close();
      router.push("/plan");
    }
    if (result === "unsaved") setNotice("Couldn’t save your plan. Check your browser’s storage settings.");
  }
  return <details name="chat-ideas" className="groupChatIdea">
    <IdeaTitle icon={Route}>Plan from these pubs</IdeaTitle>
    <div className="groupChatOptions">
      <p className="messageConfirmLine">Pick the stops in order. You can change them later.</p>
      {cards.map(card => {
        const index = chosen.indexOf(card.venueId);
        return <label key={card.venueId}>
          <input type="checkbox" checked={index >= 0} disabled={index < 0 &&
            (chosen.length >= MAX_PLAN_STOP_COUNT || Boolean(route && groupStopCity(card) !== route.cityId))}
            onChange={event => choose(event.target.checked
              ? [...chosen, card.venueId] : chosen.filter(id => id !== card.venueId))} />
          <span>{index >= 0 && <strong>{index + 1}. </strong>}{pubChoice(card)}</span>
        </label>;
      })}
      {route && cards.some(card => groupStopCity(card) !== route.cityId) &&
        <p className="messageConfirmLine">Pick pubs in one city for each plan.</p>}
      <Button disabled={!route} onClick={start}>Review plan</Button>
      {extra && <label>
        <input type="checkbox" checked={include} onChange={event => ask(event.target.checked ? vote : null)} />
        <span>Ask Pal about the top vote · {lead?.activity}</span>
      </label>}
      {prompt && <Button asChild variant="ghost">
        <Link prefetch={false} href={`/pal/chat#draft=${encodeURIComponent(prompt)}`}>Draft a question for Pal</Link>
      </Button>}
      {notice && <p role="alert">{notice}</p>}
    </div>
  </details>;
}

function GroupPoll({ cards, shared, attach }: { cards: MessageVenueCard[]; shared: MessageVenueCard[]; attach: (poll: MessagePollWrite) => void }) {
  const [held, edit] = useState<PollDraft | null>(null);
  const draft = held && currentPoll(held, shared);
  const where = wherePoll(cards, shared);
  const start = (poll: MessagePollWrite) => edit({ ...poll, pubs: poll.options.map(() => undefined) });
  return <details name="chat-ideas" className="groupChatIdea">
    <IdeaTitle icon={MessagesSquare}>Ask the group</IdeaTitle>
    {draft ? <MessagePollComposer draft={draft} onDraft={poll => edit(editPoll(draft, poll))}
      onPick={attach} onCancel={() => edit(null)} />
      : <div className="groupChatOptions">
        {where && <Button variant="secondary" onClick={() => edit(where)}>Vote on a pub</Button>}
        <Button variant="secondary" onClick={() => start(activityPoll)}>Choose an activity</Button>
        <Button variant="ghost" onClick={() => start({ question: "", options: ["", ""] })}>Write a poll</Button>
      </div>}
  </details>;
}

function SharedMedia({ title, rows, render }: { title: string; rows: MessageDTO[]; render: GroupControls["render"] }) {
  const [open, setOpen] = useState(false);
  const [limit, show] = useState(4);
  if (!rows.length) return null;
  return <details name="chat-ideas" className="groupChatIdea" onToggle={event => setOpen(event.currentTarget.open)}>
    <IdeaTitle icon={rows[0]?.attachment?.kind === "photo" ? Images : ChartNoAxesColumn}>{title} ({rows.length})</IdeaTitle>
    {open && <div className="groupChatOptions">
      {rows.slice(0, limit).map(message => <div key={message.id}>{render(message, false)}</div>)}
      {rows.length > limit && <Button variant="secondary" onClick={() => show(limit + 4)}>Show more</Button>}
    </div>}
  </details>;
}

export default function GroupChatIdeas({ conversationId, messages, list, cards, shared, controls, close }: {
  conversationId: string; messages: readonly MessageDTO[]; list: string; cards: MessageVenueCard[]; shared: MessageVenueCard[]; controls: GroupControls; close: () => void;
}) {
  const { photos, polls } = groupMemories(conversationId, messages);
  const eligible = distinctPubs(cards.filter(card => groupStopCity(card)));
  const attach = controls.attachPoll;
  return <div className="groupChatIdeas">
    {eligible.length > 1 && <ChoosePubs key={list} cards={eligible} lead={pollActivity(polls)} close={close} />}
    {attach && <GroupPoll cards={eligible} shared={shared} attach={poll => { close(); attach(poll); }} />}
    <SharedMedia title="Recent polls" rows={polls} render={controls.render} />
    <SharedMedia title="Recent photos" rows={photos} render={controls.render} />
  </div>;
}
