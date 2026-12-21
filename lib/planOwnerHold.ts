import {
  PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, PLAN_INTAKE_STORAGE_KEY, PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY,
} from "@/lib/planDraftStorage";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";

// While a device's owner is signed out, their saved Plan waits here and the
// ordinary Plan keys belong to whoever is using the device. A visitor's Plan
// can then neither show the owner's records nor replace them.

export const PLAN_OWNER_HOLD_KEY = "pubmax:plan-owner-hold:v1";
const LOCAL_KEYS = [PLAN_INTAKE_STORAGE_KEY, PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY];
const SESSION_KEYS = [PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, PLANNING_INTENT_STORAGE_KEY];

type HoldStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Records = Record<string, string>;
type Hold = {
  owner: string;
  /** The owner's Plans, newest first. */
  plans: Records[];
  /** Whether this tab's owner has a Plan waiting, on the device or in this tab. */
  waiting: boolean;
  /** The owner is here again, and the rest waits until the Plan in front of them is done. */
  back: boolean;
};
type HoldState = Readonly<{ revision: number; backTo: string | null }>;

const INITIAL: HoldState = { revision: 0, backTo: null };
let state = INITIAL;
const listeners = new Set<() => void>();

function publish(backTo: string | null): void {
  state = { revision: state.revision + 1, backTo };
  for (const listener of [...listeners]) listener();
}

export const readPlanOwnerHold = (): HoldState => state;
export const readServerPlanOwnerHold = (): HoldState => INITIAL;
export function subscribePlanOwnerHold(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function read(storage: HoldStorage | null, owner: string): Hold | null {
  try {
    const hold = JSON.parse(storage?.getItem(PLAN_OWNER_HOLD_KEY) ?? "null") as Hold | null;
    return hold?.owner === owner && Array.isArray(hold.plans) ? hold : null;
  } catch { return null; }
}

function write(storage: HoldStorage, hold: Hold): void {
  storage.setItem(PLAN_OWNER_HOLD_KEY, JSON.stringify(hold));
}

function take(storage: HoldStorage, keys: string[]): Records {
  const records: Records = {};
  for (const key of keys) {
    const value = storage.getItem(key);
    if (value !== null) records[key] = value;
    storage.removeItem(key);
  }
  return records;
}

function put(storage: HoldStorage, records: Records = {}): void {
  for (const [key, value] of Object.entries(records)) storage.setItem(key, value);
}

function setAside(storage: HoldStorage | null, keys: string[], owner: string, deviceWaits: boolean): Hold | null {
  const hold = read(storage, owner);
  // The owner's records already wait, so what is stored now is a visitor's.
  if (!storage || (hold && !hold.back)) return hold;
  const records = take(storage, keys);
  const plans = [...(Object.keys(records).length > 0 ? [records] : []), ...(hold?.plans ?? [])];
  const next = { owner, plans, waiting: deviceWaits || plans.length > 0, back: false };
  try {
    write(storage, next);
  } catch (error) {
    put(storage, records);
    throw error;
  }
  if (plans.length > 0) publish(null);
  return next;
}

/** The owner is not here: set their Plan aside, once for each departure. */
export function setAsideOwnerPlan(
  local: HoldStorage | null, session: HoldStorage | null, owner: string | null, ownsTab: boolean,
): void {
  if (!owner) return;
  try {
    const device = setAside(local, LOCAL_KEYS, owner, false);
    // A tab the owner never used holds only a visitor's work.
    setAside(session, ownsTab ? SESSION_KEYS : [], owner, device?.waiting ?? false);
  } catch { /* Blocked storage holds no Plan to set aside. */ }
}

/**
 * The owner is signed in again. Their Plan replaces a visitor's draft, unless
 * they signed in to keep the Plan in front of them. Then it waits until that
 * Plan is saved or cleared.
 */
export function giveBackOwnerPlan(
  local: HoldStorage | null, session: HoldStorage | null, owner: string, keepCurrent: boolean,
): void {
  try {
    const device = read(local, owner);
    const tab = read(session, owner);
    if (!device && !tab) return;
    const scopes = [[local, LOCAL_KEYS, device], [session, SESSION_KEYS, tab]] as const;
    const working = scopes.some(([storage, keys]) => keys.some((key) => storage?.getItem(key) != null));
    const waiting = Boolean((tab && !tab.back ? tab : device)?.waiting);
    const returns = waiting && (!working || (!keepCurrent && !device?.back && !tab?.back));
    for (const [storage, keys, hold] of scopes) {
      if (!storage) continue;
      // Another tab may have returned the device's half already.
      if (returns && (hold || storage === session)) {
        take(storage, keys);
        put(storage, hold?.plans.shift());
      }
      if (hold?.plans.length) write(storage, { ...hold, back: true });
      else storage.removeItem(PLAN_OWNER_HOLD_KEY);
    }
    if (returns) publish(owner);
  } catch { /* A failed return must never interrupt sign-in. */ }
}
