"use client";

import Link from "next/link";

import MessageEventCard from "@/components/messages/MessageEventCard";
import { messageEventPlanUrl, type MessageEventCard as EventCard } from "@/lib/messageAttachments";
import { usePlanCardDetail } from "@/components/messages/usePlanCardDetail";

import "@/components/messages/messagePlanCard.css";

/**
 * A plan shared in a chat. A member of the plan sees its stops, the prices the
 * plan holds and who is in. Anyone else sees the anonymous preview card.
 */
export default function MessagePlanCard({ planId, card, threadRead }: {
  planId: string;
  card: EventCard | null;
  /** The thread's latest read. A new one reads the plan again. */
  threadRead: unknown;
}) {
  const detail = usePlanCardDetail(planId, card?.hostDisplayName ?? "", threadRead);
  if (!detail || !card) return <MessageEventCard card={card} />;
  return (
    <div className="messagePlanShare">
      <div className="messagePlanCard">
        <span className="messagePlanCardWhen">Plan · {card.startLabel}</span>
        <span className="messagePlanCardTitle">{detail.title}</span>
        {detail.perHead ? <span className="messagePlanCardHead"><span className="messagePlanCardFigure">{detail.perHead}</span> a head</span> : null}
        {detail.stops.length > 0 ? (
          <ol className="messagePlanCardStops">
            {detail.stops.map((stop, index) => (
              <li key={`${index}-${stop.name}`} className="messagePlanCardStop">
                <span className="messagePlanCardRank" aria-hidden="true">{index + 1}</span>
                <span className="messagePlanCardName">{stop.name}</span>
                {stop.closure ? <span className="messagePlanCardClosed">{stop.closure}</span>
                  : stop.price ? <span className="messagePlanCardPrice">{stop.price}</span> : null}
              </li>
            ))}
          </ol>
        ) : null}
        <Link<string> href={messageEventPlanUrl(planId)} className="messagePlanCardOpen">Open the plan</Link>
      </div>
      {detail.joined.length > 0 ? (
        <ul className="messagePlanJoined">
          {detail.joined.map((name) => <li key={name} className="messageSystemPill">{name} is in.</li>)}
        </ul>
      ) : null}
    </div>
  );
}
