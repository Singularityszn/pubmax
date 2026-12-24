import type { NightMomentKind } from "@/lib/nightMemory";

const MOMENT_DRAFT_VERSION = 1 as const;
export const MOMENT_DRAFT_CHANNEL = "pubmaxx:moment-drafts:v1";
export const MOMENT_GUEST_OWNER = "guest";

export type MomentMediaDraft = {
  id: string;
  type: "image" | "video";
  name: string;
  mimeType: string;
  size: number;
  blob: Blob;
  /** Ephemeral preview URL. Never persisted as an authoritative media URL. */
  objectUrl: string | null;
  width: number | null;
  height: number | null;
  focalX: number;
  focalY: number;
  alt: string;
};

/** A chosen photo still to be read. Stored, so any later composer can finish it. */
export type MomentPendingPhoto = {
  id: string;
  file: File;
  /** How many reopened composers have tried to read it. */
  reopens: number;
};

export type MomentDraftV1 = {
  version: typeof MOMENT_DRAFT_VERSION;
  id: string;
  ownerKey: string;
  serverMemoryId: string | null;
  visibility: "private";
  memoryTitle: string;
  caption: string;
  kind: Exclude<NightMomentKind, "pint_drop">;
  venueId: string;
  venueName?: string;
  occurredAt: string;
  media: MomentMediaDraft[];
  pending?: MomentPendingPhoto[];
  createdAt: string;
  updatedAt: string;
  revision: number;
};

export type MomentGuestClaim =
  | { status: "claimed"; draft: MomentDraftV1 }
  | { status: "occupied"; draft: MomentDraftV1 | null }
  | { status: "superseded" }
  | { status: "failed" };

export function createMomentDraft(
  ownerKey: string,
  id = crypto.randomUUID(),
  timestamp = new Date().toISOString(),
): MomentDraftV1 {
  return {
    version: MOMENT_DRAFT_VERSION,
    id,
    ownerKey,
    serverMemoryId: null,
    visibility: "private",
    memoryTitle: "",
    caption: "",
    kind: "photo",
    venueId: "",
    occurredAt: timestamp,
    media: [],
    createdAt: timestamp,
    updatedAt: timestamp,
    revision: 0,
  };
}

/** Nothing in it that a person wrote, picked or already sent. */
export function isEmptyMomentDraft(draft: MomentDraftV1): boolean {
  return !draft.media.length
    && !draft.pending?.length
    && !draft.caption.trim()
    && !draft.memoryTitle.trim()
    && !draft.venueId
    && !draft.serverMemoryId;
}

/** A blank the composer made and nobody edited. Older versions stored these. */
export function isUntouchedMomentDraft(draft: MomentDraftV1): boolean {
  return draft.revision === 0 && isEmptyMomentDraft(draft);
}

export function selectMomentMedia(
  current: MomentMediaDraft[],
  incoming: MomentMediaDraft[],
): { media: MomentMediaDraft[]; error: string | null } {
  const combined = [...current, ...incoming];
  const videos = combined.filter((item) => item.type === "video");
  const images = combined.filter((item) => item.type === "image");
  if (videos.length > 0 && images.length > 0) {
    return { media: current, error: "Choose one video or up to four photos, not both." };
  }
  if (videos.length > 1) {
    return { media: current, error: "A Moment can contain one video." };
  }
  if (images.length > 4) {
    return { media: current, error: "A Moment can contain up to four photos." };
  }
  return { media: combined, error: null };
}

const DB_NAME = "pubmaxx-moment-drafts";
const STORE_NAME = "drafts";

function fallbackKey(ownerKey: string): string {
  return `pubmaxx:moment-draft:v1:${ownerKey}`;
}

function isStoredMomentDraft(value: unknown): value is MomentDraftV1 {
  return typeof value === "object" && value !== null
    && (value as { version?: unknown }).version === MOMENT_DRAFT_VERSION;
}

function sameDraftRecord(left: MomentDraftV1, right: MomentDraftV1): boolean {
  return left.version === right.version
    && left.id === right.id
    && left.ownerKey === right.ownerKey
    && left.revision === right.revision
    && left.updatedAt === right.updatedAt
    && left.createdAt === right.createdAt
    && left.caption === right.caption
    && left.memoryTitle === right.memoryTitle
    && left.serverMemoryId === right.serverMemoryId
    && left.visibility === right.visibility
    && left.kind === right.kind
    && left.venueId === right.venueId
    && left.venueName === right.venueName
    && left.occurredAt === right.occurredAt
    && (left.pending ?? []).map((item) => item.id).join() === (right.pending ?? []).map((item) => item.id).join()
    && left.media.length === right.media.length
    && left.media.every((item, index) => {
      const other = right.media[index];
      return other !== undefined
        && item.id === other.id
        && item.type === other.type
        && item.name === other.name
        && item.mimeType === other.mimeType
        && item.size === other.size
        && item.width === other.width
        && item.height === other.height
        && item.focalX === other.focalX
        && item.focalY === other.focalY
        && item.alt === other.alt
        && (item.blob?.size ?? null) === (other.blob?.size ?? null)
        && (item.blob?.type ?? null) === (other.blob?.type ?? null);
    });
}

function openDraftDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Draft storage unavailable."));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "ownerKey" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Draft storage unavailable."));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDraftDb();
  return new Promise<T>((resolve, reject) => {
    let transaction: IDBTransaction;
    try {
      transaction = db.transaction(STORE_NAME, mode);
    } catch (error) {
      db.close();
      reject(error);
      return;
    }
    let result!: T;
    let settled = false;
    let failure: DOMException | Error | null = null;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      db.close();
      if (error) reject(error);
      else resolve(result);
    };
    transaction.oncomplete = () => finish();
    transaction.onabort = () => finish(transaction.error ?? failure ?? new Error("Draft storage was interrupted."));
    try {
      const request = run(transaction.objectStore(STORE_NAME));
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => { failure = request.error ?? new Error("Draft storage failed."); };
    } catch (error) {
      try { transaction.abort(); } catch { /* transaction already closed */ }
      finish(error);
    }
  });
}

export async function loadMomentDraft(ownerKey: string): Promise<MomentDraftV1 | null> {
  if (typeof window === "undefined") return null;
  try {
    const value = await withStore<MomentDraftV1 | undefined>("readonly", (store) => store.get(ownerKey));
    return isStoredMomentDraft(value) ? value : null;
  } catch {
    try {
      const raw = window.localStorage.getItem(fallbackKey(ownerKey));
      const value = raw ? JSON.parse(raw) as unknown : null;
      return isStoredMomentDraft(value) ? value : null;
    } catch {
      return null;
    }
  }
}

/** Resolves true only when the whole draft, photos included, will load again. */
export async function saveMomentDraft(draft: MomentDraftV1): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const next = { ...draft, updatedAt: new Date().toISOString() };
  try {
    await withStore<IDBValidKey>("readwrite", (store) => store.put(next));
    return true;
  } catch {
    const metadataOnly = { ...next, media: [], pending: undefined };
    try { window.localStorage.setItem(fallbackKey(draft.ownerKey), JSON.stringify(metadataOnly)); } catch { return false; }
    if (draft.media.length || draft.pending?.length) return false;
    // The fallback is only read back while the draft database will not open.
    const back = await loadMomentDraft(draft.ownerKey);
    return back?.id === next.id && back.updatedAt === next.updatedAt;
  }
}

export async function deleteMomentDraft(ownerKey: string): Promise<void> {
  if (typeof window === "undefined") return;
  try { await withStore<undefined>("readwrite", (store) => store.delete(ownerKey)); } catch { /* fallback below */ }
  try { window.localStorage.removeItem(fallbackKey(ownerKey)); } catch { /* unavailable storage */ }
}

function claimGuestInDraftDb(
  db: IDBDatabase,
  ownerKey: string,
  expectedGuest: MomentDraftV1,
): Promise<MomentGuestClaim> {
  return new Promise<MomentGuestClaim>((resolve, reject) => {
    let transaction: IDBTransaction;
    try {
      transaction = db.transaction(STORE_NAME, "readwrite");
    } catch (error) {
      db.close();
      reject(error);
      return;
    }
    let store: IDBObjectStore;
    try {
      store = transaction.objectStore(STORE_NAME);
    } catch (error) {
      db.close();
      reject(error);
      return;
    }
    let settled = false;
    let failure: DOMException | Error | null = null;
    let outcome: MomentGuestClaim | null = null;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      db.close();
      if (error) reject(error);
      else resolve(outcome ?? { status: "failed" });
    };
    transaction.oncomplete = () => finish();
    transaction.onabort = () => finish(transaction.error ?? failure ?? new Error("Draft storage was interrupted."));
    transaction.onerror = () => { failure ??= transaction.error ?? new Error("Draft storage failed."); };
    let ownerRecord: unknown;
    let guestRecord: unknown;
    let reads = 2;
    const bothRead = () => {
      reads -= 1;
      if (reads > 0) return;
      // The guest first: with it gone, the owner's record may be that very draft.
      if (!isStoredMomentDraft(guestRecord) || !sameDraftRecord(guestRecord, expectedGuest)) {
        outcome = { status: "superseded" };
        return;
      }
      const ownerBlank = isStoredMomentDraft(ownerRecord) && isUntouchedMomentDraft(ownerRecord);
      if (ownerRecord !== undefined && !ownerBlank) {
        outcome = { status: "occupied", draft: isStoredMomentDraft(ownerRecord) ? ownerRecord : null };
        return;
      }
      const moved: MomentDraftV1 = { ...guestRecord, ownerKey, updatedAt: new Date().toISOString() };
      try {
        const put = store.put(moved);
        put.onerror = () => { failure ??= put.error ?? new Error("Draft storage failed."); };
        const remove = store.delete(MOMENT_GUEST_OWNER);
        remove.onerror = () => { failure ??= remove.error ?? new Error("Draft storage failed."); };
        outcome = { status: "claimed", draft: moved };
      } catch (error) {
        try { transaction.abort(); } catch { finish(error); }
      }
    };
    try {
      const ownerRequest = store.get(ownerKey);
      const guestRequest = store.get(MOMENT_GUEST_OWNER);
      ownerRequest.onsuccess = () => { ownerRecord = ownerRequest.result; bothRead(); };
      guestRequest.onsuccess = () => { guestRecord = guestRequest.result; bothRead(); };
      ownerRequest.onerror = () => { failure = ownerRequest.error ?? new Error("Draft storage failed."); };
      guestRequest.onerror = () => { failure = guestRequest.error ?? new Error("Draft storage failed."); };
    } catch (error) {
      try { transaction.abort(); } catch { finish(error); }
    }
  });
}

function parseFallbackDraft(raw: string | null): MomentDraftV1 | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isStoredMomentDraft(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function claimGuestInFallback(ownerKey: string, expectedGuest: MomentDraftV1): MomentGuestClaim {
  if (typeof window === "undefined") return { status: "failed" };
  try {
    const storage = window.localStorage;
    const ownerKeyName = fallbackKey(ownerKey);
    const guestKeyName = fallbackKey(MOMENT_GUEST_OWNER);
    const guestRaw = storage.getItem(guestKeyName);
    const guest = parseFallbackDraft(guestRaw);
    if (!guest || !sameDraftRecord(guest, expectedGuest)) return { status: "superseded" };
    const ownerRaw = storage.getItem(ownerKeyName);
    const owned = parseFallbackDraft(ownerRaw);
    if (ownerRaw !== null && !(owned && isUntouchedMomentDraft(owned))) {
      return { status: "occupied", draft: owned };
    }
    const moved: MomentDraftV1 = { ...guest, ownerKey, updatedAt: new Date().toISOString() };
    const movedRaw = JSON.stringify(moved);
    try {
      storage.setItem(ownerKeyName, movedRaw);
    } catch {
      return { status: "failed" };
    }
    try {
      if (storage.getItem(guestKeyName) !== guestRaw) {
        if (storage.getItem(ownerKeyName) === movedRaw) storage.removeItem(ownerKeyName);
        return { status: "superseded" };
      }
      storage.removeItem(guestKeyName);
    } catch {
      if (storage.getItem(ownerKeyName) === movedRaw) {
        try { storage.removeItem(ownerKeyName); } catch { /* keep the guest intact */ }
      }
      return { status: "failed" };
    }
    return { status: "claimed", draft: moved };
  } catch {
    return { status: "failed" };
  }
}

export async function claimGuestMomentDraft(
  ownerKey: string,
  expectedGuest: MomentDraftV1,
): Promise<MomentGuestClaim> {
  if (typeof window === "undefined" || !ownerKey || ownerKey === MOMENT_GUEST_OWNER) {
    return { status: "failed" };
  }
  let db: IDBDatabase;
  try {
    db = await openDraftDb();
  } catch {
    return claimGuestInFallback(ownerKey, expectedGuest);
  }
  try {
    return await claimGuestInDraftDb(db, ownerKey, expectedGuest);
  } catch {
    return { status: "failed" };
  }
}
