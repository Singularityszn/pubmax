"use client";

import { ChevronRight } from "lucide-react";
import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import type { GroupControls } from "./GroupChatIdeas";
import type { PickedVenue } from "./MessageVenuePicker";
import type { MessageDTO } from "@/lib/messages";

const GroupChatPicks = dynamic(() => import("./GroupChatPicks"), { ssr: false });

export default function GroupChatHome({ controls, title, children, messages, conversationId, viewer, older, onAdd }: {
  controls: GroupControls;
  title: string;
  children: ReactNode;
  messages: readonly MessageDTO[] | null;
  conversationId: string;
  viewer: string;
  older: boolean;
  onAdd?: (venue?: PickedVenue, caption?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="threadWith groupChatHome" disabled={!messages}
      aria-haspopup="dialog" aria-label={`${title}. Shared places and plans`} onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        setOpen(true);
      }}>
      {children}<ChevronRight size={16} aria-hidden="true" />
    </button>
    {open && messages && <GroupChatPicks controls={controls} title={title} messages={messages} conversationId={conversationId}
      viewer={viewer} older={older} onClose={() => setOpen(false)} onAdd={onAdd} />}
  </>;
}
