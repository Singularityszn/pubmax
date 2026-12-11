type FriendHubInviteAction = "create_invite" | "revoke_invite" | "revoke_all_invites";
export type FriendHubInviteState =
  | { phase: "ready"; accountRevision: number; token: string | null; notice: string }
  | { phase: "working"; accountRevision: number; token: string | null; requestId: string; action: FriendHubInviteAction };
export type FriendHubInviteEvent =
  | { type: "account_changed"; accountRevision: number }
  | { type: "start"; accountRevision: number; requestId: string; action: FriendHubInviteAction }
  | { type: "succeeded"; accountRevision: number; requestId: string; token: string | null }
  | { type: "failed"; accountRevision: number; requestId: string; message: string };

export function initialFriendHubInvite(accountRevision: number): FriendHubInviteState {
  return { phase: "ready", accountRevision, token: null, notice: "" };
}

export function transitionFriendHubInvite(state: FriendHubInviteState, event: FriendHubInviteEvent): FriendHubInviteState {
  switch (event.type) {
    case "account_changed":
      return state.accountRevision === event.accountRevision ? state : initialFriendHubInvite(event.accountRevision);
    case "start":
      if (state.phase === "working" || state.accountRevision !== event.accountRevision) return state;
      if (event.action === "revoke_invite" && !state.token) return state;
      return { phase: "working", accountRevision: state.accountRevision, token: state.token, requestId: event.requestId, action: event.action };
    case "succeeded":
    case "failed":
      if (state.phase !== "working" || state.accountRevision !== event.accountRevision || state.requestId !== event.requestId) return state;
      if (event.type === "failed") return { phase: "ready", accountRevision: state.accountRevision, token: state.token, notice: event.message };
      return {
        phase: "ready", accountRevision: state.accountRevision,
        token: state.action === "create_invite" ? event.token : null,
        notice: state.action === "create_invite" ? "" : state.action === "revoke_all_invites"
          ? "All mutual links revoked. Your ordinary add link still works."
          : "Mutual link revoked. Your ordinary add link still works.",
      };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
