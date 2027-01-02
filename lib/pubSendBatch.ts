import { safeSessionStorage, safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";

/**
 * One pub on its way to a few mates. The tab keeps an unfinished batch, so a
 * send after a reload repeats the same message ids and nobody gets the pub twice.
 *
 * `new`: picked, never part of a send. `waiting`: its turn never came.
 * `failed`: the server refused it. `unsure`: it left, and no answer proves
 * whether it arrived. `sent`: confirmed.
 */
export type PubSendOutcome = "new" | "waiting" | "failed" | "unsure" | "sent";
type PubSendRow = Readonly<{
  clientMessageId: string; conversationId?: string; outcome: PubSendOutcome; picked: boolean;
  /** The list name sent with the pub. A repeat must carry the same words. */
  caption?: string;
}>;
export type PubSendBatch = Readonly<Record<string, PubSendRow>>;

export const PUB_SEND_BATCH_PREFIX = "pubmax:pub-send:v1:";
const STORED_OUTCOMES: readonly unknown[] = ["waiting", "failed", "unsure", "sent"];
const NOTHING: PubSendBatch = {};

/** Batches this browser would not store. They last until the page reloads. */
const unstored = new Map<string, PubSendBatch>();

export function pubSendRow(batch: PubSendBatch, mate: string): PubSendRow | undefined {
  return Object.hasOwn(batch, mate) ? batch[mate] : undefined;
}

export function togglePubSendPick(batch: PubSendBatch, mate: string, clientMessageId: string): PubSendBatch {
  const row = pubSendRow(batch, mate);
  if (!row) return { ...batch, [mate]: { clientMessageId, outcome: "new", picked: true } };
  if (row.outcome === "sent") return batch;
  // Only a mate who may already have the pub must keep the same id.
  if (row.outcome === "unsure") return { ...batch, [mate]: { ...row, picked: !row.picked } };
  return Object.fromEntries(Object.entries(batch).filter(([handle]) => handle !== mate));
}

export function startPubSend(batch: PubSendBatch, mates: readonly string[]): PubSendBatch {
  return Object.fromEntries(Object.entries(batch).map(([mate, row]) =>
    [mate, row.outcome === "new" && mates.includes(mate) ? { ...row, outcome: "waiting" } : row]));
}

export function recordPubSend(
  batch: PubSendBatch, mate: string, outcome: "failed" | "unsure" | "sent", conversationId?: string,
): PubSendBatch {
  const row = pubSendRow(batch, mate);
  if (!row) return batch;
  return { ...batch, [mate]: { ...row, outcome, ...(conversationId ? { conversationId } : {}), picked: outcome !== "sent" } };
}

export function matesWithOutcome(batch: PubSendBatch, ...outcomes: PubSendOutcome[]): string[] {
  return Object.keys(batch).filter((mate) => outcomes.includes(batch[mate]!.outcome));
}

export function isPubSendUnfinished(batch: PubSendBatch): boolean {
  return matesWithOutcome(batch, "waiting", "failed", "unsure").length > 0;
}

function batchKey(account: string, venueId: string): string {
  return `${PUB_SEND_BATCH_PREFIX}${encodeURIComponent(account)}:${encodeURIComponent(venueId)}`;
}

function isStoredRow(value: unknown): value is PubSendRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<PubSendRow>;
  return typeof row.clientMessageId === "string" && row.clientMessageId !== "" && typeof row.picked === "boolean" &&
    (row.caption === undefined || typeof row.caption === "string") &&
    (row.conversationId === undefined || typeof row.conversationId === "string") && STORED_OUTCOMES.includes(row.outcome);
}

export function readPubSendBatch(account: string, venueId: string): PubSendBatch {
  if (!account) return NOTHING;
  const key = batchKey(account, venueId);
  const held = unstored.get(key);
  if (held) return held;
  try {
    const stored: unknown = JSON.parse(safeStorageGet(safeSessionStorage(), key) ?? "null");
    if (!stored || typeof stored !== "object") return NOTHING;
    const batch: PubSendBatch = Object.fromEntries(Object.entries(stored).filter(([, row]) => isStoredRow(row)));
    return isPubSendUnfinished(batch) ? batch : NOTHING;
  } catch {
    return NOTHING;
  }
}

/** False while only this page remembers an unfinished batch. */
export function isPubSendBatchKept(account: string, venueId: string): boolean {
  return !unstored.has(batchKey(account, venueId));
}

/** Keeps an unfinished batch and forgets any other. Answers `isPubSendBatchKept`. */
export function keepPubSendBatch(account: string, venueId: string, batch: PubSendBatch): boolean {
  const key = batchKey(account, venueId);
  const storage = safeSessionStorage();
  if (!isPubSendUnfinished(batch)) {
    unstored.delete(key);
    safeStorageRemove(storage, key);
    return true;
  }
  const started = Object.fromEntries(Object.entries(batch).filter(([, row]) => row.outcome !== "new"));
  try {
    if (!storage) throw new Error("no storage");
    storage.setItem(key, JSON.stringify(started));
    unstored.delete(key);
    return true;
  } catch {
    unstored.set(key, started);
    return false;
  }
}
