import fs from "node:fs";

// Held from before traceInputs.mjs wraps them.
const { lstatSync, readdirSync } = fs;

/** A file's identity and times, a directory's names, or "absent". ctime moves on every write, even one that restores mtime. */
export function fileState(file) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return "absent";
  if (stat.isDirectory()) return `dir:${readdirSync(file).sort().join("\n")}`;
  return `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}
