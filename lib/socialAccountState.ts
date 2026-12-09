export type SocialAccountState = "ready" | "signed_out" | "needs_handle" | "suspended" | "unavailable";

export function sendsSocialPage(state: SocialAccountState): state is "ready" {
  return state === "ready";
}
