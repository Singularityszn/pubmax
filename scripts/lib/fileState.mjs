import fs from "node:fs";

// Held from before traceInputs.mjs wraps them.
const { statSync, readdirSync } = fs;

/** A file's identity and times, a directory's names, or "absent". ctime moves on every write, even one that restores mtime. */
export function fileState(file) {
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat) return "absent";
  if (stat.isDirectory()) return `dir:${readdirSync(file).sort().join("\n")}`;
  return `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}
