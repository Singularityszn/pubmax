export { missingPostgresReason } from "./postgresHost.mjs";

type SqlResult =
  | { ok: true; out: string; raw: string; err: "" }
  | { ok: false; out: string; err: string };

export type RlsSession = {
  appliedForwardMigrations: string[];
  preWaveCatalogSnapshot: string;
  preV1CatalogSnapshot: string;
  preV1HelperOids: Record<string, string>;
  catalogSnapshot(): string;
  port: number;
  dataDir: string;
  restBaseUrl: string;
  serviceRoleKey: string;
  sql(statement: string, options?: { asRole?: string | null; sub?: string | null }): SqlResult;
  sqlFile(path: string): void;
  rest(
    path: string,
    options?: { method?: string; sub?: string | null; headers?: Record<string, string> },
  ): Promise<{ status: number; body: unknown; text: string }>;
  reloadPostgrestSchema(): Promise<void>;
  stop(): Promise<void>;
  rollbackPath: string;
  v1RollbackPath: string;
};

export declare function startRlsSession(): Promise<RlsSession>;
