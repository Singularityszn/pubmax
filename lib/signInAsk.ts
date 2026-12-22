/** Why a sign-in ask opened. Closed, so the analytics event can carry it and nothing about the person or the pub. */
const SIGN_IN_ASKS = [
  "visit", "save", "rank", "menu", "price", "plan", "vote", "shortlist", "crawl", "pal", "mates", "general",
] as const;

export type SignInAsk = (typeof SIGN_IN_ASKS)[number];

export function isSignInAsk(value: unknown): value is SignInAsk {
  return (SIGN_IN_ASKS as readonly unknown[]).includes(value);
}
