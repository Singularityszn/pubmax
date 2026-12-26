import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";

import { parseUkBaseManifest, parseUkBaseShardForEntry } from "@/lib/ukBasePubs";
import type { ShardEntry } from "@/lib/slimShards";

// SHA-256(manifest + payload) | CRC32 per cell | sorted (48-bit ID fingerprint, 16-bit cell).
// The fingerprint only suggests a cell. A match still needs the full ID in that cell.
const DIGEST_BYTES = 32;
const ENTRY_BYTES = 8;

function digest(manifest: string, payload: Buffer): Buffer {
  return createHash("sha256").update(manifest).update(payload).digest();
}

function fingerprint(id: string): number {
  return createHash("sha256").update(id).digest().readUIntLE(0, 6);
}

/** Validate every published row and reject duplicate IDs before switching generations. */
export function prepareUkBaseShardHints(manifestText: string, cells: string[]) {
  const manifest = parseUkBaseManifest(JSON.parse(manifestText));
  if (!manifest || manifest.shards.length !== cells.length) throw new Error("Invalid UK base manifest");
  const seen = new Set<string>();
  const entries: Array<[number, number]> = [];
  const checksums = Buffer.alloc(cells.length * 4);
  cells.forEach((cell, index) => {
    const shard = manifest.shards[index]!;
    const pubs = parseUkBaseShardForEntry(JSON.parse(cell), shard, manifest.estimateComputedAt);
    if (!pubs) throw new Error(`Invalid UK base shard ${shard.id}`);
    for (const { id } of pubs) {
      if (seen.has(id)) throw new Error(`Duplicate UK base ID ${id}`);
      seen.add(id);
      entries.push([fingerprint(id), index]);
    }
    checksums.writeUInt32LE(crc32(cell), index * 4);
  });
  const table = Buffer.alloc(entries.length * ENTRY_BYTES);
  entries.sort(([a], [b]) => a - b).forEach(([key, index], i) => {
    table.writeUIntLE(key, i * ENTRY_BYTES, 6);
    table.writeUInt16LE(index, i * ENTRY_BYTES + 6);
  });
  const payload = Buffer.concat([checksums, table]);
  return (publishedManifest: string) => Buffer.concat([digest(publishedManifest, payload), payload]);
}

export function decodeUkBaseShardHints(manifest: { text: string; shards: ShardEntry[] }, file: Buffer) {
  const payload = file.subarray(DIGEST_BYTES);
  if (!digest(manifest.text, payload).equals(file.subarray(0, DIGEST_BYTES))) return null;
  const count = manifest.shards.reduce((sum, shard) => sum + shard.count, 0);
  const cells = manifest.shards.length;
  const start = cells * 4;
  if (payload.length !== start + count * ENTRY_BYTES) return null;
  return (id: string) => {
    const key = fingerprint(id);
    let left = 0;
    let right = count - 1;
    while (left <= right) {
      const middle = Math.floor((left + right) / 2);
      const offset = start + middle * ENTRY_BYTES;
      const candidate = payload.readUIntLE(offset, 6);
      if (candidate < key) left = middle + 1;
      else if (candidate > key) right = middle - 1;
      else {
        const index = payload.readUInt16LE(offset + 6);
        if (index >= cells) return null;
        return { index, checksum: payload.readUInt32LE(index * 4) };
      }
    }
    return null;
  };
}
