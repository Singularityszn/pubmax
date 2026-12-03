/**
 * The server's answer for an account-only page. `unverified`: the browser holds
 * a durable session but no read credential the server can check, so the page
 * is sent and the browser has the final word.
 */
export type SocialAccountState = "ready" | "signed_out" | "needs_handle" | "unavailable" | "unverified";

/** Only a claimed account, or a session only the browser can check, receives the page. */
export function sendsSocialPage(state: SocialAccountState): state is "ready" | "unverified" {
  return state === "ready" || state === "unverified";
}
