import type { HarnessCluster, StartHarnessClusterOptions } from "./postgresCluster.mjs";

/** The environment a suite needs to start from the built files. */
export declare function buildMigratedTemplate(): Promise<Record<string, string>>;

export declare function startMigratedCluster(
  options?: Omit<StartHarnessClusterOptions, "template"> & { database?: string },
): Promise<HarnessCluster & { database: string }>;
