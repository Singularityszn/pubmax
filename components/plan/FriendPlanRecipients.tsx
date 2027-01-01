"use client";

import { useAuth } from "@/components/auth/authContext";
import { stillFree } from "@/lib/friendAvailability";
import { friendInviteList } from "@/lib/friendPlanHandoff";
import { mateNames } from "@/lib/inviteMates";
import { invitationsFor, useFriendAvailability } from "@/components/profile/useFriendAvailability";

export function useFriendPlanRecipients(destination: { draftKey: string } | { planId: string }, day: string) {
  const { user, handle, identityResolved } = useAuth();
  const list = identityResolved && user ? friendInviteList(destination, user.id, handle) : null;
  const sameDay = list?.day === day;
  const { board, checked, retry } = useFriendAvailability(sameDay ? handle : null, list?.friends[0]?.source.kind);
  const live = board && sameDay ? invitationsFor(board, day) : [];
  const eligible = list?.friends.filter(person => stillFree(person, live)) ?? [];
  const proposed = list?.friends.map(person => person.handle) ?? [];
  const changed = (checked || !sameDay) && eligible.length !== proposed.length;
  return { proposed, eligible, changed, retry };
}

export function FriendPlanRecipients({ draftKey, startTime }: { draftKey: string; startTime: string }) {
  const { proposed, eligible, changed } = useFriendPlanRecipients({ draftKey }, startTime.slice(0, 10));
  if (!proposed.length) return null;
  return (
    <p className="nightNote" role="status">
      {changed ? "Availability changed. Check your friends before inviting."
        : eligible.length ? `With ${mateNames(proposed)}. No invites sent.` : "Checking who’s free…"}
    </p>
  );
}
