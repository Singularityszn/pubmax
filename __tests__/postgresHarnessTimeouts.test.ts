import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { postgresPoll } from "./helpers/postgresPoll";

import {
  postgresSkipReason,
  startPostgres,
  type PostgresSession,
} from "./helpers/postgres";

const skipReason = postgresSkipReason();

/** Ports the next harness port picks answer, in order, before the kernel picks again. */
const takenPorts = vi.hoisted((): number[] => []);
const postgrestPorts = vi.hoisted((): number[] => []);

vi.mock("../scripts/rls/postgresCluster.mjs", async (importOriginal) => {
  const cluster = await importOriginal<{ pickPort(): Promise<number> }>();
  return {
    ...cluster,
    pickPort: async () => postgrestPorts.shift() ?? cluster.pickPort(),
  };
});

vi.mock("node:net", async (importOriginal) => {
  const net = await importOriginal<typeof import("node:net")>();
  const createServer = ((...args: Parameters<typeof net.createServer>) => {
    const server = net.createServer(...args);
    const taken = takenPorts.shift();
    if (taken !== undefined) {
      const address = server.address.bind(server);
      server.address = () => {
        const picked = address();
        return picked && typeof picked === "object" ? { ...picked, port: taken } : picked;
      };
    }
    return server;
  }) as typeof net.createServer;
  return { ...net, default: { ...net, createServer }, createServer };
});

let database: PostgresSession | null = null;

function spawnPsql(db: PostgresSession, sql: string): ChildProcess {
  return spawn(
    db.psql,
    [...db.databaseArgs, "-v", "ON_ERROR_STOP=1", "-c", sql],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
}

async function waitForSleep(db: PostgresSession, needle: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const row = await db.sqlAsync(
      `select coalesce(wait_event, '') from pg_stat_activity
       where query like '%${needle}%' and pid <> pg_backend_pid()`,
    );
    if (row.includes("PgSleep")) return;
    await sleep(50);
  }
  throw new Error(`the holder never reached pg_sleep (${needle})`);
}

beforeAll(async () => {
  if (skipReason) return;
  database = await startPostgres({ label: "pg-timeouts" });
  database.sql(`
    create table public.hang_probe(id int primary key, n int);
    insert into public.hang_probe(id, n) values (1, 0);
  `);
});

afterAll(async () => {
  await database?.stop();
});

describe.skipIf(skipReason !== null)("postgres harness fail-fast ceilings", () => {
  it("waits for a cold SQL connection beyond the short assertion deadline", async () => {
    vi.setConfig({ expect: { poll: { timeout: 1 } } });
    try {
      await postgresPoll(() => database!.sqlAsync("select true")).toBe("t");
    } finally { vi.resetConfig(); }
  });

  it("sets lock, statement, and idle-in-transaction ceilings and keeps autovacuum off", () => {
    const db = database!;
    // current_setting pretty-prints 60s as 1min. pg_settings keeps the raw milliseconds.
    expect(db.sql(`select string_agg(name || '=' || setting || coalesce(unit, ''), '|' order by name)
      from pg_settings
      where name in (
        'autovacuum',
        'idle_in_transaction_session_timeout',
        'lock_timeout',
        'statement_timeout'
      )`))
      .toBe("autovacuum=off|idle_in_transaction_session_timeout=15000ms|lock_timeout=15000ms|statement_timeout=60000ms");
  });

  it("cancels an UPDATE waiting on an open transaction", async () => {
    const db = database!;
    const holder = spawnPsql(
      db,
      "begin; update public.hang_probe set n = 1 where id = 1; select pg_sleep(45); commit;",
    );
    try {
      await waitForSleep(db, "pg_sleep(45)");
      const started = Date.now();
      const attempt = await db.attempt("update public.hang_probe set n = 2 where id = 1");
      const elapsed = Date.now() - started;
      expect(attempt.ok).toBe(false);
      expect(attempt.said).toMatch(/lock timeout/i);
      expect(elapsed).toBeGreaterThan(10_000);
      expect(elapsed).toBeLessThan(25_000);
    } finally {
      if (holder.exitCode === null) holder.kill("SIGTERM");
    }
  });

  it("ends a session left idle in a transaction", async () => {
    const db = database!;
    const holder = spawn(
      db.psql,
      [...db.databaseArgs, "-v", "ON_ERROR_STOP=1", "-q", "-t", "-A"],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let output = "";
    holder.stdout!.setEncoding("utf8");
    holder.stdout!.on("data", (chunk: string) => { output += chunk; });
    holder.stdin!.write("begin;\nselect 'HARNESS_IDLE_HELD';\n");
    const started = Date.now();
    while (!output.includes("HARNESS_IDLE_HELD")) {
      if (Date.now() - started > 5_000) throw new Error("idle holder did not start");
      await sleep(20);
    }
    let gone = false;
    try {
      for (let attempt = 0; attempt < 80; attempt += 1) {
        const count = await db.sqlAsync(
          `select count(*) from pg_stat_activity
           where query like '%HARNESS_IDLE_HELD%' and pid <> pg_backend_pid()`,
        );
        if (count === "0") {
          gone = true;
          break;
        }
        await sleep(500);
      }
      expect(gone).toBe(true);
      const elapsed = Date.now() - started;
      expect(elapsed).toBeGreaterThan(10_000);
      expect(elapsed).toBeLessThan(25_000);
    } finally {
      if (holder.exitCode === null) holder.kill("SIGTERM");
    }
  });
});

describe.skipIf(skipReason !== null)("an RLS session boots on its own cluster", () => {
  type RlsSession = {
    port: number;
    dataDir: string;
    restBaseUrl: string;
    rest(path: string): Promise<{ status: number }>;
    sql(statement: string): { ok: boolean; out: string; err: string };
    stop(): Promise<void>;
  };
  let session: RlsSession | undefined;
  let startRlsSession: () => Promise<RlsSession>;
  let occupiedPort: number;
  const listener = createServer((_request, response) => response.writeHead(503).end());

  beforeAll(async () => {
    // @ts-expect-error Session harness is an executable MJS helper without declarations.
    const harness = await import("../scripts/rls/session-harness.mjs") as {
      startRlsSession(): Promise<RlsSession>;
    };
    startRlsSession = harness.startRlsSession;
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    const address = listener.address();
    if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
    occupiedPort = address.port;
    takenPorts.push(database!.port);
    postgrestPorts.push(occupiedPort);
    session = await startRlsSession();
  }, 240_000);

  afterAll(async () => {
    try {
      await session?.stop();
    } finally {
      listener.close();
      postgrestPorts.length = 0;
    }
  });

  it("runs on its own cluster when another cluster takes its port first", () => {
    const served = session!.sql("select current_setting('data_directory')");
    expect(served.err).toBe("");
    expect(realpathSync(served.out)).toBe(realpathSync(session!.dataDir));
    expect(session!.port).not.toBe(database!.port);
  });

  it("serves PostgREST on a new port when its first port is occupied", async () => {
    expect(new URL(session!.restBaseUrl).port).not.toBe(String(occupiedPort));
    expect((await session!.rest("/")).status).toBe(200);
    expect(postgrestPorts).toEqual([]);
  });

  it("reports the PostgREST bind error after five occupied ports", async () => {
    await session!.stop();
    session = undefined;
    postgrestPorts.push(...Array<number>(6).fill(occupiedPort));
    try {
      const startup = startRlsSession().then((started) => started.stop());
      await expect(startup).rejects.toThrow(/address (?:already )?in use/i);
      expect(postgrestPorts).toEqual([occupiedPort]);
    } finally {
      postgrestPorts.length = 0;
    }
  });
});
