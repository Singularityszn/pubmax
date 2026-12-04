export type SocialAccessState =
  | "preview"
  | "sign_in_required"
  | "onboarding_required"
  | "verified"
  | "suspended";

export type SocialProductAccount = {
  id: string;
  ownershipState: "active" | "suspended";
};

export type FriendsLaunchSocialAccessInput = {
  friendsLaunchEnabled: boolean;
  supabaseUserId: string | null;
  claimedHandle: string | null;
  ownershipState: "active" | "suspended" | null;
};

export function decideFriendsLaunchSocialAccess(
  input: FriendsLaunchSocialAccessInput,
): SocialAccessState {
  if (!input.friendsLaunchEnabled) return "preview";
  if (!input.supabaseUserId) return "sign_in_required";
  if (input.ownershipState === "suspended") return "suspended";
  const handle = input.claimedHandle?.trim() ?? "";
  if (!handle) return "onboarding_required";
  return "verified";
}
