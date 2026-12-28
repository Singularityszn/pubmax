export const DEFAULT_BUCKET: string;
export const PRUNE_AFTER_WEEKS: number;
export const MAX_RETENTION_WEEKS: number;
export const DUMP_SCHEMAS: string[];
export function pgEnvFromUrl(connectionString: string): Record<string, string>;
export function dumpFileName(date: Date): string;
export function pgDumpArgs(outputFile: string): string[];
export function pruneBackupCopy(input: {
  dir: string;
  bucketRoot: string;
  now: number;
}): { dumps: number; files: number; directories: number };
export function lastCompleteBackupPastMaximum(input: { dir: string; now: number }): string | null;
export function bucketCommitPaths(dir: string, bucket: string): { previousRoot: string; journalFile: string };
export function settleInterruptedCommit(input: {
  dir: string;
  bucketRoot: string;
  versionsFile: string;
  previousRoot: string;
  journalFile: string;
}): "none" | "committed" | "rolled-back";
export function commitBucketSync(input: {
  dir: string;
  bucketRoot: string;
  versionsFile: string;
  previousRoot: string;
  journalFile: string;
  staged: Array<{ stagedFile: string; target: string }>;
  unchanged: string[];
  versions: Record<string, string | null>;
  partialDump: string;
  dumpFile: string;
  stamp: Date;
  rename?: (from: string, to: string) => void;
}): void;
export function isInsideDirectory(candidate: string, directory: string): boolean;
export function listBucketObjects(input: {
  baseUrl: string;
  key: string;
  bucket: string;
  fetchImpl?: typeof fetch;
}): Promise<Array<{ path: string; size: number | null; version: string | null }>>;
export function objectNeedsDownload(input: {
  exists: boolean;
  localSize: number;
  size: number | null;
  version: string | null | undefined;
  recordedVersion: string | null | undefined;
}): boolean;
export function safeObjectPath(root: string, objectPath: string): string;
export function verifyBackupDump(file: string, env: NodeJS.ProcessEnv): number;
