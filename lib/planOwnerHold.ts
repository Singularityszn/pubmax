import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, PLAN_LOCAL_KEYS, PLAN_SESSION_KEYS } from "@/lib/planDraftStorage";

// While a device's owner is signed out, their saved Plan waits here and the
// ordinary Plan keys belong to whoever is using the device. Nothing a visitor
// does can show the owner's records or replace them, and the owner's return
// never discards a Plan: with two of them, the page asks.
//
// Every Plan has an id. The ordinary keys hold the Plan "in front"; every other
// Plan keeps its raw values under its own id. The device's half and a tab's
// half carry the same id, so two waiting Plans can never mix.
//
// Tabs share the device's half without a lock. A tab can still read the old
// bytes for a moment after another tab exchanged the Plans, so:
// - two tabs that act in that moment must reach the same ids and the same writes;
// - a save that a tab made in that moment is moved to its own Plan when the tab
//   hears of the exchange (`settleLateSave`).

export const PLAN_OWNER_HOLD_KEY = "pubmax:plan-owner-hold:v1";
/** Each waiting value sits under this prefix, then its Plan's id and its own key. */
export const PLAN_OWNER_HOLD_PREFIX = `${PLAN_OWNER_HOLD_KEY}:`;
/** Written last, with the id of the Plan that is now in front. A tab that hears of it reads the whole exchange. */
export const PLAN_OWNER_HOLD_TURNED_KEY = `${PLAN_OWNER_HOLD_PREFIX}turned`;

type HoldStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Write = readonly [storage: HoldStorage, key: string, value: string | null];
type Named = { owner: string; /** The Plan the ordinary keys hold. */ front: string };
/**
 * `aside` is 1 when this tab set the owner's half aside, and 0 once they are back. It is written with the move itself,
 * so a browser with no room for it did not move that half either, and the ordinary keys still hold what the owner left.
 * Both values have one length, so a full browser can still take the note back. A record without it is from an older build.
 */
type Tab = Named & { aside?: 0 | 1 };
type Device = Named & {
  /** The Plan the owner left behind when they were last signed out. */
  left: string;
  /** The Plans that wait, newest first. */
  waiting: string[];
  /** The owner is here again. */
  back: boolean;
  /** Their session had really ended, so the Plan in front can be a visitor's. After a check that only failed, it can be theirs. */
  ended?: boolean;
  /** The owner answered for the Plan in front, so the rest wait until it is done. Only an answer sets this. */
  settled: boolean;
  /** How many times the owner left. Two tabs that see the same departure give the visitor's Plan the same id. */
  departures?: number;
};
type Values = Record<string, string | null>;
type Half = readonly [storage: HoldStorage, keys: readonly string[], front: string];
type HoldState = Readonly<{
  /** Changes when the Plan in front was exchanged, so an open form must read again. */
  revision: number;
  /** The owner whose Plan came back on this open page. */
  backTo: string | null;
  /** The owner's Plan could not be moved, so the ordinary keys are not the visitor's to read or write. */
  withheld: boolean;
}>;

const INITIAL: HoldState = { revision: 0, backTo: null, withheld: false };
let state = INITIAL;
let openRequests = 0;
const listeners = new Set<() => void>();

function publish(next: Partial<HoldState>): void {
  state = { ...state, ...next };
  for (const listener of [...listeners]) listener();
}

const exchanged = (backTo: string | null, withheld = false) =>
  publish({ revision: state.revision + 1, backTo, withheld });

export const readPlanOwnerHold = (): HoldState => state;
export const readServerPlanOwnerHold = (): HoldState => INITIAL;
export function subscribePlanOwnerHold(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A form opened for a request is work in front, even before it has saved anything. */
export function keepOpenRequestInFront(): () => void {
  openRequests += 1;
  return () => { openRequests -= 1; };
}

const inFront = (key: string) => key;
const under = (id: string) => (key: string) => `${PLAN_OWNER_HOLD_PREFIX}${id}:${key}`;
/**
 * The device's half of the Plan `id`, as the tabs that know it is in front last left it. Other bytes in front are
 * a write of a tab that did not know. Each Plan has its own record, so that tab cannot change this one.
 * Absent when the browser had no room.
 */
const frontRecord = (id: string) => under(id)("front");

/**
 * The Plan that was in front before the first departure. A tab the owner used that has no name for its Plan holds
 * this one, however many departures it missed.
 */
const firstPlan = (device: Device) => device.left.replace(/\d+$/, "0");

function read<T extends Named>(storage: HoldStorage | null, owner?: string): T | null {
  try {
    const value = JSON.parse(storage?.getItem(PLAN_OWNER_HOLD_KEY) ?? "null") as T | null;
    return value && (owner === undefined || value.owner === owner) && typeof value.front === "string" ? value : null;
  } catch { return null; }
}

function put([storage, key, value]: Write): void {
  if (value === null) storage.removeItem(key);
  else storage.setItem(key, value);
}

/** All of the writes or none of them: a full storage keeps every byte where it was. */
function commit(writes: readonly Write[]): void {
  const undo: Write[] = [];
  try {
    for (const write of writes) {
      const [storage, key, value] = write;
      const before = storage.getItem(key);
      // Another tab may have changed this in the same moment, and an unchanged write would hide its move.
      if (before === value) continue;
      undo.unshift([storage, key, before]);
      put(write);
    }
  } catch (error) {
    undo.forEach(put);
    throw error;
  }
}

function rename([storage, keys]: Half, from: (key: string) => string, to: (key: string) => string): Write[] {
  return keys.flatMap((key): Write[] => {
    const value = storage.getItem(from(key));
    // Removed first, so a value never needs room for two copies.
    return value === null ? [] : [[storage, from(key), null], [storage, to(key), value]];
  });
}

function halvesOf(local: HoldStorage, session: HoldStorage | null, device: Device, tabFront: string): Half[] {
  return [[local, PLAN_LOCAL_KEYS, device.front], ...(session ? [[session, PLAN_SESSION_KEYS, tabFront] as const] : [])];
}

/** A form that was opened and left empty saves a draft too, and that is not a Plan. */
export function emptyDraft(key: string, value: string): boolean {
  if (key !== PLAN_DRAFT_KEY && key !== PLAN_DRAFT_V2_KEY) return false;
  try {
    const saved = JSON.parse(value);
    const { title, entryMode, conciergeQuery, stops, requestIntake, explicitNightContext, acceptedAnchor } = saved.draft ?? saved;
    // Only the create sheet starts with no name, so a name there is the person's own.
    return !stops.length && !conciergeQuery.trim() && !(entryMode === "manual" && title.trim())
      && !requestIntake?.settledSteps.length && !explicitNightContext && !acceptedAnchor;
  } catch { return false; }
}

function tabHasWork(session: HoldStorage | null): boolean {
  return PLAN_SESSION_KEYS.some((key) => {
    const value = session?.getItem(key) ?? null;
    return value !== null && !emptyDraft(key, value);
  });
}

function holds(halves: readonly Half[], id: string): boolean {
  return halves.some(([storage, keys, front]) => keys.some((key) => {
    const value = storage.getItem((front === id ? inFront : under(id))(key));
    return value !== null && !emptyDraft(key, value);
  }));
}

/** Puts the Plan `id` in front, in both halves. What was there waits. True when a record moved. */
function turnTo(local: HoldStorage, session: HoldStorage | null, device: Device, tabFront: string, id: string, aside: 0 | 1 = 0): boolean {
  const waiting = device.waiting.filter((item) => item !== id);
  const moves = halvesOf(local, session, device, tabFront).flatMap((half) => {
    const front = half[2];
    if (front === id) return [];
    const leaving = rename(half, inFront, under(front));
    if (leaving.length > 0 && !waiting.includes(front)) waiting.unshift(front);
    return [...leaving, ...rename(half, under(id), inFront)];
  });
  const opened = Object.fromEntries(PLAN_LOCAL_KEYS.map((key) => [key, local.getItem(under(id)(key))]));
  // The device's record goes first: a tab that reads halfway then sees who is in front, and moves nothing twice.
  const write = (note: Values | null) => commit([
    [local, PLAN_OWNER_HOLD_KEY, JSON.stringify({ ...device, front: id, waiting })],
    ...moves,
    ...(device.front === id ? [] : [[local, frontRecord(device.front), null], [local, frontRecord(id), note && JSON.stringify(note)]] as const),
    ...(session ? [[session, PLAN_OWNER_HOLD_KEY, JSON.stringify({ owner: device.owner, front: id, aside } satisfies Tab)] as const] : []),
    ...(device.front === id ? [] : [[local, PLAN_OWNER_HOLD_TURNED_KEY, id] as const]),
  ]);
  try { write(opened); }
  catch { write(null); }
  return moves.length > 0;
}

/** The owner is not here: set their Plan aside, once for each departure. */
export function setAsideOwnerPlan(
  local: HoldStorage | null, session: HoldStorage | null, owner: string | null, ownsTab: boolean,
  /** Changes with each account that comes or goes on this device. */
  lastChange: string | null = null,
  ended = false,
): void {
  if (!owner || !local) return;
  try {
    const held = read<Device>(local, owner);
    const leaves = !held || held.back;
    const departures = (held?.departures ?? 0) + 1;
    const left = held?.front ?? `${lastChange}-0`;
    const device = leaves ? { owner, front: left, left, waiting: held?.waiting ?? [], back: false, settled: held?.settled ?? false, departures, ended } : { ...held, ended: held.ended || ended };
    const id = leaves ? `${lastChange}-${departures}` : held.front;
    // A tab the owner never used holds only a visitor's work.
    const tabFront = read<Tab>(session, owner)?.front ?? (ownsTab ? firstPlan(device) : id);
    if (turnTo(local, session, device, tabFront, id, 1) || state.withheld || state.backTo) exchanged(null);
  } catch {
    if (!state.withheld) exchanged(null, true);
  }
}

/**
 * The owner is signed in again. Their Plan returns when nothing is in front.
 * Otherwise both stay, and the page asks. The one in this tab is in front of
 * the question if they signed in from it, as that tab `shows` it and not as another visitor left the device.
 * After a session that ended, a device's half that no tab proves is a visitor's, and it goes.
 * `onScreen` is the device's half that this page last read, so an open form that never read this Plan reads it now.
 */
export function giveBackOwnerPlan(
  local: HoldStorage | null, session: HoldStorage | null, owner: string, keepCurrent: boolean, ownsTab: boolean,
  shows: Readonly<Record<string, string>> | null = null, onScreen: Readonly<Record<string, string>> = {},
): void {
  try {
    const held = local ? read<Device>(local, owner) : null;
    const tab = read<Tab>(session, owner);
    // A sign-out in another tab can have removed the device's record, and the owner still is back in this tab.
    if (session && tab && tab.aside !== 0) {
      try { session.setItem(PLAN_OWNER_HOLD_KEY, JSON.stringify({ owner, front: tab.front, aside: 0 } satisfies Tab)); }
      catch { /* Only a record of an older build grows here, and it still says what it said. */ }
    }
    // Once the owner is back, the device's half is theirs, and a tab that comes later changes nothing in it.
    const theirs = shows ?? (held?.ended ? {} : null);
    let clearedVisitorRoute = false;
    if (local && held && !held.back && theirs) {
      // The open form can still show a visitor's route even when no older Plan replaces it.
      clearedVisitorRoute = !shows && PLAN_LOCAL_KEYS.some((key) => local.getItem(key) !== null);
      const values: Values = Object.fromEntries(PLAN_LOCAL_KEYS.map((key) => [key, theirs[key] ?? null]));
      commit([
        ...(readFrontRecord(local, held.front) ? [[local, frontRecord(held.front), JSON.stringify(values)]] as const : []),
        ...PLAN_LOCAL_KEYS.map((key) => [local, key, values[key]!] as const),
      ]);
    }
    let moved = false;
    if (local && held) {
      const before = local.getItem(PLAN_OWNER_HOLD_KEY);
      // The owner's tab can miss their departures. Its Plan is then still the first one, also when another tab saw them return first.
      const tabFront = tab?.front ?? (ownsTab ? firstPlan(held) : held.front);
      const halves = halvesOf(local, session, held, tabFront);
      const tabWorks = PLAN_SESSION_KEYS.some((key) => session?.getItem(key) != null);
      // Another tab may have exchanged the device's half already. This tab's half follows it.
      const current = keepCurrent && tabWorks ? tabFront : held.front;
      const older = held.waiting.find((id) => id !== current && holds(halves, id));
      const returns = older !== undefined && openRequests === 0 && !holds(halves, current);
      const settled = held.settled && (returns || (held.back && (tabFront === current || !tabWorks)));
      moved = turnTo(local, session, { ...held, back: true, settled }, tabFront, returns ? older : current) || clearedVisitorRoute;
      if (!moved && openRequests === 0 && !tabHasWork(session)) {
        moved = PLAN_LOCAL_KEYS.some((key) => local.getItem(key) !== null && local.getItem(key) !== onScreen[key]);
      }
      if (!moved && before !== local.getItem(PLAN_OWNER_HOLD_KEY)) publish({});
    }
    if (moved || state.withheld) exchanged(owner);
  } catch { /* A failed return must never interrupt sign-in. */ }
}

/** The session of `owner` ended, and no tab has given them their Plan back yet. */
export function ownerIsAway(local: HoldStorage | null, owner: string): boolean {
  const device = read<Device>(local, owner);
  return device !== null && !device.back && device.ended === true;
}

/** This tab did not set the owner's Plan aside, so its ordinary keys still hold what the owner left there. */
export function tabKeepsOwnerPlan(local: HoldStorage | null, session: HoldStorage | null, owner: string, ownsTab: boolean): boolean {
  const tab = read<Tab>(session, owner);
  if (!tab) return ownsTab;
  if (tab.aside !== undefined) return ownsTab && tab.aside === 0;
  const device = read<Device>(local, owner);
  return device ? tab.front === device.left : ownsTab;
}

function readFrontRecord(local: HoldStorage, id: string): Values | null {
  try { return JSON.parse(local.getItem(frontRecord(id)) ?? "null"); } catch { return null; }
}

/** What each tab last saved in the device's half, and for which Plan. */
const tabSaves = new WeakMap<object, { front: string | null; values: Values }>();

/** Called before the save itself, so the record is never behind what this tab left in front. */
export function noteTabSave(local: HoldStorage | null, session: HoldStorage | null, key: string, value: string | null): void {
  if (!session) return;
  const front = read<Tab>(session)?.front ?? null;
  const device = read<Device>(local);
  const id = front ?? (device && firstPlan(device));
  const known = local && id !== null ? readFrontRecord(local, id) : null;
  if (local && known && id !== null) {
    try { local.setItem(frontRecord(id), JSON.stringify({ ...known, [key]: value })); }
    catch { try { local.removeItem(frontRecord(id)); } catch { /* The save itself then says that there is no room. */ } }
  }
  const last = tabSaves.get(session);
  tabSaves.set(session, { front, values: { ...(last?.front === front ? last.values : null), [key]: value } });
}

const savedAt = (value: string): number => {
  try { return Date.parse(JSON.parse(value).savedAt) || 0; } catch { return 0; }
};

/**
 * Another tab exchanged the Plans. A save that this tab made before it could see that is still its own Plan's:
 * the Plan it covered comes back in front, and the save goes to where its own Plan waits. The proof is that the
 * bytes in front are not what the tabs that knew of the exchange left there. So an older save of this tab, or the
 * empty place of a Plan that was finished since, is no proof, and a finished Plan never comes back.
 */
export function settleLateSave(local: HoldStorage | null, session: HoldStorage | null, ownsTab: boolean): void {
  try {
    const device = read<Device>(local);
    const saved = session && tabSaves.get(session);
    if (!local || !session || !device) return;
    const tab = read<Tab>(session, device.owner);
    const own = tab?.front ?? (ownsTab ? firstPlan(device) : device.front);
    // A tab with no name for its Plan gets one here, so its next save cannot land on another Plan.
    if (!tab && ownsTab) session.setItem(PLAN_OWNER_HOLD_KEY, JSON.stringify({ owner: device.owner, front: own, aside: 0 } satisfies Tab));
    if (!saved || own === device.front || saved.front !== (tab?.front ?? null)) return;
    const waits = under(own);
    const known = readFrontRecord(local, device.front);
    const writes = Object.entries(saved.values).flatMap(([key, value]): Write[] => {
      const front = known?.[key] ?? null;
      const other = local.getItem(waits(key));
      if (known && value !== front && local.getItem(key) === value) return [[local, key, front], [local, waits(key), value]];
      // The other tab moved an older save than this one.
      return value !== null && other !== null && savedAt(value) > savedAt(other) ? [[local, waits(key), value]] : [];
    });
    tabSaves.delete(session);
    if (local.getItem(frontRecord(own)) !== null) local.removeItem(frontRecord(own));
    if (writes.length === 0) return;
    const waiting = device.waiting.includes(own) ? device.waiting : [own, ...device.waiting];
    commit([[local, PLAN_OWNER_HOLD_KEY, JSON.stringify({ ...device, waiting })], ...writes]);
  } catch { /* Without room, the page still says that this save is not kept. */ }
}

/** False while this tab holds another Plan than the device, because another tab saved or answered since. */
export function tabHoldsDevicePlan(local: HoldStorage | null, session: HoldStorage | null): boolean {
  try {
    const [device, tab] = [local, session].map((storage) => JSON.parse(storage?.getItem(PLAN_OWNER_HOLD_KEY) ?? "null") as Tab | null);
    return typeof device?.front !== "string" || !tab || device.owner !== tab.owner || device.front === tab.front;
  } catch { return true; }
}

function question(local: HoldStorage | null, session: HoldStorage | null, owner: string | null) {
  const device = local && owner ? read<Device>(local, owner) : null;
  if (!local || !owner || !device?.back || device.settled) return null;
  const tabFront = read<Tab>(session, owner)?.front ?? device.front;
  const id = device.waiting.find((item) => holds(halvesOf(local, session, device, tabFront), item));
  return id === undefined ? null : { local, device, tabFront, id };
}

/** One Plan as the question found it. Its button opens this Plan, whatever another tab did since. */
export type OwnerPlan = Readonly<{ id: string; saved: boolean; records: Values }>;
/** Both Plans while the owner has not said which one to use. */
export function ownerPlansToChoose(
  local: HoldStorage | null, session: HoldStorage | null, owner: string | null,
): { front: OwnerPlan; waiting: OwnerPlan } | null {
  try {
    const asked = question(local, session, owner);
    if (!asked) return null;
    const halves = halvesOf(asked.local, session, asked.device, asked.tabFront);
    const plan = (id: string, at: (key: string) => string): OwnerPlan => ({
      id, saved: holds(halves, id),
      records: Object.fromEntries([[asked.local, PLAN_LOCAL_KEYS] as const, [session, PLAN_SESSION_KEYS] as const]
        .flatMap(([storage, keys]) => keys.map((key) => [key, storage?.getItem(at(key)) ?? null]))),
    });
    return { front: plan(asked.device.front, inFront), waiting: plan(asked.id, under(asked.id)) };
  } catch { return null; }
}

/** The owner's answer. The Plan they did not choose waits until the other one is done. */
export function chooseOwnerPlan(
  local: HoldStorage | null, session: HoldStorage | null, owner: string, plan: OwnerPlan,
): "opened" | "gone" | "failed" {
  try {
    const held = local && read<Device>(local, owner);
    if (local && held?.back) {
      const tabFront = read<Tab>(session, owner)?.front ?? held.front;
      // Another tab may have answered since, and finished or removed this Plan.
      if (plan.saved && !holds(halvesOf(local, session, held, tabFront), plan.id)) return "gone";
      const device = { ...held, settled: held.settled || question(local, session, owner) !== null };
      if (turnTo(local, session, device, tabFront, plan.id)) {
        exchanged(owner);
        return "opened";
      }
    }
    publish({});
    return "opened";
  } catch { return "failed"; }
}
