import type { TestProject } from "vitest/node";
import { buildMigratedTemplate } from "../../scripts/rls/migratedDatabase.mjs";
import { postgresSkipReason } from "../../scripts/rls/postgresHost.mjs";

export default async function preparePostgres(project: TestProject) {
  if (process.env.PUBMAX_PG_TEMPLATE || postgresSkipReason()) return;
  Object.assign(project.config.env, await buildMigratedTemplate());
}
