import { CalendarDays, MapPin } from "lucide-react";
import Link from "next/link";

import type { PublicProfileCard } from "@/components/auth/publicProfileCard";
import { profileHref } from "@/lib/handleDisplay";
import { GROUP_EMPTY_THREAD_LINE } from "@/lib/messageGroupThread";

import MessageAvatar from "./MessageAvatar";

/** The top of a chat: who it is with and, before anything is said, two ways to start. */
export default function MessageThreadIntro({
  name, otherHandle, card, isGroup, empty, acceptsMessages, disabled, onPick,
}: {
  name: string | null;
  otherHandle: string;
  card: PublicProfileCard | null;
  isGroup: boolean;
  empty: boolean;
  acceptsMessages: boolean;
  disabled: boolean;
  onPick: (kind: "venue" | "event") => void;
}): React.JSX.Element | null {
  if (!empty && (isGroup || !otherHandle)) return null;
  const href = isGroup ? null : profileHref(otherHandle);
  return (
    <li className={empty ? "threadEmpty" : "threadIntro"} aria-live={empty ? "polite" : undefined}>
      {otherHandle ? (
        <MessageAvatar handle={otherHandle} avatarUrl={card?.avatarUrl} label={card?.displayName} size={72} />
      ) : null}
      <p className="threadEmptyTitle">{name ?? "Nothing here yet."}</p>
      {href ? <Link<string> href={href} prefetch={false} className="threadIntroProfile">View profile</Link> : null}
      {empty && acceptsMessages ? (
        <>
          <p className="threadEmptyLine">{isGroup ? GROUP_EMPTY_THREAD_LINE : "Say hello. This one stays between the two of you."}</p>
          <div className="threadStarters" role="group" aria-label="Start the conversation">
            <button type="button" disabled={disabled} onClick={() => onPick("venue")}>
              <MapPin size={16} aria-hidden="true" /> Share a pub
            </button>
            <button type="button" disabled={disabled} onClick={() => onPick("event")}>
              <CalendarDays size={16} aria-hidden="true" /> Share a plan
            </button>
          </div>
        </>
      ) : null}
    </li>
  );
}
