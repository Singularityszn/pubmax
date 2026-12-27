/**
 * The database production holds today: the Supabase stand-in
 * (`session-fixture.sql`), then EVERY forward migration in production order.
 *
 * `npm run test:rls` replays them once, keeps that cluster's files, and hands
 * each suite its own copy through PUBMAX_PG_TEMPLATE. A suite run on its own
 * has no template and replays them itself, so both paths test the same schema.
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { startHarnessCluster } from "./postgresCluster.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, "session-fixture.sql");
const MIGRATIONS = join(HERE, "../../supabase/migrations");
const TEMPLATE_ENV = "PUBMAX_PG_TEMPLATE";
const MIGRATED_DATABASE = "pubmax_migrated";

function psql(cluster, database, args) {
  execFileSync(
    cluster.psql,
    [
      "-h", "127.0.0.1", "-p", String(cluster.port), "-U", "postgres",
      "-d", database, "-v", "ON_ERROR_STOP=1", "-q", ...args,
    ],
    { stdio: "pipe", maxBuffer: 64 * 1024 * 1024 },
  );
}

/** One connection for the whole history. DISCARD ALL starts each file as a new session would. */
function replayMigrations(cluster) {
  psql(cluster, "postgres", ["-c", `create database ${MIGRATED_DATABASE}`]);
  const files = readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => join(MIGRATIONS, name));
  psql(cluster, MIGRATED_DATABASE, [FIXTURE, ...files].flatMap((file) => ["-f", file, "-c", "discard all"]));
}

/** Builds the files every suite copies. The caller's exit removes them. */
export async function buildMigratedTemplate() {
  const cluster = await startHarnessCluster({ label: "template" });
  try {
    replayMigrations(cluster);
    return { [TEMPLATE_ENV]: cluster.freeze() };
  } catch (error) {
    cluster.stop();
    throw error;
  }
}

/** A cluster of the suite's own that already holds every migration. */
export async function startMigratedCluster({ label, maxConnections, database = MIGRATED_DATABASE } = {}) {
  const template = process.env[TEMPLATE_ENV];
  const cluster = await startHarnessCluster({ label, maxConnections, template });
  try {
    if (!template) replayMigrations(cluster);
    if (database !== MIGRATED_DATABASE) {
      psql(cluster, "postgres", ["-c", `alter database ${MIGRATED_DATABASE} rename to ${database}`]);
    }
    return { ...cluster, database };
  } catch (error) {
    cluster.stop();
    throw error;
  }
}
