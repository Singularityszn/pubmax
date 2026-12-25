// A price that a signed-out person logged, kept on this device until they sign in.
//
// It is not public and never leaves the device by itself. Only a sign-in made from the
// tab that saved it, from a tab where the person tapped Sign in on its card, or from the
// emailed link that tab asked for, gives it to an account. A tab that only shows it gives
// it to nobody. That account still taps once to post it.
// Rules: docs/rules/lib-identity-accounts-and-sessions.md.

import { isDrinkCategory, type DrinkCategory } from "@/lib/drinks";
import { DRINK_MEASURE_LABEL_MAX, statedDrinkMeasure, type DrinkMeasure } from "@/lib/drinkMeasure";
import type { validateCommunityPrice } from "@/lib/communityPrice";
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
  /** Pounds and pence, like "5.20". */
  priceGbp: string;
  typedAt: number;
  /** Null until an account proves that it is the person who typed it. */
  owner: string | null;
  serving?: HeldPriceServing;
  /** The person said "Not now" to the sign-in offer. */
  declined?: boolean;
  /** When the last post started. */
  triedAt?: number;
  sending?: boolean;
  /** A post went out and no answer came back, so the price may already be up. */
  unsure?: boolean;
};

const HELD_PRICE_KEY = "pubmax:held-price:v1";
export const HELD_PRICE_TAB_KEY = "pubmax:held-price-tab:v1";
const HELD_PRICE_EVENT = "pubmax:held-price-change";
const HELD_PRICE_TTL_MS = 24 * 60 * 60_000;
const HELD_PRICE_CAP = 20;
const MAX_DRINK = 500;
/** A send from a closed page never answers, so its claim ends by itself. */
const SENDING_MS = 30_000;

export const HELD_PRICE_INVITE_LINE = "Log it now and it’s saved on this device. A free account puts it on this pub’s page.";
export const HELD_PRICE_BLOCKED_LINE = "This browser won’t let us save your price. Sign in to post it now.";
export const HELD_POST_NO_ANSWER = "No answer came back, so we can’t tell if this price went up.";
export const HELD_POST_REFUSED = {
  busy: "This price is already going up. Give it a moment.",
  gone: "This price has already gone up, or it was removed. Type it again if you paid again.",
  old: "You typed this price on another day, so it can’t go up as today’s.",
} as const;

type ValidPrice = Extract<ReturnType<typeof validateCommunityPrice>, { ok: true }>["value"];
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const flag = (value: unknown): value is boolean | undefined => value === undefined || typeof value === "boolean";

function readServing(value: unknown): HeldPriceServing | null {
  const { drink, measure: stated, measureLabel } = (value ?? {}) as Record<string, unknown>;
  const measure = statedDrinkMeasure(stated);
  return measure && typeof drink === "string" && drink.length <= MAX_DRINK &&
    typeof measureLabel === "string" && measureLabel.length <= DRINK_MEASURE_LABEL_MAX ? { drink, measure, measureLabel } : null;
}

/** Only the fields named here leave storage. A row with a wrong one goes whole, so a half never comes back as a pint. */
function readHeldPrice(value: unknown, now: number): HeldPrice[] {
  const { id, venueId, category, priceGbp, typedAt, owner, serving: stored, declined, triedAt, sending, unsure } = (value ?? {}) as Record<string, unknown>;
  const serving = stored === undefined ? undefined : readServing(stored);
  if (typeof id !== "string" || typeof venueId !== "string" || !isDrinkCategory(category) || serving === null) return [];
  if (typeof priceGbp !== "string" || !/^\d{1,3}\.\d{2}$/.test(priceGbp) || (owner !== null && typeof owner !== "string")) return [];
  if (typeof typedAt !== "number" || !(typedAt <= now && now - typedAt < HELD_PRICE_TTL_MS)) return [];
  if (!flag(declined) || !flag(sending) || !flag(unsure) || (triedAt !== undefined && typeof triedAt !== "number")) return [];
  return [{ id, venueId, category, priceGbp, typedAt, owner, serving, declined, triedAt, sending, unsure }];
}

function read(local: Pick<Storage, "getItem"> | null = safeLocalStorage(), now = Date.now()): HeldPrice[] {
  try {
    const rows: unknown = JSON.parse(safeStorageGet(local, HELD_PRICE_KEY) ?? "[]");
    return Array.isArray(rows) ? rows.flatMap((row) => readHeldPrice(row, now)) : [];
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

/**
 * Saves a price in place of this person's last one for the drink here. Null when the browser refuses to keep it.
 * `price` is the validator's own answer, so "5." and "£5.20" are kept as the amount that they mean.
 */
export function holdPrice(price: ValidPrice, { owner, serving }: Pick<HeldPrice, "owner" | "serving">): HeldPrice | null {
  const { venueId, drinkCategory: category } = price;
  const held: HeldPrice = { id: crypto.randomUUID(), venueId, category, priceGbp: price.priceGbp.toFixed(2), typedAt: Date.now(), owner, serving };
  const others = read().filter((row) => row.owner !== owner || row.venueId !== venueId || row.category !== category);
  if (owner === null) markHeldPriceInTab(held.id, "saved");
  return write([...others, held]) ? held : null;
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

/** `saved`: typed here. `asked`: the person tapped Sign in on its card here. `restored`: the form here took it once. */
type TabMark = "saved" | "asked" | "restored";

function tabMarks(): [id: string, mark: TabMark][] {
  try {
    const marks: unknown = JSON.parse(readTabNote(safeSessionStorage(), HELD_PRICE_TAB_KEY) ?? "[]");
    return Array.isArray(marks) ? marks.filter((mark) => Array.isArray(mark) && typeof mark[0] === "string") : [];
  } catch {
    return [];
  }
}

export const heldPriceHasMark = (id: string, mark: TabMark): boolean => tabMarks().some(([held, has]) => held === id && has === mark);

export function markHeldPriceInTab(id: string, mark: TabMark): void {
  if (heldPriceHasMark(id, mark)) return;
  writeTabNote(safeSessionStorage(), HELD_PRICE_TAB_KEY, JSON.stringify([...tabMarks(), [id, mark]].slice(-3 * HELD_PRICE_CAP)));
}

/** What a sign-in started in this tab carries: the ids of the prices this guest saved or asked for, never an amount. */
export function heldPriceTicket(): string | undefined {
  const ids = isGuestTab(safeSessionStorage()) ? tabMarks().flatMap(([id, mark]) => mark === "restored" ? [] : [id]) : [];
  return ids.length ? JSON.stringify([...new Set(ids)]) : undefined;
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

/** The post did not go through, so the price stays for another try. `unsure` when no answer said so. */
export const endHeldPost = (id: string, unsure: boolean): void => change(id, { sending: false, ...(unsure ? { unsure } : {}) });

/** An arriving account never keeps what another account left. A guest's price stays hidden from it and expires. */
export function dropHeldPricesOfOthers(userId: string, local: Store | null): void {
  const rows = read(local);
  const kept = rows.filter((row) => row.owner === null || row.owner === userId);
  if (kept.length < rows.length) write(kept, local);
}

export function forgetHeldPrices(local: Store | null): void {
  if (safeStorageGet(local, HELD_PRICE_KEY) !== null) write([], local);
}
