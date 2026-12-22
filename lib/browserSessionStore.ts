// Which session does this browser hold?
//
// supabase-js keeps the session in localStorage and reads it from there on
// every call, so that one key is the same answer for every tab. A sign-out
// takes the session out of it at once, before any request leaves. The page that
// signs out keeps a copy in memory, because its clean-up requests still need
// the bearer. A tab that closes in the middle leaves no session behind.

import { messageNotificationSessionFromToken } from "@/lib/messageNotificationSession";

type SessionStorageSlot = { storage: Storage; key: string };

let slot: SessionStorageSlot | null = null;
let aside: string | null = null;

/** The browser client tells where it keeps the session. Null: storage is blocked. */
export function setSessionStorageSlot(next: SessionStorageSlot | null): void {
  slot = next;
  aside = null;
}

export function isSessionStorageKey(key: string | null): boolean {
  return slot !== null && key === slot.key;
}

function read(): string | null | undefined {
  try {
    return slot ? slot.storage.getItem(slot.key) : undefined;
  } catch {
    return undefined;
  }
}

/** Is somebody signed in on this browser? Undefined when the page cannot know. */
export function browserHoldsSession(): boolean | undefined {
  const raw = read();
  return raw === undefined ? undefined : raw !== null;
}

function sameSession(raw: string, accessToken: string): boolean | undefined {
  try {
    const held = JSON.parse(raw) as { access_token: string; user: { id: string } };
    const id = messageNotificationSessionFromToken(held.access_token, held.user.id);
    return id === null ? undefined : messageNotificationSessionFromToken(accessToken, held.user.id) === id;
  } catch {
    return undefined;
  }
}

/**
 * Does the browser still hold the sign-in that this token belongs to? A refresh
 * keeps the sign-in. A new sign-in is another one, also by the same person.
 * Undefined when the page cannot know.
 */
export function browserHoldsSignIn(accessToken: string): boolean | undefined {
  const raw = read();
  return raw ? sameSession(raw, accessToken) : raw === null ? false : undefined;
}

/** A sign-out starts. Returns the way back, for a sign-out that is refused. */
export function setSessionAside(): () => void {
  const raw = read();
  if (!slot || !raw) return () => {};
  const { storage, key } = slot;
  aside = raw;
  storage.removeItem(key);
  return () => {
    if (aside !== null && storage.getItem(key) === null) storage.setItem(key, aside);
    aside = null;
  };
}

export function dropSessionAside(): void {
  aside = null;
}

/** The storage that the browser client uses while this page signs out. */
export function withSessionAside(storage: Pick<Storage, "getItem" | "setItem" | "removeItem">): typeof storage {
  const applies = (key: string) => aside !== null && isSessionStorageKey(key);
  return {
    getItem: (key) => applies(key) ? aside : storage.getItem(key),
    setItem: (key, value) => {
      if (applies(key) && sameSession(aside!, (JSON.parse(value) as { access_token: string }).access_token)) aside = value;
      else storage.setItem(key, value);
    },
    removeItem: (key) => {
      if (applies(key)) aside = null;
      else storage.removeItem(key);
    },
  };
}
