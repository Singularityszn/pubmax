import "server-only";

import { randomUUID } from "node:crypto";

import { withdrawnHandles } from "@/lib/accountPublicAccess.server";
import type { FollowListEntry } from "@/lib/followList";
import { log } from "@/lib/log";
import { HANDLE_MAX, normalizeHandle } from "@/lib/profiles";
import { profileStore, type ProfilePublicCard } from "@/lib/profileStore";

/**
 * The handle to read for this viewer. To everyone but its owner, a withdrawn
 * handle becomes one that nobody has. The reads after this are then the reads of
 * an unknown handle, so the answer, a failure and the time it takes are too.
 */
export async function handleToReadFor(viewer: { handle: string }, handle: string): Promise<string> {
  if (normalizeHandle(viewer.handle) === handle) return handle;
  if (!(await withdrawnHandles([handle])).has(handle)) return handle;
  return randomUUID().replaceAll("-", "").slice(0, HANDLE_MAX);
}

/**
 * Public projection for the handles in a followers/following list.
 *
 * TWO rules, both learned the hard way on a route that is public, unpaginated
 * and unauthenticated:
 *
 * 1. ONE round trip. A point read per handle fanned out one PostgREST call per
 *    follower, all concurrent, on a profile anybody can ask about.
 * 2. Enrichment is DECORATION, so a read that could not answer costs the caller
 *    a name and a face, never the list. A projection failure that emptied the
 *    list would reach the feed's Friends lane and the followers page as "you
 *    follow nobody", which is the tri-state confusion this repo forbids. It is
 *    invisible to the reader by design, so it names itself once in the log
 *    rather than degrading in silence.
 */
export async function followListEntries(handles: string[]): Promise<FollowListEntry[]> {
  const rows: FollowListEntry[] = [];
  for (const raw of handles) {
    const handle = normalizeHandle(raw);
    if (handle) rows.push({ handle });
  }
  if (rows.length === 0) return rows;

  const withdrawn = await withdrawnHandles(rows.map((row) => row.handle));
  const visible = rows.filter((row) => !withdrawn.has(row.handle));
  if (visible.length === 0) return visible;

  let cards: ReadonlyMap<string, ProfilePublicCard>;
  try {
    cards = await profileStore().getPublicCardsByHandles(visible.map((row) => row.handle));
  } catch (error) {
    log("warn", "follow_list.enrichment_failed", {
      handles: visible.length,
      detail: error instanceof Error ? error.message : String(error),
    });
    return visible;
  }

  return visible.map((row) => {
    const card = cards.get(row.handle);
    return card ? { ...row, ...card } : row;
  });
}
