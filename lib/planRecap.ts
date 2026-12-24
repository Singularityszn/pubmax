import { cyrb53 } from "@/lib/cyrb53";
import { deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { cleanEndingSelection, isPlanId, PLAN_STOP_MAX, type CrawlEnding, type EndingSelection, type PlanCompletionDTO } from "@/lib/plan";

const PENDING_PLAN_RECAP_VERSION = 1 as const;
const KEY_PREFIX = "pubmaxx.pending-plan-recap.v1:";
const RESOLUTION_PREFIX = "pubmaxx.pending-plan-recap-resolution.v1:";
const SYNC_PREFIX = "pubmaxx.pending-plan-recap-sync.v1:";
const REVISIONS_MAX = 40;
const CHANGE_EVENT = "pubmaxx:pending-plan-recap";

type PendingPlanRecapStop = {
  venueId: string;
  venueName: string;
  position: number;
  caption: string;
};

/**
 * A local, private recap draft. It intentionally contains route references and
 * user-written captions only: no coordinates, voice input, media bytes, member
 * capabilities, or precise location history are persisted.
 */
export type PendingPlanRecap = {
  version: typeof PENDING_PLAN_RECAP_VERSION;
  planId: string;
  completionId: string;
  title: string;
  ending: CrawlEnding;
  endingSelection?: EndingSelection | null;
  completedAt: string;
  routeRevision: number;
  stops: PendingPlanRecapStop[];
  savedAt: string;
};

/** The account copy. `revision` names one write of it, so the same words written twice are two revisions. */
export type AccountPlanRecap = PendingPlanRecap & { revision: string };

type PendingPlanRecapResolution = {
  version: typeof PENDING_PLAN_RECAP_VERSION;
  completionId: string;
  status: "discarded" | "saved";
  resolvedAt: string;
};

function localStorageSafe(): Storage | null {
  if (typeof window === "undefined") return null;
  try { return window.localStorage; } catch { return null; }
}

function key(planId: string): string {
  return `${KEY_PREFIX}${encodeURIComponent(planId)}`;
}

function resolutionKey(planId: string, completionId: string): string {
  return `${RESOLUTION_PREFIX}${encodeURIComponent(planId)}:${encodeURIComponent(completionId)}`;
}

function boundedText(value: unknown, max: number): string | null {
  return typeof value === "string" && value.length <= max ? value : null;
}

export function validatePendingPlanRecap(value: unknown): PendingPlanRecap | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<PendingPlanRecap>;
  if (row.version !== PENDING_PLAN_RECAP_VERSION || !isPlanId(row.planId)) return null;
  if (typeof row.completionId !== "string" || row.completionId.length > 80 || !row.completionId) return null;
  if (row.ending !== "food" && row.ending !== "get_home" && row.ending !== "keep_going") return null;
  const endingSelection = cleanEndingSelection(row.endingSelection, row.ending);
  if (row.endingSelection !== undefined && row.endingSelection !== null && !endingSelection) return null;
  if (typeof row.routeRevision !== "number" || !Number.isInteger(row.routeRevision) || row.routeRevision < 1) return null;
  if (typeof row.completedAt !== "string" || !Number.isFinite(Date.parse(row.completedAt))) return null;
  if (typeof row.savedAt !== "string" || !Number.isFinite(Date.parse(row.savedAt))) return null;
  const title = boundedText(row.title, 120);
  if (!title || !Array.isArray(row.stops) || row.stops.length < 1 || row.stops.length > PLAN_STOP_MAX) return null;
  const stops = row.stops.map((stop, index) => {
    if (!stop || typeof stop !== "object") return null;
    const item = stop as Partial<PendingPlanRecapStop>;
    const venueId = boundedText(item.venueId, 80);
    const venueName = boundedText(item.venueName, 120);
    const caption = boundedText(item.caption, 500);
    if (!venueId || !venueName || caption === null || item.position !== index) return null;
    return { venueId, venueName, position: index, caption };
  });
  if (stops.some((stop) => stop === null)) return null;
  if (new Set(stops.map((stop) => stop!.venueId)).size !== stops.length) return null;
  return {
    version: PENDING_PLAN_RECAP_VERSION,
    planId: row.planId,
    completionId: row.completionId,
    title,
    ending: row.ending,
    endingSelection,
    completedAt: new Date(row.completedAt).toISOString(),
    routeRevision: row.routeRevision,
    stops: stops as PendingPlanRecapStop[],
    savedAt: new Date(row.savedAt).toISOString(),
  };
}

export function pendingPlanRecapFromCompletion(
  completion: PlanCompletionDTO,
  title: string,
  now: string = new Date().toISOString(),
): PendingPlanRecap {
  return {
    version: PENDING_PLAN_RECAP_VERSION,
    planId: completion.planId,
    completionId: completion.id,
    title: title.trim().slice(0, 120) || "Tonight's Memory",
    ending: completion.ending,
    endingSelection: completion.endingSelection ?? null,
    completedAt: completion.completedAt,
    routeRevision: completion.routeRevision,
    stops: completion.routeSnapshot
      .slice()
      .sort((left, right) => left.position - right.position)
      .map((stop, position) => ({
        venueId: stop.venueId,
        venueName: stop.venueName,
        position,
        caption: "",
      })),
    savedAt: now,
  };
}

/** Compares words on one device. It never names an account copy: a later write can hold the same words. */
export function recapWords(recap: Pick<PendingPlanRecap, "title" | "stops">): string {
  return cyrb53(JSON.stringify([recap.title, ...recap.stops.map((stop) => stop.caption)]))
    .map((half) => half.toString(16).padStart(8, "0"))
    .join("");
}

const WRITE_ID = /^[0-9a-f-]{32,36}$/i;
/** A row from before `writeId` is named by the time the server stored it. */
const STORED_TIME_REVISION = /^saved:[0-9TZ:.+-]{10,40}$/;

export function cleanRecapWriteId(raw: unknown): string | null {
  return typeof raw === "string" && WRITE_ID.test(raw) ? raw : null;
}

export function cleanRecapRevisions(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > REVISIONS_MAX) return null;
  return raw.every((item) => typeof item === "string" && (WRITE_ID.test(item) || STORED_TIME_REVISION.test(item))) ? raw : null;
}

/**
 * What one account did with one recap on this device.
 * `known`: revisions this device sent or took, oldest first. `resolved`: revisions it discarded.
 * `settled`: the last words that are safe on the account. `synced`: no later write has started since.
 */
type AccountRecapSync = { known: string[]; resolved: string[]; settled: string | null; synced: boolean };
/** `owner`: the account that last held the device draft. `seed`: words made from the route, so nothing is lost with them. */
type RecapSync = { owner: string | null; seed: string | null; accounts: Record<string, AccountRecapSync> };
type RecapRef = Pick<PendingPlanRecap, "planId" | "completionId">;

export function recapAccount(): string | null {
  return deviceAccountOwner(localStorageSafe());
}

function syncKey({ planId, completionId }: RecapRef): string {
  return `${SYNC_PREFIX}${encodeURIComponent(planId)}:${encodeURIComponent(completionId)}`;
}

function readRecapSync(ref: RecapRef): RecapSync {
  const sync: RecapSync = { owner: null, seed: null, accounts: {} };
  try {
    const raw = JSON.parse(localStorageSafe()?.getItem(syncKey(ref)) ?? "null") as Partial<RecapSync> | null;
    if (typeof raw?.owner === "string") sync.owner = raw.owner;
    if (typeof raw?.seed === "string") sync.seed = raw.seed;
    for (const [account, item] of Object.entries(raw?.accounts ?? {})) {
      sync.accounts[account] = {
        known: cleanRecapRevisions(item?.known) ?? [],
        resolved: cleanRecapRevisions(item?.resolved) ?? [],
        settled: typeof item?.settled === "string" ? item.settled : null,
        synced: item?.synced === true,
      };
    }
  } catch {
    // Unreadable: this device knows nothing, so it removes nothing.
  }
  return sync;
}

function accountSync(sync: RecapSync, account: string | null): AccountRecapSync {
  return (account ? sync.accounts[account] : undefined) ?? { known: [], resolved: [], settled: null, synced: false };
}

function writeRecapSync(ref: RecapRef, sync: RecapSync): void {
  try {
    localStorageSafe()?.setItem(syncKey(ref), JSON.stringify(sync));
  } catch {
    // Best effort only.
  }
}

function lastRevisions(revisions: string[]): string[] {
  return [...new Set([...revisions].reverse())].slice(0, REVISIONS_MAX).reverse();
}

export function readRecapSyncState(ref: RecapRef, account = recapAccount()) {
  const sync = readRecapSync(ref);
  return { ...accountSync(sync, account), owner: sync.owner, seed: sync.seed };
}

export type RecapWrite = { account: string | null; writeId: string; known: string[] };

function newWriteId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Names a write before it is sent, because a request that was aborted or lost its answer can still land. */
export function beginRecapWrite(ref: RecapRef): RecapWrite {
  const account = recapAccount();
  const writeId = newWriteId();
  if (!account) return { account, writeId, known: [] };
  const sync = readRecapSync(ref);
  const previous = accountSync(sync, account);
  const known = lastRevisions([...previous.known, writeId]);
  sync.accounts[account] = { ...previous, known, synced: false };
  writeRecapSync(ref, { ...sync, owner: account });
  return { account, writeId, known };
}

/** The account holds these words in this revision. A late answer to an earlier write or read changes nothing. */
function settleRecap(recap: PendingPlanRecap, account: string, revision: string, after: string | undefined): void {
  const sync = readRecapSync(recap);
  const previous = accountSync(sync, account);
  if (previous.known.at(-1) !== after) return;
  sync.accounts[account] = {
    ...previous,
    known: lastRevisions([...previous.known, revision]),
    settled: recapWords(recap),
    synced: true,
  };
  writeRecapSync(recap, { ...sync, owner: account, seed: null });
}

export function confirmRecapWrite(recap: PendingPlanRecap, write: RecapWrite, revision: string): void {
  if (write.account) settleRecap(recap, write.account, revision, write.writeId);
}

/** This device now shows the words of this account copy. */
export function adoptAccountRecap(owned: AccountPlanRecap): void {
  const account = recapAccount();
  if (!account) return;
  const latest = accountSync(readRecapSync(owned), account).known;
  if (latest.includes(owned.revision) && latest.at(-1) !== owned.revision) return;
  settleRecap(owned, account, owned.revision, latest.at(-1));
}

function readResolution(planId: string, completionId: string): Partial<PendingPlanRecapResolution> | null {
  if (!isPlanId(planId) || !completionId) return null;
  try {
    const raw = JSON.parse(localStorageSafe()?.getItem(resolutionKey(planId, completionId)) ?? "null") as Partial<PendingPlanRecapResolution> | null;
    return raw?.version === PENDING_PLAN_RECAP_VERSION
      && raw.completionId === completionId
      && (raw.status === "discarded" || raw.status === "saved")
      && typeof raw.resolvedAt === "string"
      && Number.isFinite(Date.parse(raw.resolvedAt)) ? raw : null;
  } catch {
    return null;
  }
}

export function isPendingPlanRecapResolved(planId: string, completionId: string): boolean {
  return readResolution(planId, completionId) !== null;
}

export function ensurePendingPlanRecap(completion: PlanCompletionDTO, title: string): PendingPlanRecap | null {
  const existing = readPendingPlanRecap(completion.planId);
  if (existing?.completionId === completion.id) return existing;
  if (isPendingPlanRecapResolved(completion.planId, completion.id)) return null;
  const seeded = pendingPlanRecapFromCompletion(completion, title);
  writePendingPlanRecap(seeded);
  writeRecapSync(seeded, { ...readRecapSync(seeded), seed: recapWords(seeded) });
  return seeded;
}

export function readPendingPlanRecap(planId: string): PendingPlanRecap | null {
  if (!isPlanId(planId)) return null;
  try {
    return validatePendingPlanRecap(JSON.parse(localStorageSafe()?.getItem(key(planId)) ?? "null"));
  } catch {
    return null;
  }
}

export function writePendingPlanRecap(recap: PendingPlanRecap): void {
  const safe = validatePendingPlanRecap({ ...recap, savedAt: new Date().toISOString() });
  const storage = localStorageSafe();
  if (!safe || !storage) return;
  try {
    storage.setItem(key(safe.planId), JSON.stringify(safe));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { planId: safe.planId } }));
  } catch {
    // Private browsing or quota limits keep this best-effort.
  }
}

export function discardPendingPlanRecap(planId: string): void {
  if (!isPlanId(planId)) return;
  try {
    localStorageSafe()?.removeItem(key(planId));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { planId } }));
  } catch {
    // Best effort only.
  }
}

/**
 * Only a discard can remove drafts on the next read. A save already removed the
 * matching revision on the server. Other drafts may have different words.
 */
export function resolvePendingPlanRecap(recap: PendingPlanRecap, status: "discarded" | "saved", saved?: RecapWrite): void {
  const { planId, completionId } = recap;
  const storage = localStorageSafe();
  // The words do not matter to a discard: a recap with an empty title can be discarded too.
  if (!isPlanId(planId) || !completionId || !storage) return;
  try {
    const account = saved ? saved.account : recapAccount();
    if (account) {
      const sync = readRecapSync(recap);
      const previous = accountSync(sync, account);
      const revisions = status === "discarded" ? previous.known : [];
      sync.accounts[account] = {
        known: previous.known.filter((revision) => !revisions.includes(revision)),
        resolved: lastRevisions([...previous.resolved, ...revisions]),
        settled: null,
        synced: false,
      };
      writeRecapSync(recap, sync);
    }
    storage.setItem(resolutionKey(planId, completionId), JSON.stringify({
      version: PENDING_PLAN_RECAP_VERSION,
      completionId,
      status,
      resolvedAt: new Date().toISOString(),
    } satisfies PendingPlanRecapResolution));
    const current = readPendingPlanRecap(planId);
    const changedSince = status === "saved" && current && (current.completionId !== completionId || recapWords(current) !== recapWords(recap));
    if (!changedSince) storage.removeItem(key(planId));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { planId } }));
  } catch {
    // Best effort only.
  }
}

export function subscribePendingPlanRecap(planId: string, listener: () => void): () => void {
  if (typeof window === "undefined" || !isPlanId(planId)) return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea === window.localStorage && event.key === key(planId)) listener();
  };
  const onChange = (event: Event) => {
    if ((event as CustomEvent<{ planId?: string }>).detail?.planId === planId) listener();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

/**
 * Every pending Plan recap still on this device. Scans only the versioned key
 * prefix so unrelated storage never becomes a draft.
 */
export function listPendingPlanRecaps(storage = localStorageSafe()): PendingPlanRecap[] {
  if (!storage) return [];
  const found: PendingPlanRecap[] = [];
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const itemKey = storage.key(index);
      if (!itemKey || !itemKey.startsWith(KEY_PREFIX)) continue;
      try {
        const recap = validatePendingPlanRecap(JSON.parse(storage.getItem(itemKey) ?? "null"));
        if (recap) found.push(recap);
      } catch {
        // Skip malformed rows; never invent a draft from garbage.
      }
    }
  } catch {
    return [];
  }
  return found.sort((left, right) => right.savedAt.localeCompare(left.savedAt));
}

export function subscribeAnyPendingPlanRecap(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (
      event.storageArea === window.localStorage
      && typeof event.key === "string"
      && event.key.startsWith(KEY_PREFIX)
    ) {
      listener();
    }
  };
  const onChange = () => listener();
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}
