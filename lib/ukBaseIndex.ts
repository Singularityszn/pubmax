import "server-only";

import { promises as fs } from "fs";
import { crc32 } from "node:zlib";
import path from "path";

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
import { lookupCanonicalVenueId } from "@/lib/venueAliases";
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

let cached: UkBaseIdIndexResult | null = null;
type Cell = { pubs: UkBasePub[]; checksum: number };
const shardPubCache = new Map<string, Promise<Cell | null>>();
/** id → shard url, built once every shard has loaded successfully. */
let idToShardUrl: Map<string, string> | null = null;
let idToShardPending: Promise<Map<string, string> | null> | null = null;
let fullIndexRequested = false;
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
  const closed = verifiedClosedOsmRefs();
  const pubs: UkBasePub[] = [];
  for (const shard of manifest.shards) {
    if (!bboxIntersects(shard.bbox, bounds)) continue;
    const rows = await readShardPubs(shard, manifest.estimateComputedAt);
    if (!rows) throw new Error("UK pub data unavailable");
    for (const pub of withoutReviewedDuplicates(rows)) {
      if (pub.lat >= bounds.south && pub.lat <= bounds.north && pub.lng >= bounds.west &&
          pub.lng <= bounds.east && !isVerifiedClosedPub(pub.id, closed)) pubs.push(pub);
    }
  }
  return pubs;
}

async function buildIdToShardUrl(knownManifest?: BaseManifest): Promise<Map<string, string> | null> {
  const manifest = knownManifest ?? await readManifest();
  if (!manifestIsUsable(manifest)) return null;
  const shardBatchSize = 8;
  const index = new Map<string, string>();
  let expectedCount = 0;
  for (let offset = 0; offset < manifest.shards.length; offset += shardBatchSize) {
    const batch = manifest.shards.slice(offset, offset + shardBatchSize);
    const cells = await Promise.all(batch.map((shard) => readShardPubs(shard, manifest.estimateComputedAt)));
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
  if (index.size !== expectedCount) return null;
  idToShardUrl = index;
  return idToShardUrl;
}

async function ensureIdToShardUrl(manifest?: BaseManifest): Promise<Map<string, string> | null> {
  if (idToShardUrl) return idToShardUrl;
  if (!idToShardPending) {
    // A hint must never bypass a known pack failure, including duplicate IDs.
    fullIndexRequested = true;
    hints = null;
    idToShardPending = buildIdToShardUrl(manifest).finally(() => { idToShardPending = null; });
  }
  return idToShardPending;
}

export async function getUkBaseIdIndex(): Promise<UkBaseIdIndexResult> {
  if (cached) return cached;
  const map = await ensureIdToShardUrl();
  if (!map) return { status: "unavailable" };
  cached = { status: "ready", ids: new Set(map.keys()) };
  return cached;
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

async function shardHint(manifest: BaseManifest, id: string) {
  if (fullIndexRequested) return null;
  if (hints?.manifest !== manifest.text) {
    const file = path.join(/* turbopackIgnore: true */ process.cwd(), UK_BASE_SHARD_HINTS_FILE);
    const load = fs.readFile(/* turbopackIgnore: true */ file)
      .then((bytes) => decodeUkBaseShardHints(manifest, bytes))
      .catch(() => null);
    hints = { manifest: manifest.text, load };
  }
  const pending = hints;
  const find = await pending.load;
  if (!find && hints === pending) hints = null;
  return find?.(id) ?? null;
}

function lookupInCell(
  id: string,
  pubs: UkBasePub[],
  closedOsmRefs: ReadonlySet<string>,
): UkBasePubLookupResult | null {
  const hit = pubs.find((row) => row.id === id);
  if (!hit) return null;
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
  if (idToShardUrl && !idToShardUrl.has(id)) return { status: "missing" };
  const manifest = await readManifest();
  if (!manifestIsUsable(manifest)) return { status: "unavailable" };
  try {
    const hint = await shardHint(manifest, id);
    if (hint) {
      const shard = manifest.shards[hint.index]!;
      const pubs = await readShardPubs(shard, manifest.estimateComputedAt, hint.checksum);
      if (!pubs) return { status: "unavailable" };
      const result = lookupInCell(id, pubs, closedOsmRefs);
      if (result && !fullIndexRequested) return result;
    }
    // A missing, stale, unreadable or colliding hint cannot prove absence.
    // Only the complete index can distinguish a miss from a failed read.
    const map = await ensureIdToShardUrl(manifest);
    if (!map) return { status: "unavailable" };
    const shardUrl = map.get(id);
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

export async function lookupUkBasePubs(ids: readonly string[]): Promise<Map<string, UkBasePubLookupResult>> {
  const result = new Map<string, UkBasePubLookupResult>();
  const [index, manifest, resolved] = await Promise.all([
    ensureIdToShardUrl(), readManifest(), Promise.all(ids.map((id) => isUkBaseId(id) ? currentUkBaseId(id) : Promise.resolve(""))),
  ]);
  if (!index || !manifestIsUsable(manifest)) {
    for (const id of ids) result.set(id, { status: "unavailable" });
    return result;
  }
  const shards = new Map(manifest.shards.map((shard) => [shard.url, shard]));
  const needed = new Set(resolved.flatMap((id) => id && index.has(id) ? [index.get(id)!] : []));
  const bodies = new Map(await Promise.all([...needed].map(async (url) => {
    try { return [url, await readShardPubs(shards.get(url)!, manifest.estimateComputedAt)] as const; }
    catch { return [url, null] as const; }
  })));
  const closedRefs = verifiedClosedOsmRefs();
  ids.forEach((requestedId, position) => {
    const id = resolved[position];
    if (id === null) { result.set(requestedId, { status: "unavailable" }); return; }
    const url = id ? index.get(id) : undefined;
    if (!id || !url || isVerifiedClosedPub(id, closedRefs)) { result.set(requestedId, { status: "missing" }); return; }
    const pubs = bodies.get(url);
    if (!pubs) { result.set(requestedId, { status: "unavailable" }); return; }
    result.set(requestedId, lookupInCell(id, pubs, closedRefs) ?? { status: "missing" });
  });
  return result;
}

export function resetUkBaseIndexForTests(): void {
  if (
    process.env.NODE_ENV === "test" ||
    Boolean(process.env.VITEST) ||
    Boolean(process.env.VITEST_WORKER_ID)
  ) {
    cached = null;
    shardPubCache.clear();
    idToShardUrl = null;
    idToShardPending = null;
    fullIndexRequested = false;
    hints = null;
  }
}
