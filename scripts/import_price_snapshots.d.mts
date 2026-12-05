export type SnapshotRecord = {
  sourceFile: string;
  kind: "drink" | "food";
  snapshotDate: string;
  generatedAt: string | null;
  envelope: Record<string, unknown>;
  rows: Record<string, unknown>[];
};

export function snapshotRecord(sourceFile: string, text: string): SnapshotRecord;
export function snapshotImportSql(records: readonly SnapshotRecord[]): string;
export function connectionEnvironment(dbUrl: string, inherited?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
