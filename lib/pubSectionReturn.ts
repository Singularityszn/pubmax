import type { Route } from "next";

export type PubSection = "rank" | "board" | "invite";

const RETURN = /^\/pubs\/[\w-]{1,80}#(rank|board|invite)$/;

/** The part of a pub page that a sign-in link names, or null for any other address. */
export function pubSectionReturn(raw: string | null | undefined): PubSection | null {
  return (RETURN.exec(raw ?? "")?.[1] as PubSection | undefined) ?? null;
}

/** "Sign in to rank it", the menu scan and the invite return to their own part of one pub page. */
export function safePubSectionReturnTo(raw: string | null | undefined): Route | null {
  return raw && pubSectionReturn(raw) ? raw as Route : null;
}
