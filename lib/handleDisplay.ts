// Single source of truth for rendering a handle in the UI. Some handles arrive
// already carrying a leading "@" (demo seeds in lib/pintDropSeeds, lib/curation
// — e.g. "@wapping_wall_ted", "@London_W4"), so any render site that naively
// prepends its own "@" produces "@@wapping_wall_ted". displayHandle normalizes
// once and prepends exactly one "@", so "@@" is impossible.
//
// Pure + backend-free: reuses normalizeHandle from lib/profiles (lowercase, strip
// any leading @s, keep [a-z0-9_], cap length) so display and identity can't drift.

import type { Route } from "next";

import { DELETED_USER_LABEL, isDeletedUserHandle } from "@/lib/deletedUser";
import { ANON_HANDLE_LABEL } from "@/lib/pintDropShared";
import { normalizeHandle } from "@/lib/profiles";

// A stable placeholder for an empty/unknown handle. Matches the existing "anon"
// UX (see TonightBoard's anonymous row) so nothing renders a bare "@".
const ANON_HANDLE = "anon";

// The bare, normalized handle (no "@") — for URLs and follow-set matching, e.g.
// `/u/${handleOnly(raw)}`. Empty/nullish input → the "anon" fallback so a link
// never points at "/u/".
export function handleOnly(raw: string | null | undefined): string {
  const normalized = normalizeHandle(raw);
  return normalized || ANON_HANDLE;
}

// The display handle with exactly one leading "@". Empty/nullish → "@anon".
// NEVER yields "@@" — normalizeHandle strips every leading @ before we prepend.
export function displayHandle(raw: string | null | undefined): string {
  return `@${handleOnly(raw)}`;
}

// How a Pint Drop's author is shown. A withheld name (an anonymous drop, a
// retired author, or none) reads as ANON_HANDLE_LABEL with no "@": run through
// displayHandle it would become "@apubmaxxer", a handle a real account can own.
export function dropAuthorLabel(raw: string | null | undefined): string {
  if (raw === ANON_HANDLE_LABEL || !normalizeHandle(raw)) return ANON_HANDLE_LABEL;
  return displayHandle(raw);
}

export { DELETED_USER_LABEL, isDeletedUserHandle };

// How a person in a shared row is named: "Deleted user" for a deleted account,
// otherwise their @handle.
export function personLabel(raw: string | null | undefined): string {
  return isDeletedUserHandle(raw) ? DELETED_USER_LABEL : displayHandle(raw);
}

// Where a person's name links. A deleted account and an empty handle link nowhere.
export function profileHref(raw: string | null | undefined): Route | null {
  const handle = normalizeHandle(raw);
  if (!handle || isDeletedUserHandle(handle)) return null;
  return `/u/${encodeURIComponent(handle)}` as Route;
}
