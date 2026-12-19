import type { Route } from "next";
import { parseCityId } from "@/lib/cities";
import { isMapLensDrinkCategory } from "@/lib/drinks";
import { safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";
import { cleanText } from "@/lib/textClean";

export const PUB_SAVE_KEY = "pubmax:pending-pub-save:v1";
export const PUB_SAVE_PARAM = "savePub";
const MAX_AGE = 30 * 60_000;
const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const VENUE = /^[\w:-]{1,64}$/;
type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type PubSave = {
  venueId: string;
  venueName: string;
  /** Only a private Save for a night has no public list name. */
  listType: string | null;
  token: string;
  at: number;
  owner: string | null;
};

/** A return link identifies a tap. It never supplies a list name or authorises a write. */
export function safePubSaveReturnTo(raw: string | null | undefined): Route | null {
  const path = /^(\/map(?:\/([a-z]+))?|\/pubs\/([\w:-]{1,64}))\?([^#\\]+)$/.exec(raw ?? "");
  if (!path || (path[2] && !parseCityId(path[2]))) return null;
  const params = new URLSearchParams(path[4]);
  const keys = [...params.keys()];
  const allowed = path[3] ? [PUB_SAVE_PARAM] : ["sel", "drink", PUB_SAVE_PARAM];
  if (keys.length !== new Set(keys).size || keys.some(key => !allowed.includes(key))) return null;
  if (!TOKEN.test(params.get(PUB_SAVE_PARAM) ?? "") || !VENUE.test(path[3] ?? params.get("sel") ?? "")) return null;
  if (params.has("drink") && !isMapLensDrinkCategory(params.get("drink"))) return null;
  return (path[1] + "?" + params.toString()) as Route;
}

export function preparePubSave(
  storage: StoragePort | null,
  current: Pick<Location, "pathname" | "search">,
  choice: Omit<PubSave, "token" | "at">,
): string | null {
  const { venueId, listType } = choice;
  if (!storage || !VENUE.test(venueId) || (listType === null ? !choice.venueName : !listType)) return null;
  try {
    const token = crypto.randomUUID();
    const direct = current.pathname === "/pubs/" + venueId;
    const path = direct || /^\/map(?:\/[a-z]+)?$/.test(current.pathname) ? current.pathname : "/map";
    const params = new URLSearchParams();
    if (!direct) {
      params.set("sel", venueId);
      const drink = new URLSearchParams(current.search).get("drink");
      if (isMapLensDrinkCategory(drink)) params.set("drink", drink);
    }
    params.set(PUB_SAVE_PARAM, token);
    const from = safePubSaveReturnTo(path + "?" + params);
    if (!from) return null;
    const pending: PubSave = { ...choice, token, at: Date.now() };
    storage.setItem(PUB_SAVE_KEY, JSON.stringify(pending));
    return from;
  } catch { return null; }
}

export function readPubSave(storage: StoragePort | null): PubSave | null {
  const raw = safeStorageGet(storage, PUB_SAVE_KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    const age = Date.now() - value.at;
    if (typeof value.at === "number" && age >= 0 && age <= MAX_AGE &&
        typeof value.token === "string" && TOKEN.test(value.token) &&
        typeof value.venueId === "string" && VENUE.test(value.venueId) &&
        typeof value.venueName === "string" &&
        (value.listType === null ? value.venueName : value.listType && cleanText(value.listType, 60) === value.listType) &&
        (value.owner === null || typeof value.owner === "string")) {
      return value;
    }
  } catch { /* An unreadable choice must not be replayed. */ }
  return null;
}

export function clearPubSave(storage: StoragePort | null, token: string): void {
  if (readPubSave(storage)?.token === token) safeStorageRemove(storage, PUB_SAVE_KEY);
}

type SaveReturn =
  | { phase: "idle" }
  | { phase: "missing"; choice: Pick<PubSave, "owner" | "venueId"> }
  | { phase: "saving" | "failed"; choice: PubSave }
  | { phase: "saved"; choice: PubSave; lists: string[] | null };
type SaveEvent = { start: PubSave } | { missing: Pick<PubSave, "owner" | "venueId"> }
  | { result: string[] | "private" | null; token: string } | "dismiss";

export function saveTransition(state: SaveReturn, event: SaveEvent): SaveReturn {
  if (event === "dismiss") return { phase: "idle" };
  if ("missing" in event) return { phase: "missing", choice: event.missing };
  if ("start" in event) return { phase: "saving", choice: event.start };
  if (state.phase !== "saving" || event.token !== state.choice.token) return state;
  return event.result
    ? { phase: "saved", choice: state.choice, lists: event.result === "private" ? null : event.result }
    : { phase: "failed", choice: state.choice };
}
