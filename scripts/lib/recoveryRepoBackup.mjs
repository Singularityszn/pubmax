// Rules for the weekly encrypted database backup that
// scripts/backup-to-recovery-repo.mjs pushes to the private recovery repository.
// docs/DR_RUNBOOK.md owns the operating and restore procedures.

import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readSync, writeFileSync } from "node:fs";
import path from "node:path";

export const RECOVERY_KEEP_WEEKS = 8;
// GitHub refuses a file over 100 MB. A part stays well under it.
export const PART_BYTES = 90 * 1024 * 1024;
export const BACKUP_ROOT = "backups/db";

const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/;

export function backupDate(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * The backup dates the new commit holds: today's plus those within eight weeks.
 * A rerun on the same day replaces that day.
 * Names that are not dates are dropped.
 */
export function keptBackupDates(existing, today) {
  const cutoff = new Date(`${today}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - RECOVERY_KEEP_WEEKS * 7);
  const oldest = backupDate(cutoff);
  const older = existing.filter((name) => DATE_DIR.test(name) && name >= oldest && name < today);
  older.sort().reverse();
  return [today, ...older];
}

/**
 * Split `sourceFile` into `<baseName>.partNNN` files of at most `partBytes`
 * in `destDir`, and write SHA256SUMS for the parts and for the whole file.
 */
export function writeParts({ sourceFile, destDir, baseName, partBytes = PART_BYTES }) {
  mkdirSync(destDir, { recursive: true });
  const whole = createHash("sha256");
  const sums = [];
  const parts = [];
  const buffer = Buffer.alloc(Math.min(partBytes, 8 * 1024 * 1024));
  const input = openSync(sourceFile, "r");
  try {
    let done = false;
    while (!done) {
      const name = `${baseName}.part${String(parts.length).padStart(3, "0")}`;
      const partHash = createHash("sha256");
      const chunks = [];
      let size = 0;
      while (size < partBytes) {
        const read = readSync(input, buffer, 0, Math.min(buffer.length, partBytes - size), null);
        if (read === 0) {
          done = true;
          break;
        }
        const chunk = Buffer.from(buffer.subarray(0, read));
        chunks.push(chunk);
        partHash.update(chunk);
        whole.update(chunk);
        size += read;
      }
      if (size === 0 && parts.length > 0) break;
      writeFileSync(path.join(destDir, name), Buffer.concat(chunks));
      parts.push(name);
      sums.push(`${partHash.digest("hex")}  ${name}`);
    }
  } finally {
    closeSync(input);
  }
  sums.push(`${whole.digest("hex")}  ${baseName}`);
  writeFileSync(path.join(destDir, "SHA256SUMS"), `${sums.join("\n")}\n`);
  return parts;
}
