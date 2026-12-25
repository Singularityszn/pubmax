// A price that a signed-out person logged, kept on this phone until they sign in.
//
// It is not public and nobody else can read it. Only a sign-in made from a tab that
// saved or showed the price, or the emailed link that tab asked for, gives it to an
// account. That account still taps once to post it.
// Rules: docs/rules/lib-identity-accounts-and-sessions.md.

import type { DrinkCategory } from "@/lib/drinks";
import type { DrinkMeasure } from "@/lib/drinkMeasure";
import { isGuestTab } from "@/lib/guestPlanProof";
import { londonDayKey } from "@/lib/londonHour";
import { safeLocalStorage, safeSessionStorage, safeStorageGet } from "@/lib/safeStorage";
import { readTabNote, writeTabNote } from "@/lib/tabNotes";

type HeldPriceServing = { drink: string; measure: DrinkMeasure; measureLabel: string };

export type HeldPrice = {
  /** Also the idempotency key of the post, so one saved price makes one Pint Drop. */
  id: string;
  venueId: string;
  category: DrinkCategory;
  priceGbp: string;
  typedAt: number;
  /** Null until an account proves that it is the person who typed it. */
  owner: string | null;
  serving?: HeldPriceServing;
  /** The person said "Not now" to the sign-in offer. */
  declined?: boolean;
  /** When the last post started. It stays after a post whose answer never came. */
  triedAt?: number;
  sending?: boolean;
};

const HELD_PRICE_KEY = "pubmax:held-price:v1";
export const HELD_PRICE_SEEN_KEY = "pubmax:held-price-seen:v1";
const HELD_PRICE_EVENT = "pubmax:held-price-change";
const HELD_PRICE_TTL_MS = 24 * 60 * 60_000;
const HELD_PRICE_CAP = 20;
/** A send from a closed page never answers, so its claim ends by itself. */
const SENDING_MS = 30_000;

export const HELD_PRICE_INVITE_LINE = "Log it now and it’s saved on this phone. A free account puts it on this pub’s page.";
export const HELD_PRICE_BLOCKED_LINE = "This browser won’t let us save your price. Sign in to post it now.";
export const HELD_POST_REFUSED = {
  busy: "This price is already going up. Give it a moment.",
  gone: "This price has already gone up, or it was removed. Type it again if you paid again.",
  old: "You typed this price on another day, so it can’t go up as today’s.",
} as const;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function isHeldPrice(value: unknown, now: number): value is HeldPrice {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<HeldPrice>;
  return typeof row.id === "string" && typeof row.venueId === "string" && typeof row.category === "string" &&
    typeof row.priceGbp === "string" && /^\d{1,3}([.,]\d{1,2})?$/.test(row.priceGbp) &&
    (row.owner === null || typeof row.owner === "string") &&
    typeof row.typedAt === "number" && row.typedAt <= now && now - row.typedAt < HELD_PRICE_TTL_MS;
}

function read(local: Pick<Storage, "getItem"> | null = safeLocalStorage(), now = Date.now()): HeldPrice[] {
  try {
    const rows: unknown = JSON.parse(safeStorageGet(local, HELD_PRICE_KEY) ?? "[]");
    return Array.isArray(rows) ? rows.filter((row) => isHeldPrice(row, now)) : [];
  } catch {
    return [];
  }
}

function write(rows: HeldPrice[], local: Store | null = safeLocalStorage()): boolean {
  if (!local) return false;
  try {
    if (rows.length) local.setItem(HELD_PRICE_KEY, JSON.stringify(rows.slice(-HELD_PRICE_CAP)));
    else local.removeItem(HELD_PRICE_KEY);
  } catch {
    return false;
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(HELD_PRICE_EVENT));
  return true;
}

function change(id: string, part: Partial<HeldPrice>): void {
  const rows = read();
  if (rows.some((row) => row.id === id)) write(rows.map((row) => row.id === id ? { ...row, ...part } : row));
}

export function subscribeHeldPrices(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === HELD_PRICE_KEY || event.key === null) listener();
  };
  window.addEventListener(HELD_PRICE_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(HELD_PRICE_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Saves a price in place of this person's last one for the drink here. Null when the browser refuses to keep it. */
export function holdPrice(price: Pick<HeldPrice, "venueId" | "category" | "priceGbp" | "serving" | "owner">): HeldPrice | null {
  const held: HeldPrice = { ...price, id: crypto.randomUUID(), typedAt: Date.now() };
  const others = read().filter((row) => row.owner !== price.owner || row.venueId !== price.venueId || row.category !== price.category);
  if (!write([...others, held])) return null;
  if (held.owner === null) noteHeldPriceSeen(held.id);
  return held;
}

/** The newest saved price that this person may see. `owner` is null for a guest. */
export function heldPriceFor(venueId: string, category: DrinkCategory, owner: string | null): HeldPrice | null {
  return read().filter((row) => row.venueId === venueId && row.category === category && row.owner === owner).pop() ?? null;
}

/** The server dates a post by the moment it arrives, so only a price typed today can still go up. */
export function heldPriceIsFromToday(held: Pick<HeldPrice, "typedAt">, now = Date.now()): boolean {
  return londonDayKey(held.typedAt) === londonDayKey(now);
}

export const declineHeldPrice = (id: string): void => change(id, { declined: true });

/** True when the price was still here. */
export function removeHeldPrice(id: string): boolean {
  const rows = read();
  const kept = rows.filter((row) => row.id !== id);
  return kept.length < rows.length && write(kept);
}

const seenIds = (): string[] => {
  try {
    const ids: unknown = JSON.parse(readTabNote(safeSessionStorage(), HELD_PRICE_SEEN_KEY) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
};

/** This tab saved or showed the price to a guest, so a sign-in made here may take it. */
export function noteHeldPriceSeen(id: string): void {
  const ids = seenIds();
  if (!ids.includes(id)) writeTabNote(safeSessionStorage(), HELD_PRICE_SEEN_KEY, JSON.stringify([...ids, id].slice(-HELD_PRICE_CAP)));
}

/** What a sign-in started in this tab carries: the ids of the prices this guest saw, never an amount. */
export function heldPriceTicket(): string | undefined {
  const ids = isGuestTab(safeSessionStorage()) ? seenIds() : [];
  return ids.length ? JSON.stringify(ids) : undefined;
}

/** Gives the prices on the ticket to the account that completed that sign-in. A removed price does not come back. */
export function claimHeldPrices(ticket: string | undefined, userId: string | null): void {
  if (!ticket || !userId) return;
  try {
    const ids: unknown = JSON.parse(ticket);
    const rows = read();
    const mine = (row: HeldPrice) => row.owner === null && Array.isArray(ids) && ids.includes(row.id);
    if (rows.some(mine)) write(rows.map((row) => mine(row) ? { ...row, owner: userId } : row));
  } catch {
    // A malformed ticket must never interrupt a sign-in.
  }
}

export function heldPostRefusal(id: string, owner: string | null, now = Date.now()): keyof typeof HELD_POST_REFUSED | null {
  const held = read().find((row) => row.id === id && row.owner === owner);
  if (!held) return "gone";
  if (!heldPriceIsFromToday(held, now)) return "old";
  return held.sending && now - (held.triedAt ?? 0) < SENDING_MS ? "busy" : null;
}

/** Takes the one send. Another tab, a second tap or a reload finds it taken, or finds the price gone. */
export function startHeldPost(id: string, owner: string | null, now = Date.now()): keyof typeof HELD_POST_REFUSED | null {
  const refusal = heldPostRefusal(id, owner, now);
  if (!refusal) change(id, { sending: true, triedAt: now });
  return refusal;
}

/** The post did not go through, so the price stays for another try. */
export const endHeldPost = (id: string): void => change(id, { sending: false });

/** An arriving account never keeps what another account left. A guest's price stays hidden from it and expires. */
export function dropHeldPricesOfOthers(userId: string, local: Store | null): void {
  const rows = read(local);
  const kept = rows.filter((row) => row.owner === null || row.owner === userId);
  if (kept.length < rows.length) write(kept, local);
}

export function forgetHeldPrices(local: Store | null): void {
  if (safeStorageGet(local, HELD_PRICE_KEY) !== null) write([], local);
}
