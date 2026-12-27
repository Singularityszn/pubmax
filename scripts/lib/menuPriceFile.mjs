import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function readLatest(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Both chains write the same file. A broken or changed input must never become an empty baseline.
export function readMenuPrices(directory) {
  const latest = join(directory, "latest.json");
  const input = readLatest(latest);
  const payload = input === null ? [] : JSON.parse(input);
  const updates = Array.isArray(payload) ? payload : payload?.updates;
  if (!Array.isArray(updates)) throw new Error(`Invalid drink price updates in ${latest}`);
  return { latest, input, updates };
}

function replaceFile(path, contents) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, contents, { flag: "wx" });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function writeMenuPrices(directory, previous, updates) {
  if (JSON.stringify(updates) === JSON.stringify(previous.updates)) return;
  mkdirSync(directory, { recursive: true });
  const generatedAt = new Date().toISOString();
  const stamp = generatedAt.slice(0, 10).replace(/-/g, "");
  const contents = `${JSON.stringify({ version: 1, generatedAt, updates }, null, 2)}\n`;
  if (readLatest(previous.latest) !== previous.input) {
    throw new Error("Shared drink prices changed during this run. Repeat the merge with the latest file.");
  }
  replaceFile(join(directory, `prices_${stamp}.json`), contents);
  replaceFile(previous.latest, contents);
}
