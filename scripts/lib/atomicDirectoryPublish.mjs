import { createHash } from "node:crypto";
import {
  access,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

// A generation folder is published only when it holds exactly the staged
// shards, byte for byte. A restore can leave the folder name with no files in it.
async function holdsGeneration(generationDir, stagedDir, shardFiles) {
  try {
    const entries = await readdir(generationDir);
    if (entries.length !== shardFiles.length) return false;
    for (const file of shardFiles) {
      const [published, staged] = await Promise.all([
        readFile(path.join(generationDir, file)),
        readFile(path.join(stagedDir, file)),
      ]);
      if (!published.equals(staged)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * The URL prefix a staged manifest is allowed to claim. It is a PARAMETER
 * rather than a constant because a second sharded layer publishes through this
 * same function (`public/data/london_venues/`), and a hardcoded path would have
 * meant either a fork of the publisher or a layer that lies about where its own
 * files live. Its default keeps every existing caller unchanged.
 */
const DEFAULT_URL_PREFIX = "/data/uk_base/";

export async function publishStagedDirectory({
  stagedDir,
  targetDir,
  requiredFiles = [],
  manifestBudgetBytes = Number.POSITIVE_INFINITY,
  totalBudgetBytes = Number.POSITIVE_INFINITY,
  urlPrefix = DEFAULT_URL_PREFIX,
}) {
  for (const file of requiredFiles) {
    await access(path.join(stagedDir, file));
  }

  const manifestPath = path.join(stagedDir, "manifest.json");
  const manifestText = await readFile(manifestPath, "utf8");
  const manifest = JSON.parse(manifestText);
  if (!manifest || typeof manifest !== "object" || !Array.isArray(manifest.shards)) {
    throw new Error("Staged manifest is malformed");
  }

  const compactManifest = typeof manifest.urlPrefix === "string";
  if (compactManifest && manifest.urlPrefix !== urlPrefix) {
    throw new Error(`Invalid staged shard URL prefix: ${manifest.urlPrefix}`);
  }
  const shardFiles = manifest.shards.map((shard) => {
    if (compactManifest && Object.hasOwn(shard ?? {}, "url")) {
      throw new Error("Compact staged manifest must not repeat shard URLs");
    }
    const shardId = typeof shard?.id === "string" ? shard.id : "";
    if (
      compactManifest &&
      (!shardId ||
        shardId.includes("/") ||
        shardId.includes("\\") ||
        shardId.includes(".."))
    ) {
      throw new Error(`Invalid staged shard id: ${shardId}`);
    }
    const url = typeof shard?.url === "string" ? shard.url : "";
    const file = compactManifest
      ? `${shardId}.json`
      : url.startsWith(urlPrefix)
        ? url.slice(urlPrefix.length)
        : url;
    if (
      !file ||
      (!compactManifest && file === url) ||
      path.isAbsolute(file) ||
      file.includes("..") ||
      path.dirname(file) !== "."
    ) {
      throw new Error(`Invalid staged shard URL: ${url}`);
    }
    return file;
  });
  if (new Set(shardFiles).size !== shardFiles.length) {
    throw new Error("Staged manifest contains duplicate shard URLs");
  }
  const extraFiles = requiredFiles.filter((file) => file !== "manifest.json" && !shardFiles.includes(file));
  const expectedFiles = new Set(["manifest.json", ...shardFiles, ...extraFiles]);
  const stagedEntries = await readdir(stagedDir, { withFileTypes: true });
  const unexpectedEntry = stagedEntries.find(
    (entry) => !entry.isFile() || !expectedFiles.has(entry.name),
  );
  if (unexpectedEntry) {
    throw new Error(`Unexpected staged entry: ${unexpectedEntry.name}`);
  }

  const hash = createHash("sha256");
  hash.update(manifestText);
  let shardBytes = 0;
  for (const file of [...shardFiles].sort()) {
    const body = await readFile(path.join(stagedDir, file));
    hash.update(file);
    hash.update(body);
    shardBytes += body.byteLength;
  }
  for (const file of [...extraFiles].sort()) {
    hash.update(file);
    hash.update(await readFile(path.join(stagedDir, file)));
  }
  const generation = hash.digest("hex").slice(0, 16);
  const packRoot = path.join(targetDir, "packs");
  const generationDir = path.join(packRoot, generation);
  const publicPrefix = `${urlPrefix}packs/${generation}/`;
  const nextManifest = compactManifest
    ? { ...manifest, urlPrefix: publicPrefix }
    : {
        ...manifest,
        shards: manifest.shards.map((shard, index) => ({
          ...shard,
          url: `${publicPrefix}${shardFiles[index]}`,
        })),
      };
  if (extraFiles.includes("curated-reviewed-keys.json")) {
    nextManifest.curatedReviewedLookupDigest = createHash("sha256")
      .update(await readFile(path.join(stagedDir, "curated-reviewed-keys.json")))
      .digest("hex");
  }
  const nextManifestText = JSON.stringify(nextManifest);
  const manifestBytes = Buffer.byteLength(nextManifestText);
  const totalBytes = manifestBytes + shardBytes;
  if (manifestBytes >= manifestBudgetBytes) {
    throw new Error(
      `Published manifest is ${manifestBytes} bytes, over the ${manifestBudgetBytes} byte budget`,
    );
  }
  if (totalBytes >= totalBudgetBytes) {
    throw new Error(
      `Published tree is ${totalBytes} bytes, over the ${totalBudgetBytes} byte budget`,
    );
  }

  await mkdir(targetDir, { recursive: true });
  await mkdir(packRoot, { recursive: true });
  const stagedManifestPath = path.join(
    targetDir,
    `.manifest-${process.pid}-${Date.now()}.json`,
  );
  try {
    await writeFile(stagedManifestPath, nextManifestText);
    for (const file of extraFiles) {
      const temporary = path.join(targetDir, `.${file}-${process.pid}-${Date.now()}`);
      try {
        await writeFile(temporary, await readFile(path.join(stagedDir, file)));
        await rename(temporary, path.join(targetDir, file));
      } finally {
        await rm(temporary, { force: true });
      }
      await rm(path.join(stagedDir, file));
    }
    await rm(manifestPath);
    if (await holdsGeneration(generationDir, stagedDir, shardFiles)) {
      await rm(stagedDir, { recursive: true, force: true });
    } else {
      await rm(generationDir, { recursive: true, force: true });
      await rename(stagedDir, generationDir);
    }
    await rename(stagedManifestPath, path.join(targetDir, "manifest.json"));
  } finally {
    await rm(stagedManifestPath, { force: true });
  }

  const rootEntries = await readdir(targetDir, { withFileTypes: true });
  await Promise.all(
    rootEntries
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.endsWith(".json") &&
          entry.name !== "manifest.json" &&
          !extraFiles.includes(entry.name),
      )
      .map((entry) => rm(path.join(targetDir, entry.name), { force: true })),
  );
  const generations = await readdir(packRoot, { withFileTypes: true });
  await Promise.all(
    generations
      .filter(
        (entry) =>
          entry.name !== generation,
      )
      .map((entry) =>
        rm(path.join(packRoot, entry.name), { recursive: true, force: true }),
      ),
  );

  return { generation, manifestBytes, shardBytes, totalBytes };
}
