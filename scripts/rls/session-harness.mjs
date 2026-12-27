/**
 * Throwaway local Postgres and PostgREST for effective RLS session tests.
 * Starts an ephemeral cluster that holds every migration and exposes SQL and
 * HTTP runners. Never touches a live Supabase project.
 */
import { spawn, execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { startMigratedCluster } from "./migratedDatabase.mjs";
import { pickPort } from "./postgresCluster.mjs";
import { findPostgresBinary, missingPostgresReason } from "./postgresHost.mjs";

export { missingPostgresReason };

function findPostgrestBin() {
  const candidates = [
    process.env.POSTGREST_BIN,
    "/opt/homebrew/bin/postgrest",
    "/usr/local/bin/postgrest",
    "/usr/bin/postgrest",
    "postgrest",
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (candidate === "postgrest") {
        execFileSync("which", [candidate], { stdio: "pipe" });
        return candidate;
      }
      if (existsSync(candidate)) return candidate;
    } catch {
      /* try next */
    }
  }
  return null;
}

function jwt(secret, sub, role = "authenticated") {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "HS256", typ: "JWT" });
  const payload = encode({
    role,
    sub,
    exp: Math.floor(Date.now() / 1000) + 300,
  });
  const signature = createHmac("sha256", secret)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

const REST_BOOT_ATTEMPTS = 5;
const REST_READY_MS = 60_000;

/**
 * Starts PostgREST on a fresh port, again on a new port if it loses the bind.
 * Readiness counts only while this process is alive, so a stranger that took
 * the port can never answer for it.
 */
async function bootPostgrest({ postgrest, env }) {
  for (let boot = 0; ; boot += 1) {
    const restPort = await pickPort();
    const restLogs = [];
    const restProc = spawn(postgrest, [], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...env, PGRST_SERVER_PORT: String(restPort) },
    });
    restProc.stdout?.on("data", (chunk) => restLogs.push(chunk.toString()));
    restProc.stderr?.on("data", (chunk) => restLogs.push(chunk.toString()));
    const closed = new Promise((resolve) => restProc.once("close", () => resolve()));
    const exited = () => restProc.exitCode !== null || restProc.signalCode !== null;

    const restBaseUrl = `http://127.0.0.1:${restPort}`;
    const giveUpAt = Date.now() + REST_READY_MS;
    while (Date.now() < giveUpAt && !exited()) {
      try {
        const response = await fetch(restBaseUrl);
        if (response.ok && !exited()) return { restProc, restLogs, restBaseUrl };
      } catch {
        /* wait for listener and schema cache */
      }
      await sleep(100);
    }
    if (!exited()) {
      restProc.kill("SIGKILL");
      await closed;
      throw new Error(`PostgREST failed to start:\n${restLogs.join("")}`);
    }
    await Promise.race([closed, sleep(2_000)]);
    if (boot + 1 < REST_BOOT_ATTEMPTS && /address (?:already )?in use/i.test(restLogs.join(""))) continue;
    throw new Error(
      `PostgREST exited with code ${restProc.exitCode ?? restProc.signalCode} before it was ready:\n${restLogs.join("")}`,
    );
  }
}

export async function startRlsSession() {
  const cluster = await startMigratedCluster({ label: "rls-session", maxConnections: 20, database: "pubmax_rls" });
  try {
    return await startRlsSessionOn(cluster);
  } catch (error) {
    cluster.stop();
    throw error;
  }
}

async function startRlsSessionOn(cluster) {
  const { psql, port, database: dbName } = cluster;

  function sql(statement, { asRole = null, sub = null } = {}) {
    // Single connection: set JWT claim + role, run statement, reset.
    // Tag the result so SET/RESET noise does not pollute parsing.
    const claim = sub ? sub.replace(/'/g, "''") : "";
    const full = [
      `select set_config('request.jwt.claim.sub', '${claim}', false);`,
      asRole ? `set role ${asRole};` : "set role none;",
      // Wrap scalar SELECTs so the only RESULT: line is the answer we parse.
      // Writes must execute as writes: wrapping DELETE in SELECT both errors and
      // can make a row-survival test pass without exercising its policy.
      statement.trimStart().toLowerCase().startsWith("select ") &&
      !statement.includes(";\n")
        ? `select 'RESULT:' || coalesce((${statement.replace(/;\s*$/, "")})::text, '');`
        : `${statement.replace(/;\s*$/, "")};`,
      "reset role;",
      "select set_config('request.jwt.claim.sub', '', false);",
    ].join("\n");
    try {
      const out = execFileSync(
        psql,
        [
          "-h", "127.0.0.1",
          "-p", String(port),
          "-U", "postgres",
          "-d", dbName,
          "-v", "ON_ERROR_STOP=1",
          "-t",
          "-A",
          "-c", full,
        ],
        { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
      );
      const lines = out.split("\n").map((l) => l.trim()).filter(Boolean);
      const resultLine = [...lines].reverse().find((l) => l.startsWith("RESULT:"));
      return {
        ok: true,
        out: resultLine ? resultLine.slice("RESULT:".length) : out.trim(),
        raw: out.trim(),
        err: "",
      };
    } catch (e) {
      const err = (e.stderr?.toString?.() || e.message || String(e)).trim();
      return { ok: false, out: (e.stdout?.toString?.() || "").trim(), err };
    }
  }

  function sqlFile(path) {
    execFileSync(
      psql,
      [
        "-h", "127.0.0.1",
        "-p", String(port),
        "-U", "postgres",
        "-d", dbName,
        "-v", "ON_ERROR_STOP=1",
        "-f", path,
      ],
      { stdio: "pipe" },
    );
  }

  const initdb = findPostgresBinary("initdb");
  const postgrest = findPostgrestBin();
  if (!postgrest) {
    throw new Error(
      "PostgreSQL is available but PostgREST is not. Install PostgREST 14 or set POSTGREST_BIN; HTTP-boundary RLS proofs may not be skipped.",
    );
  }

  const jwtSecret = "pubmax-rls-session-only-secret-32-bytes-minimum";
  const { restProc, restLogs, restBaseUrl } = await bootPostgrest({
    postgrest,
    env: {
      ...process.env,
      // Homebrew PostgREST links libpq from its standalone formula. Test hosts
      // may only have versioned PostgreSQL, whose compatible libpq lives here.
      DYLD_LIBRARY_PATH:
        process.env.DYLD_LIBRARY_PATH || join(dirname(dirname(initdb)), "lib"),
      PGRST_DB_URI: `postgres://postgres@127.0.0.1:${port}/${dbName}`,
      PGRST_DB_SCHEMAS: "public",
      PGRST_DB_ANON_ROLE: "anon",
      PGRST_JWT_SECRET: jwtSecret,
      PGRST_SERVER_HOST: "127.0.0.1",
      PGRST_DB_CHANNEL_ENABLED: "true",
    },
  });
  const serviceRoleKey = jwt(
    jwtSecret,
    "00000000-0000-4000-8000-000000000000",
    "service_role",
  );

  async function rest(path, { method = "GET", sub = null, headers = {} } = {}) {
    const upstreamPath = path.replace(/^\/rest\/v1/, "") || "/";
    const requestHeaders = { ...headers };
    if (sub) requestHeaders.Authorization = `Bearer ${jwt(jwtSecret, sub)}`;
    const response = await fetch(`${restBaseUrl}${upstreamPath}`, {
      method,
      headers: requestHeaders,
    });
    const text = await response.text();
    let body = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    return { status: response.status, body, text };
  }

  async function reloadPostgrestSchema() {
    const loadedCount = () =>
      (restLogs.join("").match(/schema cache loaded/gi) || []).length;
    const before = loadedCount();
    const notified = sql("select pg_notify('pgrst', 'reload schema')");
    if (!notified.ok) {
      throw new Error(`PostgREST schema reload notification failed: ${notified.err}`);
    }
    for (let i = 0; i < 50; i++) {
      if (loadedCount() > before) return;
      await sleep(100);
    }
    throw new Error(
      `PostgREST did not reload its schema cache:\n${restLogs.join("")}`,
    );
  }

  async function stop() {
    try {
      restProc.kill("SIGTERM");
    } catch {
      /* ignore */
    }
    await sleep(200);
    try {
      restProc.kill("SIGKILL");
    } catch {
      /* ignore */
    }
    cluster.stop();
  }

  return {
    port,
    restBaseUrl,
    serviceRoleKey,
    sql,
    sqlFile,
    rest,
    reloadPostgrestSchema,
    stop,
  };
}
