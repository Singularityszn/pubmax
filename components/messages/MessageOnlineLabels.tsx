"use client";

import { useMessageOnline } from "@/lib/messageOnlineClient";

export function MessageOnlineCount({ members = [], viewer }: { members?: readonly string[]; viewer: string }) {
  const online = useMessageOnline().online;
  const count = members.filter((member) => member !== viewer && online.includes(member)).length;
  return count > 0 ? <> · {count} online</> : null;
}

export function MessageOnlineText({ handle }: { handle: string }) {
  const online = useMessageOnline().online.includes(handle);
  return online ? <span className="threadWithSub">Online</span> : null;
}

export function MessageOnlineThreadCount({ identity, viewer }: { identity: { members: readonly string[] } | null; viewer: string }) {
  return <MessageOnlineCount members={identity?.members} viewer={viewer} />;
}
