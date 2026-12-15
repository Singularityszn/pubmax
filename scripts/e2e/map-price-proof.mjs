import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { reservePorts } from "./reserve-ports.mjs";

// Next loads local env files even when the parent supplies a clean environment.
const localEnv = readdirSync(".").find(name => /^\.env(?:\.(development|test|production))?(?:\.local)?$/.test(name));
if (localEnv) throw new Error(`Use a checkout without ${localEnv} for keyless map proof.`);

const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const dirty = execFileSync("git", ["status", "--porcelain"]).length > 0;
const root = resolve("artifacts/map-price");
mkdirSync(root, { recursive: true });
const output = mkdtempSync(join(root, `${sha.slice(0, 12)}${dirty ? "-dirty" : ""}-`));
const report = join(output, "report.json");
const env = {};
for (const key of ["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "LANG", "PLAYWRIGHT_BROWSERS_PATH", "UI_UX_BROWSER_CHANNEL"]) {
  if (process.env[key]) env[key] = process.env[key];
}
if (!env.UI_UX_BROWSER_CHANNEL && !existsSync(chromium.executablePath())) env.UI_UX_BROWSER_CHANNEL = "chrome";

const { ports: [port], release } = await reservePorts(1);
const dist = mkdtempSync(".next-map-price-");
console.log(`Map price proof for ${sha}${dirty ? " with local changes" : ""} in ${output}`);
try {
  await release();
  const run = spawnSync(process.execPath, [
    fileURLToPath(import.meta.resolve("@playwright/test/cli")), "test", "e2e/overview-price-door.spec.ts",
    "--grep", "@map-price-proof\\b", "--project=chromium", "--workers=1", "--trace=on",
    "--reporter=list,json", "--output", output,
  ], {
    stdio: "inherit",
    env: {
      ...env, CI: "1", NEXT_TELEMETRY_DISABLED: "1",
      PW_PORT: String(port), PW_NEXT_DIST_DIR: dist, PW_SKIP_KEYLESS_WEBSERVER: "1",
      PUBMAX_MAP_PRICE_PROOF_SHA: sha, PLAYWRIGHT_JSON_OUTPUT_NAME: report,
    },
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`Map price journeys failed. See ${output}`);
} finally {
  rmSync(dist, { recursive: true, force: true });
}

const { stats } = JSON.parse(readFileSync(report, "utf8"));
if (stats.expected !== 2 || stats.unexpected || stats.skipped || stats.flaky) {
  throw new Error(`Expected exactly two passing journeys. See ${report}`);
}
for (const file of ["price-pending.png", "price-settled.png", "price-read-unavailable.png", "trace.zip"]) {
  const paths = globSync(`*/${file}`, { cwd: output });
  if (paths.length !== (file === "trace.zip" ? 2 : 1) || paths.some(path => !statSync(join(output, path)).size)) {
    throw new Error(`Incomplete map price proof for ${file} in ${output}`);
  }
  for (const path of paths) console.log(join(output, path));
}
