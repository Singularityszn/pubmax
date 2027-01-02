"use client";

import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { authedFetch } from "@/lib/authedFetch";
import { normalizeHandle } from "@/lib/handleNormalize";
import type { ConversationDTO } from "@/lib/messages";
import { discardBody } from "@/lib/responseBody";

import { recipientRows, type MessageRecipient } from "./useMessageRecipientSearch";

type Answer = { key: string; mates: MessageRecipient[] | null };

/** The mates this account may message: mutual follows with no block or mute either way. */
export function useMessageMates(viewer: string, enabled = true, membership = "") {
  const { accountRevision } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const key = `${accountRevision}:${viewer}:${attempt}:${membership}`;

  useEffect(() => {
    if (!viewer || !enabled) return;
    const controller = new AbortController();
    const publish = (mates: MessageRecipient[] | null) => {
      if (!controller.signal.aborted) setAnswer({ key, mates });
    };
    void (async () => {
      try {
        const response = await authedFetch(
          "/api/summon", { cache: "no-store", signal: controller.signal }, { requiresIdentity: true },
        );
        if (!response.ok) {
          discardBody(response);
          publish(null);
          return;
        }
        const body = await response.json() as { people?: unknown };
        publish(recipientRows(body.people, viewer));
      } catch {
        publish(null);
      }
    })();
    return () => controller.abort();
  }, [enabled, key, viewer]);

  const current = answer?.key === key ? answer : null;
  return {
    mates: current?.mates ?? [],
    status: !current ? "loading" as const : current.mates ? "ready" as const : "failed" as const,
    retry: useCallback(() => setAttempt((count) => count + 1), []),
  };
}

/** Mates the inbox holds no direct chat with, narrowed by what is typed in its search. */
export function useMatesWithoutChat(
  viewer: string,
  { reads, shows, conversations, search }: {
    reads: boolean; shows: boolean; conversations: readonly ConversationDTO[]; search: string;
  },
): MessageRecipient[] {
  // Recheck who can be messaged when a conversation loses a member.
  const membership = conversations.flatMap(row => row.memberHandles ?? [row.otherHandle]).sort().join(",");
  const { mates } = useMessageMates(viewer, reads, membership);
  if (!reads || !shows) return [];
  const chatting = new Set(conversations.filter((row) => row.kind !== "group").map((row) => row.otherHandle));
  const text = search.trim().toLowerCase();
  const handle = normalizeHandle(search);
  return mates.filter((person) => !chatting.has(person.handle) && (!text ||
    (handle && person.handle.includes(handle)) || person.displayName?.toLowerCase().includes(text)));
}
