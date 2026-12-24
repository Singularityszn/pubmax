import "server-only";

import { promises as fs } from "fs";
import path from "path";

import { bboxIntersects, type MapBounds, type ShardEntry } from "@/lib/slimShards";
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
const shardIdCache = new Map<string, string[]>();
const shardPubCache = new Map<string, UkBasePub[]>();
/** id → shard url, built once every shard has loaded successfully. */
let idToShardUrl: Map<string, string> | null = null;
let idToShardPending: Promise<Map<string, string> | null> | null = null;

function publicDataPath(publicPath: string): string {
  return path.join(/* turbopackIgnore: true */ process.cwd(), "public", publicPath.replace(/^\//, ""));
}

async function readManifest() {
  try {
    return parseUkBaseManifest(
      JSON.parse(
        await fs.readFile(
          /* turbopackIgnore: true */ publicDataPath(UK_BASE_MANIFEST_PATH),
          "utf8",
        ),
      ),
    );
  } catch {
    return null;
  }
}

function manifestIsUsable(
  manifest: ReturnType<typeof parseUkBaseManifest>,
): manifest is NonNullable<ReturnType<typeof parseUkBaseManifest>> {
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

async function readShardPubs(shard: ShardEntry, estimateComputedAt: string | undefined): Promise<UkBasePub[] | null> {
  const cachedPubs = shardPubCache.get(shard.url);
  if (cachedPubs) return cachedPubs;
  const body: unknown = JSON.parse(
    await fs.readFile(
      /* turbopackIgnore: true */ publicDataPath(shard.url),
      "utf8",
    ),
  );
  const pubs = parseUkBaseShardForEntry(body, shard, estimateComputedAt);
  if (!pubs) return null;
  shardPubCache.set(shard.url, pubs);
  shardIdCache.set(
    shard.url,
    pubs.map((pub) => pub.id),
  );
  return pubs;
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

async function readShardIds(shard: ShardEntry, estimateComputedAt: string | undefined): Promise<string[] | null> {
  const cachedIds = shardIdCache.get(shard.url);
  if (cachedIds) return cachedIds;
  const pubs = await readShardPubs(shard, estimateComputedAt);
  return pubs ? pubs.map((pub) => pub.id) : null;
}

async function buildIdToShardUrl(): Promise<Map<string, string> | null> {
  const manifest = await readManifest();
  if (!manifestIsUsable(manifest)) return null;
  const uncached = manifest.shards.filter((shard) => !shardIdCache.has(shard.url));
  const shardBatchSize = 8;
  // Bound the reads. A failed shard stays uncached so the next request can retry it.
  for (let offset = 0; offset < uncached.length; offset += shardBatchSize) {
    await Promise.allSettled(uncached.slice(offset, offset + shardBatchSize).map((shard) => readShardIds(shard, manifest.estimateComputedAt)));
  }
  const index = new Map<string, string>();
  let expectedCount = 0;
  for (const shard of manifest.shards) {
    const ids = shardIdCache.get(shard.url);
    if (!ids) return null;
    expectedCount += shard.count;
    for (const id of ids) index.set(id, shard.url);
  }
  if (index.size !== expectedCount) return null;
  idToShardUrl = index;
  return idToShardUrl;
}

async function ensureIdToShardUrl(): Promise<Map<string, string> | null> {
  if (idToShardUrl) return idToShardUrl;
  if (!idToShardPending) idToShardPending = buildIdToShardUrl().finally(() => { idToShardPending = null; });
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
  const map = await ensureIdToShardUrl();
  if (!map) return { status: "unavailable" };
  const shardUrl = map.get(id);
  if (!shardUrl) return { status: "missing" };
  const manifest = await readManifest();
  if (!manifestIsUsable(manifest)) return { status: "unavailable" };
  const shard = manifest.shards.find((entry) => entry.url === shardUrl);
  if (!shard) return { status: "unavailable" };
  try {
    const pubs = await readShardPubs(shard, manifest.estimateComputedAt);
    if (!pubs) return { status: "unavailable" };
    const hit = pubs.find((row) => row.id === id);
    const pub = hit && resolveReviewedPin(hit, pubs, closedOsmRefs);
    return pub ? { status: "ready", pub } : { status: "missing" };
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
    const hit = pubs.find((row) => row.id === id);
    const pub = hit && resolveReviewedPin(hit, pubs, closedRefs);
    result.set(requestedId, pub ? { status: "ready", pub } : { status: "missing" });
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
    shardIdCache.clear();
    shardPubCache.clear();
    idToShardUrl = null;
    idToShardPending = null;
  }
}
