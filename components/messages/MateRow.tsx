import type { ReactNode } from "react";

import { displayHandle } from "@/lib/handleDisplay";

import MessageAvatar from "./MessageAvatar";
import type { MessageRecipient } from "./useMessageRecipientSearch";

export function mateName(person: MessageRecipient): string {
  return person.displayName?.trim() || displayHandle(person.handle);
}

/** One mate in a list: the face, the name, one quiet line and whatever ends the row. */
export default function MateRow({ person, line, end }: {
  person: MessageRecipient; line: string; end?: ReactNode;
}) {
  return (
    <>
      <MessageAvatar handle={person.handle} avatarUrl={person.avatarUrl} label={person.displayName} size={48} />
      <span className="mateRowBody">
        <span className="mateRowName">{mateName(person)}</span>
        <span className="mateRowLine">{line}</span>
      </span>
      {end}
    </>
  );
}
