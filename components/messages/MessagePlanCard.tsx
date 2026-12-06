"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import MessageEventCard from "@/components/messages/MessageEventCard";
import { messageEventPlanUrl, type MessageEventCard as EventCard } from "@/lib/messageAttachments";
import { messagePlanDetail, type MessagePlanDetail } from "@/lib/messagePlanDetail";
import { restorePlanCapability } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";

import "@/components/messages/messagePlanCard.css";

/**
 * The reader's own read of the plan. Null until it lands, and when it is not a
 * member's. A signed-in member's capability is restored first, so a second
 * device reads what the first one does. Each new read of the thread reads the
 * plan again, so a joiner or a changed stop shows without a reload.
 */
function usePlanDetail(planId: string, hostName: string, threadRead: unknown): MessagePlanDetail | null {
  const [read, setRead] = useState<{ planId: string; detail: MessagePlanDetail | null } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      await restorePlanCapability(planId).catch(() => null);
      if (controller.signal.aborted) return;
      const response = await fetch(`/api/plans/${encodeURIComponent(planId)}`, { cache: "no-store", signal: controller.signal });
      if (!response.ok) {
        discardBody(response);
        return;
      }
      const detail = messagePlanDetail(await response.json(), hostName);
      if (!controller.signal.aborted) setRead({ planId, detail });
    })().catch(() => undefined);
    return () => controller.abort();
  }, [planId, hostName, threadRead]);
  return read?.planId === planId ? read.detail : null;
}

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
  const detail = usePlanDetail(planId, card?.hostDisplayName ?? "", threadRead);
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
                {stop.price ? <span className="messagePlanCardPrice">{stop.price}</span> : null}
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
