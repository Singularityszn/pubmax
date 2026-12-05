#!/usr/bin/env node
// The weekly database backup: a pg_dump, encrypted with age to the public keys
// in scripts/backup-recipients.txt, pushed to the private recovery repository
// under backups/db/<date>/. Each push is one new commit on its own branch
// holding only the newest eight backups, so the repository does not grow
// without limit. The plaintext dump exists only in a temporary directory and
// is deleted on exit. .github/workflows/db-backup.yml runs it every week.
// Restore steps: docs/DR_RUNBOOK.md section 2.
//
// Environment:
//   PUBMAX_BACKUP_DB_URL     postgres:// URL. Password-free with cli-read-only.
//   PUBMAX_BACKUP_DB_AUTH    password or cli-read-only (default password).
//   SUPABASE_URL, SUPABASE_ACCESS_TOKEN   cli-read-only only.
//   RECOVERY_REPO_REMOTE     git remote of the recovery repository.
//   RECOVERY_REPO_BRANCH     optional, default db-backups.
//   PUBMAX_BACKUP_RECIPIENTS optional age recipients file.
// `--dry-run` prints the plan and touches nothing.

import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { cliLoginConfig, cliReadOnlyPgEnv, pgDumpArgs, pgEnvFromUrl } from "./lib/offPlatformBackup.mjs";
import { BACKUP_ROOT, backupDate, keptBackupDates, writeParts } from "./lib/recoveryRepoBackup.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dryRun = process.argv.includes("--dry-run");
const POOLER_CONNECT_RETRY_MS = [1_000, 2_000, 4_000, 8_000];
const SECRET_NAMES = ["PUBMAX_BACKUP_DB_URL", "SUPABASE_ACCESS_TOKEN", "SUPABASE_SERVICE_ROLE_KEY", "PGPASSWORD"];
const env = process.env;

function requireEnv(name) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

function childEnv() {
  const copy = { ...env };
  for (const name of SECRET_NAMES) delete copy[name];
  return copy;
}

function git(args, options = {}) {
  return execFileSync("git", args, { encoding: "utf8", env: childEnv(), stdio: ["ignore", "pipe", "pipe"], ...options }).trim();
}

async function runBackup() {
  const remote = requireEnv("RECOVERY_REPO_REMOTE");
  const branch = env.RECOVERY_REPO_BRANCH?.trim() || "db-backups";
  const recipients = path.resolve(env.PUBMAX_BACKUP_RECIPIENTS?.trim() || path.join(ROOT, "scripts/backup-recipients.txt"));
  const recipientCount = readFileSync(recipients, "utf8").split("\n").filter((line) => line.startsWith("age1")).length;
  if (recipientCount === 0) throw new Error("The recipients file holds no age public key.");

  const dbUrl = requireEnv("PUBMAX_BACKUP_DB_URL");
  const auth = env.PUBMAX_BACKUP_DB_AUTH?.trim() || "password";
  if (auth !== "password" && auth !== "cli-read-only") throw new Error("PUBMAX_BACKUP_DB_AUTH must be password or cli-read-only.");
  const loginConfig = auth === "cli-read-only" ? cliLoginConfig({ dbUrl, baseUrl: requireEnv("SUPABASE_URL") }) : null;
  const token = loginConfig ? requireEnv("SUPABASE_ACCESS_TOKEN") : null;
  let pgEnv = pgEnvFromUrl(dbUrl);

  const startedAt = new Date();
  const today = backupDate(startedAt);
  const baseName = `pubmax-${today}.dump.age`;
  console.log(`[backup] dump from ${pgEnv.PGHOST} with ${auth}; ${recipientCount} recipient(s); branch ${branch}; folder ${BACKUP_ROOT}/${today}`);
  if (dryRun) {
    console.log("[backup] dry run: nothing was read or written.");
    return;
  }

  const work = mkdtempSync(path.join(env.RUNNER_TEMP || os.tmpdir(), "pubmax-db-backup-"));
  try {
    // 1. Dump and verify. A client error can carry connection details, so in
    // GitHub Actions only the exit status is printed.
    const plain = path.join(work, "pubmax.dump");
    if (loginConfig) pgEnv = await cliReadOnlyPgEnv({ config: loginConfig, token });
    const dumpArgs = pgDumpArgs(plain);
    if (loginConfig) dumpArgs.push("--role=supabase_read_only_user", "--no-password");
    const runDump = () => spawnSync("pg_dump", dumpArgs, { env: { ...childEnv(), ...pgEnv }, stdio: ["ignore", "pipe", "pipe"] });
    let dump = runDump();
    // The session pooler can take a moment to learn a just-issued password.
    for (const waitMs of loginConfig?.pooler ? POOLER_CONNECT_RETRY_MS : []) {
      if (dump.error || dump.status === 0 || !/connection to server/i.test(String(dump.stderr ?? ""))) break;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      rmSync(plain, { force: true });
      dump = runDump();
    }
    if (dump.error) throw new Error("Could not run pg_dump.");
    if (dump.status !== 0) {
      if (!env.GITHUB_ACTIONS) process.stderr.write(dump.stderr);
      throw new Error(`pg_dump exited ${dump.status}. Its client must be at least the server's major version.`);
    }
    const listing = spawnSync("pg_restore", ["--list", plain], { encoding: "utf8", env: childEnv() });
    if (listing.status !== 0 || !listing.stdout.includes("TABLE DATA")) {
      throw new Error("The dump did not verify: pg_restore --list found no table data.");
    }
    const tables = listing.stdout.split("\n").filter((line) => line.includes(" TABLE DATA ")).length;

    // 2. Encrypt, then delete the plaintext before anything leaves this machine.
    const sealed = path.join(work, baseName);
    const encrypt = spawnSync("age", ["--encrypt", "--recipients-file", recipients, "--output", sealed, plain], {
      env: childEnv(),
      stdio: ["ignore", "inherit", "inherit"],
    });
    rmSync(plain, { force: true });
    if (encrypt.error || encrypt.status !== 0) throw new Error("age could not encrypt the dump.");
    if (!readFileSync(sealed).subarray(0, 21).equals(Buffer.from("age-encryption.org/v1"))) {
      throw new Error("The encrypted file has no age header.");
    }

    // 3. Build the new branch tip: this backup plus the newest older ones.
    const lease = git(["ls-remote", "--heads", remote, `refs/heads/${branch}`]).split(/\s+/)[0] || "";
    const previous = path.join(work, "previous");
    let existing = [];
    if (lease) {
      git(["clone", "--quiet", "--depth", "1", "--branch", branch, remote, previous]);
      const root = path.join(previous, BACKUP_ROOT);
      existing = existsSync(root) ? readdirSync(root) : [];
    }
    const kept = keptBackupDates(existing, today);
    const next = path.join(work, "next");
    git(["init", "--quiet", "--initial-branch", branch, next]);
    for (const date of kept.slice(1)) {
      if (existing.includes(date)) cpSync(path.join(previous, BACKUP_ROOT, date), path.join(next, BACKUP_ROOT, date), { recursive: true });
    }
    const parts = writeParts({ sourceFile: sealed, destDir: path.join(next, BACKUP_ROOT, today), baseName });
    rmSync(sealed, { force: true });

    // 4. One commit, pushed only if the branch has not moved since it was read.
    const identity = { GIT_AUTHOR_NAME: "pubmax backup", GIT_AUTHOR_EMAIL: "backup@pubmaxxing.invalid" };
    const commitEnv = { ...childEnv(), ...identity, GIT_COMMITTER_NAME: identity.GIT_AUTHOR_NAME, GIT_COMMITTER_EMAIL: identity.GIT_AUTHOR_EMAIL };
    git(["-C", next, "add", "--all"]);
    git(["-C", next, "commit", "--quiet", "--message", `backup: database ${today}, ${kept.length} kept`], { env: commitEnv });
    const head = git(["-C", next, "rev-parse", "HEAD"]);
    git(["-C", next, "push", "--quiet", `--force-with-lease=refs/heads/${branch}:${lease}`, remote, `HEAD:refs/heads/${branch}`]);
    const pushed = git(["ls-remote", "--heads", remote, `refs/heads/${branch}`]).split(/\s+/)[0];
    if (pushed !== head) throw new Error("The recovery branch does not hold the new backup after the push.");

    const bytes = parts.reduce((sum, part) => sum + statSync(path.join(next, BACKUP_ROOT, today, part)).size, 0);
    console.log(`[backup] ${tables} tables, ${bytes} encrypted bytes in ${parts.length} part(s).`);
    console.log(`[backup] kept ${kept.length}: ${kept.join(", ")}`);
    console.log("[backup] done.");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

try {
  await runBackup();
} catch (error) {
  // Only git runs through execFileSync. Its stderr names the remote and the
  // refusal, never a database credential.
  const gitStderr = error && typeof error === "object" && "stderr" in error ? String(error.stderr).trim() : null;
  const message = gitStderr !== null ? `git failed: ${gitStderr}` : error instanceof Error ? error.message : String(error);
  console.error(`[backup] FAILED: ${message}`);
  process.exit(1);
}
