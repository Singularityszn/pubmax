import "server-only";

import { promises as fs } from "fs";
import { crc32 } from "node:zlib";
import path from "path";

import { groupsOf } from "@/lib/groupsOf";
import { bboxIntersects, type MapBounds, type ShardEntry } from "@/lib/slimShards";
import { decodeUkBaseShardHints } from "@/lib/ukBaseShardHints";
import { UK_BASE_SHARD_HINTS_FILE } from "@/lib/ukBaseShardHintsFile.mjs";
import {
  UK_BASE_MANIFEST_PATH,
  UK_BASE_SHARD_VERSION,
  isUkBaseId,
  parseUkBaseManifest,
  parseUkBaseShardForEntry,
  type UkBasePub,
} from "@/lib/ukBasePubs";
import { loadVenueAliasResolver, lookupCanonicalVenueId } from "@/lib/venueAliases";
import { verifiedClosedOsmRefs, isVerifiedClosedPub } from "@/lib/verifiedClosedPubs";
import { resolveReviewedPin, withoutReviewedDuplicates } from "@/lib/ukBaseReviewedPins";

// Server-only membership index for the UK BASE layer, the sibling of
// lib/venueIndex.ts for `venue-uk-…` ids. Base pubs deliberately live OUTSIDE
// the curated venue index (that is what keeps them out of search, the price
// filters and the crawl router), but they ARE a price-submission target — so
// /api/price-submit needs a way to tell a real base pub from a fabricated
// `venue-uk-…` id. Never accept an id on shape alone: an unvalidated id could
// scope its own rate-limit bucket and litter the community-price store, which
// is exactly the hole the slim-index membership check closed.
//
// Cold `?sel=venue-uk-*` restore also needs the FULL record (name, address,
// coords) before the viewport stream has that cell, so `lookupUkBasePub` reads
// the same shard pack and returns the pub or an explicit miss — never a
// guessed one.
//
// It reads the committed shard pack with `fs` — so import it ONLY
// from server code. Client code streams the same shards per viewport through
// lib/ukBasePubs.ts; the id decode is shared (parseUkBaseShard), so the two
// sides can never disagree about which ids exist.
//
// Never throws. A read/parse failure returns an explicit unavailable result,
// each shard is cached individually so a transient per-shard failure retries
// on the next call, and the merged set is only memoized once every shard loads.

export type UkBaseIdIndexResult =
  | { status: "ready"; ids: Set<string> }
  | { status: "unavailable" };

export type UkBasePubLookupResult =
  | { status: "ready"; pub: UkBasePub }
  | { status: "missing" }
  | { status: "unavailable" };

type Cell = { pubs: UkBasePub[]; checksum: number };
const SHARD_BATCH_SIZE = 8;
const shardPubCache = new Map<string, Promise<Cell | null>>();
type ReadyIndex = { status: "ready"; urls: Map<string, string>; membership?: UkBaseIdIndexResult };
type FullIndex =
  | { status: "idle" }
  | { status: "pending"; load: Promise<ReadyIndex | null> }
  | { status: "failed" }
  | ReadyIndex;
let fullIndex: FullIndex = { status: "idle" };
let testHints: Buffer | null = null;
let hints: { manifest: string; load: Promise<ReturnType<typeof decodeUkBaseShardHints>> } | null = null;

function publicDataPath(publicPath: string): string {
  return path.join(/* turbopackIgnore: true */ process.cwd(), "public", publicPath.replace(/^\//, ""));
}

async function readManifest() {
  try {
    const text = await fs.readFile(
      /* turbopackIgnore: true */ publicDataPath(UK_BASE_MANIFEST_PATH),
      "utf8",
    );
    const manifest = parseUkBaseManifest(JSON.parse(text));
    return manifest && { ...manifest, text };
  } catch {
    return null;
  }
}

type BaseManifest = NonNullable<Awaited<ReturnType<typeof readManifest>>>;

function manifestIsUsable(manifest: BaseManifest | null): manifest is BaseManifest {
  return Boolean(
    manifest &&
      manifest.version === UK_BASE_SHARD_VERSION &&
      manifest.shards.length > 0 &&
      !manifest.shards.some(
        (shard) =>
          !Number.isSafeInteger(shard.count) ||
          shard.count <= 0 ||
          !shard.url.startsWith("/data/uk_base/") ||
          shard.url.split("/").includes(".."),
      ),
  );
}

async function readShardPubs(
  shard: ShardEntry,
  estimateComputedAt: string | undefined,
  expectedChecksum?: number,
): Promise<UkBasePub[] | null> {
  let read = shardPubCache.get(shard.url);
  if (!read) {
    read = fs.readFile(/* turbopackIgnore: true */ publicDataPath(shard.url), "utf8")
      .then((text) => {
        const pubs = parseUkBaseShardForEntry(JSON.parse(text), shard, estimateComputedAt);
        return pubs && { pubs, checksum: crc32(text) };
      })
      .catch(() => null);
    shardPubCache.set(shard.url, read);
  }
  const cell = await read;
  if (!cell || cell.pubs.length !== shard.count ||
      (expectedChecksum !== undefined && cell.checksum !== expectedChecksum)) {
    if (shardPubCache.get(shard.url) === read) shardPubCache.delete(shard.url);
    return null;
  }
  return cell.pubs;
}

/** Read just the cells that intersect the area, without building the national ID index. */
export async function ukBasePubsInBounds(bounds: MapBounds): Promise<UkBasePub[]> {
  const manifest = await readManifest();
  if (!manifestIsUsable(manifest)) throw new Error("UK pub index unavailable");
  const knownHints = hints?.manifest === manifest.text ? await hints.load : null;
  const closed = verifiedClosedOsmRefs();
  const pubs: UkBasePub[] = [];
  for (const [index, shard] of manifest.shards.entries()) {
    if (!bboxIntersects(shard.bbox, bounds)) continue;
    const rows = await readShardPubs(shard, manifest.estimateComputedAt, knownHints?.checksum(index));
    if (!rows) throw new Error("UK pub data unavailable");
    for (const pub of withoutReviewedDuplicates(rows)) {
      if (pub.lat >= bounds.south && pub.lat <= bounds.north && pub.lng >= bounds.west &&
          pub.lng <= bounds.east && !isVerifiedClosedPub(pub.id, closed)) pubs.push(pub);
    }
  }
  return pubs;
}

async function buildFullIndex(knownManifest?: BaseManifest): Promise<ReadyIndex | null> {
  const manifest = knownManifest ?? await readManifest();
  if (!manifestIsUsable(manifest)) return null;
  const table = await readShardHints(manifest);
  if (!table && hints?.manifest === manifest.text) hints = null;
  const index = new Map<string, string>();
  let expectedCount = 0;
  for (let offset = 0; offset < manifest.shards.length; offset += SHARD_BATCH_SIZE) {
    const batch = manifest.shards.slice(offset, offset + SHARD_BATCH_SIZE);
    const cells = await Promise.all(batch.map((shard, i) =>
      readShardPubs(shard, manifest.estimateComputedAt, table?.checksum(offset + i))));
    for (const [position, shard] of batch.entries()) {
      expectedCount += shard.count;
      for (const { id } of cells[position] ?? []) {
        const previous = index.get(id);
        if (previous) {
          // Either copy could be corrupt. Retry both on the next request.
          shardPubCache.delete(previous);
          shardPubCache.delete(shard.url);
        }
        index.set(id, shard.url);
      }
    }
  }
  return index.size === expectedCount ? { status: "ready", urls: index } : null;
}

async function ensureFullIndex(manifest?: BaseManifest): Promise<ReadyIndex | null> {
  if (fullIndex.status === "ready") return fullIndex;
  if (fullIndex.status === "pending") return fullIndex.load;
  const pending = { status: "pending", load: buildFullIndex(manifest).catch(() => null) } as const;
  fullIndex = pending;
  const ready = await pending.load;
  if (fullIndex === pending) {
    // A hint must never bypass a known pack failure, including duplicate IDs.
    fullIndex = ready ?? { status: "failed" };
    if (ready) hints = null;
  }
  return ready;
}

export async function getUkBaseIdIndex(): Promise<UkBaseIdIndexResult> {
  const index = await ensureFullIndex();
  if (!index) return { status: "unavailable" };
  index.membership ??= { status: "ready", ids: new Set(index.urls.keys()) };
  return index.membership;
}

/**
 * The id a `venue-uk-*` reference names now: the same pub's new id when a
 * refresh re-mapped it, else the id itself. `null` when the alias map cannot
 * be read.
 */
export async function currentUkBaseId(id: string): Promise<string | null> {
  const lookup = await lookupCanonicalVenueId(id);
  return lookup.status === "resolved" ? lookup.venueId : null;
}

async function loadShardHints(manifest: BaseManifest) {
  try {
    // Unit workers use only explicit fixtures, never a previous local build.
    const file = path.join(/* turbopackIgnore: true */ process.cwd(), UK_BASE_SHARD_HINTS_FILE);
    const bytes = process.env.VITEST ? testHints : await fs.readFile(/* turbopackIgnore: true */ file);
    return bytes && decodeUkBaseShardHints(manifest, bytes);
  } catch {
    return null;
  }
}

function readShardHints(manifest: BaseManifest) {
  if (hints?.manifest !== manifest.text) {
    hints = { manifest: manifest.text, load: loadShardHints(manifest) };
  }
  return hints.load;
}

function lookupInCell(
  id: string,
  pubs: UkBasePub[],
  closedOsmRefs: ReadonlySet<string>,
): UkBasePubLookupResult | null {
  const hit = pubs.find((row) => row.id === id);
  return hit ? reviewedHit(hit, pubs, closedOsmRefs) : null;
}

function reviewedHit(hit: UkBasePub, pubs: UkBasePub[], closedOsmRefs: ReadonlySet<string>): UkBasePubLookupResult {
  const pub = resolveReviewedPin(hit, pubs, closedOsmRefs);
  return pub ? { status: "ready", pub } : { status: "missing" };
}

/**
 * Resolve one `venue-uk-*` id to its shard record for cold deep-link restore.
 * An id a refresh re-mapped answers with the same pub under its current id.
 * Fail closed: a well-formed id the pack does not carry, or a pub verified
 * permanently closed, is `missing`; a pack read failure is `unavailable`
 * (never treated as an empty city).
 */
export async function lookupUkBasePub(
  requestedId: string,
  closedOsmRefs: ReadonlySet<string> = verifiedClosedOsmRefs(),
): Promise<UkBasePubLookupResult> {
  if (!isUkBaseId(requestedId)) return { status: "missing" };
  const id = await currentUkBaseId(requestedId);
  if (!id) return { status: "unavailable" };
  if (!isUkBaseId(id) || isVerifiedClosedPub(id, closedOsmRefs)) return { status: "missing" };
  if (fullIndex.status === "ready" && !fullIndex.urls.has(id)) return { status: "missing" };
  const manifest = await readManifest();
  if (!manifestIsUsable(manifest)) return { status: "unavailable" };
  try {
    const table = fullIndex.status === "idle" ? await readShardHints(manifest) : null;
    const index = table?.find(id);
    if (table && index != null) {
      const shard = manifest.shards[index]!;
      const pubs = await readShardPubs(shard, manifest.estimateComputedAt, table.checksum(index));
      if (!pubs) return { status: "unavailable" };
      const result = lookupInCell(id, pubs, closedOsmRefs);
      if (result && fullIndex.status === "idle") return result;
    }
    // A missing, stale, unreadable or colliding hint cannot prove absence.
    // Only the complete index can distinguish a miss from a failed read.
    const complete = await ensureFullIndex(manifest);
    if (!complete) return { status: "unavailable" };
    const shardUrl = complete.urls.get(id);
    if (!shardUrl) return { status: "missing" };
    const shard = manifest.shards.find((entry) => entry.url === shardUrl);
    if (!shard) return { status: "unavailable" };
    const pubs = await readShardPubs(shard, manifest.estimateComputedAt);
    if (!pubs) return { status: "unavailable" };
    return lookupInCell(id, pubs, closedOsmRefs) ?? { status: "missing" };
  } catch {
    return { status: "unavailable" };
  }
}

type BatchResult = Map<string, UkBasePubLookupResult>;

function failBatch(ids: Iterable<string>): BatchResult {
  // Subsequent hints must not bypass a pack failure observed by a batch.
  if (fullIndex.status === "idle") fullIndex = { status: "failed" };
  return new Map(Array.from(ids, (id) => [id, { status: "unavailable" }]));
}

/** Only a matching row proves a hit. One uncertain ID sends the batch through the full index. */
async function lookupHintedBatch(
  manifest: BaseManifest,
  resolved: ReadonlyMap<string, string | null>,
): Promise<BatchResult | null> {
  const table = await readShardHints(manifest);
  if (!table || fullIndex.status !== "idle") return null;
  const byCell = new Map<number, Set<string>>();
  for (const id of new Set(resolved.values())) {
    if (!id) return null;
    const index = table.find(id);
    if (index === null) return null;
    const group = byCell.get(index);
    if (group) group.add(id);
    else byCell.set(index, new Set([id]));
  }
  const closed = verifiedClosedOsmRefs();
  const hits: BatchResult = new Map();
  for (const group of groupsOf([...byCell], SHARD_BATCH_SIZE)) {
    const cells = await Promise.all(group.map(([index]) =>
      readShardPubs(manifest.shards[index]!, manifest.estimateComputedAt, table.checksum(index))));
    if (cells.includes(null)) return failBatch(resolved.keys());
    for (const [position, [, remaining]] of group.entries()) {
      const pubs = cells[position]!;
      for (const pub of pubs) {
        if (!remaining.delete(pub.id)) continue;
        hits.set(pub.id, isVerifiedClosedPub(pub.id, closed) ? { status: "missing" } : reviewedHit(pub, pubs, closed));
        if (!remaining.size) break;
      }
    }
  }
  if (fullIndex.status !== "idle") return null;
  const result: BatchResult = new Map();
  for (const [requestedId, id] of resolved) {
    const hit = id && hits.get(id);
    if (!hit) return null;
    result.set(requestedId, hit);
  }
  return result;
}

export async function lookupUkBasePubs(ids: readonly string[]): Promise<BatchResult> {
  if (!ids.length) return new Map();
  const [manifest, aliases] = await Promise.all([readManifest(), loadVenueAliasResolver({ joined: false })]);
  if (!manifestIsUsable(manifest)) return failBatch(ids);
  const resolved = new Map<string, string | null>();
  for (const id of ids) {
    if (!isUkBaseId(id)) resolved.set(id, "");
    else resolved.set(id, aliases.status === "ready" ? aliases.canonical(id) : null);
  }
  if (fullIndex.status === "idle") {
    const hinted = await lookupHintedBatch(manifest, resolved);
    if (hinted) return hinted;
  }
  const complete = await ensureFullIndex(manifest);
  if (!complete) return failBatch(ids);
  const index = complete.urls;
  const shards = new Map(manifest.shards.map((shard) => [shard.url, shard]));
  const needed = new Set([...resolved.values()].flatMap((id) => id && index.has(id) ? [index.get(id)!] : []));
  const bodies = new Map(await Promise.all([...needed].map(async (url) => {
    try { return [url, await readShardPubs(shards.get(url)!, manifest.estimateComputedAt)] as const; }
    catch { return [url, null] as const; }
  })));
  const closedRefs = verifiedClosedOsmRefs();
  const result: BatchResult = new Map();
  resolved.forEach((id, requestedId) => {
    if (id === null) { result.set(requestedId, { status: "unavailable" }); return; }
    const url = id ? index.get(id) : undefined;
    if (!id || !url || isVerifiedClosedPub(id, closedRefs)) { result.set(requestedId, { status: "missing" }); return; }
    const pubs = bodies.get(url);
    if (!pubs) { result.set(requestedId, { status: "unavailable" }); return; }
    result.set(requestedId, lookupInCell(id, pubs, closedRefs) ?? { status: "missing" });
  });
  return result;
}

export function resetUkBaseIndexForTests(fixture: Buffer | null = null): void {
  if (
    process.env.NODE_ENV === "test" ||
    Boolean(process.env.VITEST) ||
    Boolean(process.env.VITEST_WORKER_ID)
  ) {
    shardPubCache.clear();
    fullIndex = { status: "idle" };
    testHints = fixture;
    hints = null;
  }
}
