import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

import { PERF_AB_BREACH_FILE, PERF_AB_REPORT_FILE } from "../../lib/performanceAbFiles.mjs";
import { restoreCommittedBundledData, trackedBundledDataIsClean, untrackedBundledData } from "../lib/committedBundledDataPaths.mjs";
import { outputTail } from "./command-output.mjs";
import { performanceBrowserArgs } from "./performance-browser-command.mjs";
import { reservePorts } from "./reserve-ports.mjs";
import { removeSupabaseProjectLeftovers } from "./supabase-project-cleanup.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const mode = process.argv[2] ?? "plan";
// CI gives each phase its own Supabase job so none is the long pole:
// "--plan-production" is the production phase alone and "--plan-onboarding" is
// the next dev onboarding phase, which needs no production build.
const modes = new Set(["plan", "--plan-production", "--plan-onboarding", "--shortlist", "--perf-budget", "--perf-gate-z", "--perf-setup-check", "--cwv-record", "--cwv-sweep", "--social-open", "--reliability"]);
// "--plan-production --shard=1/2" runs one share of the production phase. Each
// share has its own Supabase and its own build.
const shard = process.argv[3];
if (process.argv.length > 4 || !modes.has(mode)
  || (shard !== undefined && (mode !== "--plan-production" || !/^--shard=[1-9]\d*\/[1-9]\d*$/.test(shard)))) {
  throw new Error("Unknown disposable browser run mode.");
}
const shortlistOnly = mode === "--shortlist";
const planJourneys = mode === "plan" || mode === "--plan-production";
const onboardingJourneys = mode === "plan" || mode === "--plan-onboarding";
// These modes serve next dev or no app at all. Every other mode serves a production build.
const productionBuild = !["--plan-onboarding", "--social-open", "--perf-setup-check"].includes(mode);
const dockerHost = process.env.DOCKER_HOST;
if (!dockerHost?.startsWith("unix://") || !isAbsolute(dockerHost.slice(7)) || !existsSync(dockerHost.slice(7))
  || ["DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"].some((key) => process.env[key]?.trim())) {
  throw new Error("Set DOCKER_HOST to the configured local Docker socket, without context or TLS overrides.");
}
const processGroups = new Set();
let interrupted = false;
async function command(program, args, { capture = false, env = process.env, cleanup = false } = {}) {
  if (interrupted && !cleanup) throw new Error("Disposable Plan auth interrupted.");
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd: ROOT, env, detached: true, stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
    if (child.pid) processGroups.add(child.pid);
    let output = "";
    const tail = outputTail();
    if (capture) {
      child.stdout.on("data", (chunk) => {
        output += chunk.subarray(0, Math.max(0, 1024 * 1024 - Buffer.byteLength(output))).toString("utf8");
        tail.append(chunk);
      });
      child.stderr.on("data", (chunk) => tail.append(chunk));
    }
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (interrupted && !cleanup) reject(new Error("Disposable Plan auth interrupted."));
      else if (code === 0) resolve(output);
      else reject(new Error(`${program} ${args[0]} failed (${signal ?? code}).${capture ? `\n${tail}` : ""}`));
    });
  });
}

function configure(source, section, key, value) {
  const heading = `[${section}]`;
  const begin = source.indexOf(heading);
  if (begin < 0) throw new Error(`Supabase init omitted ${heading}.`);
  const next = source.indexOf("\n[", begin + heading.length);
  const end = next < 0 ? source.length : next;
  const block = source.slice(begin, end);
  const pattern = new RegExp(`^${key} = .*`, "m");
  if (!pattern.test(block)) throw new Error(`Supabase init omitted ${section}.${key}.`);
  return source.slice(0, begin) + block.replace(pattern, `${key} = ${value}`) + source.slice(end);
}

function signalGroup(pid, signal) {
  try { process.kill(-pid, signal); }
  catch (error) { if (error.code !== "ESRCH") throw error; }
}

async function stopProcessGroups() {
  for (const pid of processGroups) signalGroup(pid, "SIGTERM");
  for (let attempt = 0; attempt < 50; attempt += 1) {
    for (const pid of processGroups) {
      try { process.kill(-pid, 0); }
      catch (error) { if (error.code === "ESRCH") processGroups.delete(pid); else throw error; }
    }
    if (!processGroups.size) return;
    if (attempt === 20) for (const pid of processGroups) signalGroup(pid, "SIGKILL");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Owned child processes remain. Build output was preserved.");
}

const interrupt = () => {
  interrupted = true;
  process.exitCode = 130;
  for (const pid of processGroups) signalGroup(pid, "SIGTERM");
};

function isolatedPlaywrightEnv() {
  const env = {};
  for (const key of ["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "USER", "LOGNAME", "LANG", "LC_ALL", "SHELL", "PLAYWRIGHT_BROWSERS_PATH", "UI_UX_BROWSER_CHANNEL", "PW_SHORTLIST_EVIDENCE", "PW_RELIABILITY_EVIDENCE", "CI", "BUDGET_BASE_BRANCH", "PUBMAX_PERF_AB_JOB_STARTED_MS", "PUBMAX_PERF_AB_JOB_WALL_MS", "PUBMAX_CWV_RUNS", "PUBMAX_CWV_DEVICES"]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  for (const name of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    const path = join(ROOT, name);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
      if (match) env[match[1]] = "";
    }
  }
  if (process.env.PUBMAX_CWV_LEGACY_MAP_INIT !== undefined) {
    env.PUBMAX_CWV_LEGACY_MAP_INIT = process.env.PUBMAX_CWV_LEGACY_MAP_INIT;
  }
  return env;
}

/**
 * Builds the data that `next build` bundles, with the environment the browser server is
 * built with. It reads nothing from Supabase, so it runs while Supabase starts.
 */
async function buildInputs() {
  const env = isolatedPlaywrightEnv();
  const server = JSON.parse(await command(process.execPath, ["--import", "tsx", "scripts/print-e2e-server-env.ts"], {
    capture: true, env: { ...env, PUBMAX_E2E_KEYLESS: "1" },
  }));
  await command("npm", ["run", "build:inputs"], { env: { ...env, ...server } });
}

function writeSupabaseConfig(configPath, workdir, projectId, settings) {
  if (existsSync(configPath)) {
    let config = readFileSync(configPath, "utf8").replace(/^project_id = .*$/m, `project_id = "${projectId}"`);
    for (const [section, key, value] of settings) config = configure(config, section, key, value);
    writeFileSync(configPath, config);
  } else {
    const config = { project_id: projectId };
    for (const [section, key, value] of settings) {
      let block = config;
      for (const name of section.split(".")) block = (block[name] ??= {});
      block[key] = typeof value === "string" ? JSON.parse(value) : value;
    }
    writeFileSync(join(workdir, "supabase/config.jsonc"), JSON.stringify(config, null, 2));
  }
}

async function copyCommittedMigrations(workdir) {
  const admittedMigrations = new Set();
  const migrationTree = await command("git", ["ls-tree", "-rz", "HEAD", "--", "supabase/migrations"], { capture: true });
  for (const entry of migrationTree.split("\0").filter(Boolean)) {
    const match = /^100644 blob ([a-f0-9]{40})\tsupabase\/migrations\/([0-9]{14}_[a-z0-9_]+\.sql)$/.exec(entry);
    if (!match) continue;
    const bytes = readFileSync(join(ROOT, "supabase/migrations", match[2]));
    const blob = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    if (blob !== match[1]) throw new Error("Disposable migration inventory differs from its committed source.");
    admittedMigrations.add(match[2]);
  }
  if (!admittedMigrations.size) throw new Error("Disposable committed migration inventory is empty.");
  const localNames = readdirSync(join(ROOT, "supabase/migrations")).filter((name) => name.endsWith(".sql"));
  if (localNames.length !== admittedMigrations.size || localNames.some((name) => !admittedMigrations.has(name))) {
    throw new Error("Disposable migration inventory differs from its committed source.");
  }
  cpSync(join(ROOT, "supabase/migrations"), join(workdir, "supabase/migrations"), { recursive: true });
}

async function runDisposableProject(shortlistProject) {
  const projectId = `pubmax-auth-${randomBytes(6).toString("hex")}`;
  const outsideRepo = /^--(?:perf-|cwv-|(?:reliability|plan-onboarding)$)/.test(mode);
  const workdir = mkdtempSync(join(outsideRepo ? tmpdir() : ROOT, ".plan-auth-"));
  // A CI job that restored the build cache of main names the directory that the cache was saved
  // from (.github/actions/pubmax-browser-build-cache).
  const dist = (process.env.CI && process.env.PW_NEXT_DIST_DIR) || `.next-${projectId}`;
  // A production build starts email sign-in on pubmaxxing.com and its CSP keeps
  // the browser off a local GoTrue, so the emailed-link journey runs on next dev.
  const devDist = `.next-${projectId}-dev`;
  let started = false;
  let reservation;
  const untrackedBefore = untrackedBundledData(ROOT);
  if (productionBuild && (!untrackedBefore || !trackedBundledDataIsClean(ROOT))) {
    throw new Error("public/data has changes, or Git cannot read it. This run rebuilds and restores it.");
  }
  try {
    await command("docker", ["info"], { capture: true });
    await command("supabase", ["init", "--workdir", workdir], { capture: true });
    const configPath = join(workdir, "supabase/config.toml");

    reservation = await reservePorts(6);
    const [devPort, mailPort, apiPort, dbPort, shadowPort, webPort] = reservation.ports;
    const devOrigin = `http://localhost:${devPort}`;
    const settings = [
      ["api", "port", apiPort],
      ["db", "port", dbPort],
      ["db", "shadow_port", shadowPort],
      ["db", "major_version", 17],
      ["db.seed", "enabled", false],
      ["studio", "enabled", false],
      ["local_smtp", "enabled", true],
      ["local_smtp", "port", mailPort],
      ["auth", "site_url", JSON.stringify(devOrigin)],
      ["auth", "additional_redirect_urls", JSON.stringify([`${devOrigin}/**`])],
      // Plan journeys pin the page clock up to a day ahead to the next London
      // evening. A one-hour token would read as expired there and sign them out.
      ["auth", "jwt_expiry", 172_800],
      ["realtime", "enabled", true],
      ["storage", "enabled", false],
      ["edge_runtime", "enabled", false],
      ["analytics", "enabled", false],
    ];
    writeSupabaseConfig(configPath, workdir, projectId, settings);
    await copyCommittedMigrations(workdir);
    await reservation.release();
    const inputs = productionBuild ? buildInputs() : null;
    // A failure is thrown at the await below. Supabase may fail first.
    inputs?.catch(() => {});
    started = true;
    await command("supabase", ["start", "--output-format", "stream-json", "--workdir", workdir, "--exclude", "realtime,storage-api,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor"], { capture: true });
    await command("supabase", ["migration", "up", "--local", "--workdir", workdir], { capture: true });
    const status = JSON.parse(await command("supabase", ["status", "--workdir", workdir, "--output-format", "json", "--output", "json"], { capture: true }));
    const url = new URL(status.API_URL);
    if (url.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(url.hostname) ||
        !status.ANON_KEY || !status.SERVICE_ROLE_KEY) throw new Error("Disposable Supabase status is incomplete.");
    url.hostname = "127.0.0.1";
    await inputs;
    const env = isolatedPlaywrightEnv();
    Object.assign(env, {
      NODE_OPTIONS: planJourneys || shortlistOnly ? "--max-old-space-size=4096" : (process.env.NODE_OPTIONS ?? "--max-old-space-size=6144"),
      ANTHROPIC_API_KEY: "", ELEVENLABS_API_KEY: "", AI_GATEWAY_API_KEY: "", VERCEL_OIDC_TOKEN: "",
      PW_DISPOSABLE_PLAN_DB: "1", PW_DISPOSABLE_PLAN_AUTH: "1",
      PW_DISPOSABLE_PLAN_SIGNING_SECRET: randomBytes(32).toString("base64url"),
      PW_DISPOSABLE_SUPABASE_URL: url.origin,
      PW_DISPOSABLE_PUBLISHABLE_KEY: status.ANON_KEY,
      PW_DISPOSABLE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
      NEXT_PUBLIC_SUPABASE_URL: url.origin,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: status.ANON_KEY,
      PW_PORT: String(webPort), PW_SKIP_WEBSERVER: "0",
      PW_SKIP_KEYLESS_WEBSERVER: "1", PUBMAX_E2E_LOGIN: "0",
      PW_NEXT_DIST_DIR: dist, PUBMAX_TRACKED_OUTPUTS: "public/data",
      PUBMAX_BUILD_INPUTS_READY: productionBuild ? "1" : "",
    });
    const playwright = (specs, grep, overrides) => command(process.execPath, [
      join(ROOT, "node_modules/@playwright/test/cli.js"),
      "test", ...specs, "--grep", grep,
      "--project=chromium", "--workers=1", planJourneys || onboardingJourneys ? "--trace=retain-on-failure" : "--trace=off",
    ], { env: { ...env, ...overrides } });
    if (mode === "--reliability") {
      await command(process.execPath, [
        join(ROOT, "node_modules/@playwright/test/cli.js"), "test", "--config=playwright.reliability.config.ts",
      ], { env });
    } else if (shortlistProject !== null) {
      await command(process.execPath, [
        join(ROOT, "node_modules/@playwright/test/cli.js"), "test", "e2e/plan-shortlist-journey-disposable.spec.ts",
        `--project=${shortlistProject}`, `--output=test-results/${shortlistProject}`, "--workers=1", "--trace=off",
      ], { env: { ...env, PW_DISPOSABLE_PLAN_SHORTLIST: "1" } });
    } else if (mode === "--perf-budget" || mode === "--perf-gate-z") {
      const compare = mode === "--perf-budget" && Number(env.PUBMAX_PERF_AB_JOB_WALL_MS) > 0;
      if (compare) {
        for (const file of [PERF_AB_BREACH_FILE, PERF_AB_REPORT_FILE]) rmSync(join(ROOT, file), { force: true });
      }
      try {
        await command(process.execPath, [join(ROOT, "node_modules/@playwright/test/cli.js"), ...performanceBrowserArgs(mode)], {
          env: { ...env, PUBMAX_PERF_BUDGET: "1", PUBMAX_GATE_Z_PERF: mode === "--perf-gate-z" ? "1" : "" },
        });
      } catch (error) {
        // The branch build and its Auth server belong to this project and disappear in finally.
        if (compare && !interrupted && existsSync(join(ROOT, PERF_AB_BREACH_FILE))) {
          try {
            await command(process.execPath, [join(ROOT, "scripts/perf-ab.mjs")], { env: { ...env, PUBMAX_BUILD_INPUTS_READY: "" } });
          } catch (comparisonError) {
            console.error("[perf-ab]", comparisonError.message);
          }
        }
        throw error;
      }
    } else if (mode === "--social-open") {
      await playwright(["e2e/social-open.spec.ts"], "social open dress rehearsal", {
        PW_SOCIAL_OPEN: "1", PUBMAX_SOCIAL_FRIENDS_LAUNCH: "1",
        PW_PORT: String(devPort), PW_NEXT_DIST_DIR: devDist, PW_DEV_SERVER: "1",
      });
    } else if (mode === "--perf-setup-check") {
      const health = await fetch(new URL("/auth/v1/health", url.origin), { headers: { apikey: status.ANON_KEY } });
      if (!health.ok) throw new Error(`Disposable Auth health check failed (${health.status}).`);
      console.log("Disposable performance Auth and migrations are ready.");
    } else if (mode === "--cwv-record" || mode === "--cwv-sweep") {
      await command(process.execPath, [join(ROOT, "node_modules/@playwright/test/cli.js"), "test", "e2e/cwv-baseline.spec.ts", "--project=chromium-cwv", "--workers=1", "--trace=off"], {
        env: { ...env, ...(mode === "--cwv-record" ? { PUBMAX_CWV_RECORD: "1" } : { PUBMAX_CWV_SWEEP: "1" }) },
      });
    } else if (planJourneys) {
      await playwright([
        "e2e/plan-capability-recovery.spec.ts",
        "e2e/plan-invite-disposable.spec.ts",
        "e2e/a11y-plan-disposable.spec.ts",
        "e2e/plan-round-bridge.spec.ts",
        "e2e/ui-empty-states-fit.spec.ts",
        "e2e/v1-night-extras.spec.ts",
        "e2e/pal-plan-keeps-draft.spec.ts",
        "e2e/plan-night-receipt.spec.ts",
        "e2e/mobile-plan-recap.spec.ts",
        "e2e/plan-join-reveal-disposable.spec.ts",
        "e2e/plan-invite.spec.ts",
        "e2e/plan-invite-surface.spec.ts",
        "e2e/mobile-invite-map-prompt.spec.ts",
        "e2e/plan-privacy-boundary.spec.ts",
        "e2e/plan-privacy-member.spec.ts",
        "e2e/plan-public-preview-cache.spec.ts",
        "e2e/plan-route-editor-integrity.spec.ts",
        "e2e/mobile-plan-flow.spec.ts",
        "e2e/pal-plan-send.spec.ts",
        "e2e/plan-loop.spec.ts",
        "e2e/plan-route-map.spec.ts",
        "e2e/map-crawl-spa-handoff.spec.ts",
        "e2e/plan-selected-drink-journey.spec.ts",
        "e2e/plan-route-result.spec.ts",
        "e2e/mobile-price-plan-guest.spec.ts",
        "e2e/invite-price-grounding.spec.ts",
        "e2e/plan-shortlist-journey-disposable.spec.ts",
        "--output=test-results/plan-auth/production",
        ...(shard ? [shard] : []),
      ], "Plan capability recovery|invite loop|axe: a shared Plan|@disposable-plan-auth|Night Receipt|completed Plan recap|share and join:|M01:|M02:|anonymous plan surfaces|host and joined guest|anonymous anchored Plan|the worker refuses legacy Plan HTML", {});
    }
    if (onboardingJourneys) {
      await playwright(["e2e/log-intent-composer.spec.ts", "e2e/plan-account-boundary.spec.ts", "e2e/pal-qa-isolation.spec.ts", "--output=test-results/plan-auth/onboarding"], "new phone account|@disposable-plan-auth", {
        PW_PORT: String(devPort), PW_NEXT_DIST_DIR: devDist, PW_DEV_SERVER: "1",
        PW_DISPOSABLE_MAIL_URL: `http://127.0.0.1:${mailPort}`,
      });
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Disposable Plan auth failed.");
    process.exitCode = interrupted ? 130 : 1;
  } finally {
    await reservation?.release();
    let groupsStopped = false;
    let backendStopped = !started;
    try { await stopProcessGroups(); groupsStopped = true; }
    catch (error) { console.error(error.message); process.exitCode = 1; }
    if (started && groupsStopped) {
      const cleanup = (program, args) => command(program, args, { capture: true, cleanup: true });
      try { await cleanup("supabase", ["stop", "--no-backup", "--workdir", workdir]); }
      catch { console.error(`supabase stop failed for ${projectId}. Removing its Docker resources by name.`); }
      try {
        const remaining = await removeSupabaseProjectLeftovers(projectId, cleanup);
        backendStopped = remaining.length === 0;
        if (!backendStopped) console.error(`Docker still holds ${remaining.join(", ")}.`);
      } catch (error) { console.error(error.message); }
      if (!backendStopped) {
        console.error(`Could not remove owned project ${projectId}. Preserve ${workdir} for recovery.`);
        process.exitCode = 1;
      }
    }
    if (groupsStopped) {
      await stopProcessGroups();
      if (productionBuild && !restoreCommittedBundledData(ROOT, { untrackedBefore, allowNewUntracked: true })) {
        console.error("Could not restore public/data from HEAD.");
        process.exitCode = 1;
      }
      rmSync(join(ROOT, dist), { recursive: true, force: true });
      rmSync(join(ROOT, devDist), { recursive: true, force: true });
      if (backendStopped) rmSync(workdir, { recursive: true, force: true });
    }
  }
}

process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);
try {
  // Each browser needs its own durable Plan creation rate limit.
  for (const project of shortlistOnly ? ["webkit-shortlist", "chromium-shortlist"] : [null]) {
    if (interrupted || process.exitCode) break;
    await runDisposableProject(project);
  }
} finally {
  process.off("SIGINT", interrupt);
  process.off("SIGTERM", interrupt);
}
