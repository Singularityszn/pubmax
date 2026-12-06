export const RECOVERY_KEEP_WEEKS: number;
export const PART_BYTES: number;
export const BACKUP_ROOT: string;
export function backupTimestamp(date: Date): string;
export function keptBackups(existing: string[], current: string): string[];
export function writeParts(input: {
  sourceFile: string;
  destDir: string;
  baseName: string;
  partBytes?: number;
}): string[];
