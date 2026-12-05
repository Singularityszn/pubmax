#!/usr/bin/env node
/**
 * Load the dated drink and food price snapshots into price_snapshots and
 * price_snapshot_rows (migration 0307).
 *
 *   PRICE_SNAPSHOT_DATABASE_URL=... node scripts/import_price_snapshots.mjs
 *
 * The script reads the dated files from public/data. Run it again at any time: a
 * row already stored is kept, and the run fails if a stored row differs from
 * the file. It prints the rows per file in the file and in the table.
 */

import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIRS = ["drink_price_updates", "food_price_updates"];
const FILE = /^(drink|food)_price_updates\/prices_(\d{4})(\d{2})(\d{2})\.json$/;
const EXPECTED_FILES = [
  ...["20260711", "20260718", "20260726", "20260821", "20260921", "20261013", "20261201"]
    .map((date) => `drink_price_updates/prices_${date}.json`),
  ...["20260711", "20261013"].map((date) => `food_price_updates/prices_${date}.json`),
];

const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
const json = (value) => `${literal(JSON.stringify(value))}::jsonb`;

/** One snapshot file as the rows the tables hold. */
export function snapshotRecord(sourceFile, text) {
  const match = FILE.exec(sourceFile);
  if (!match) throw new Error(`not a dated snapshot path: ${sourceFile}`);
  const body = JSON.parse(text);
  if (!body || typeof body !== "object" || !Array.isArray(body.updates)) {
    throw new Error(`${sourceFile}: no updates array`);
  }
  const { updates, ...envelope } = body;
  updates.forEach((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`${sourceFile}: row ${index} is not an object`);
  });
  return {
    sourceFile,
    kind: match[1],
    snapshotDate: `${match[2]}-${match[3]}-${match[4]}`,
    generatedAt: typeof body.generatedAt === "string" ? body.generatedAt : null,
    envelope,
    rows: updates,
  };
}

/** One transaction that stores every record once and fails on any difference. */
export function snapshotImportSql(records) {
  const out = [
    "\\set ON_ERROR_STOP on",
    "begin;",
    "create temp table stage_snapshots (like public.price_snapshots including defaults) on commit drop;",
    "create temp table stage_rows (like public.price_snapshot_rows) on commit drop;",
  ];
  for (const record of records) {
    out.push(
      "insert into stage_snapshots (source_file, kind, snapshot_date, generated_at, envelope, row_count) values (" +
        [
          literal(record.sourceFile),
          literal(record.kind),
          `${literal(record.snapshotDate)}::date`,
          record.generatedAt === null ? "null" : `${literal(record.generatedAt)}::timestamptz`,
          json(record.envelope),
          record.rows.length,
        ].join(", ") +
        ");",
    );
    for (let start = 0; start < record.rows.length; start += 500) {
      const values = record.rows
        .slice(start, start + 500)
        .map((row, offset) => `(${literal(record.sourceFile)}, ${start + offset}, ${json(row)})`);
      out.push(`insert into stage_rows (source_file, row_index, row_data) values\n${values.join(",\n")};`);
    }
  }
  out.push(`
insert into public.price_snapshots (source_file, kind, snapshot_date, generated_at, envelope, row_count)
select source_file, kind, snapshot_date, generated_at, envelope, row_count from stage_snapshots
on conflict (source_file) do nothing;

insert into public.price_snapshot_rows (source_file, row_index, row_data)
select source_file, row_index, row_data from stage_rows
on conflict (source_file, row_index) do nothing;

do $$
declare differing integer;
begin
  select count(*) into differing
  from stage_snapshots s
  join public.price_snapshots t using (source_file)
  where (t.kind, t.snapshot_date, t.generated_at, t.envelope, t.row_count)
    is distinct from (s.kind, s.snapshot_date, s.generated_at, s.envelope, s.row_count);
  if differing > 0 then
    raise exception 'price snapshot import: % stored snapshot(s) differ from the files', differing;
  end if;

  select count(*) into differing
  from stage_rows s
  join public.price_snapshot_rows t using (source_file, row_index)
  where t.row_data is distinct from s.row_data;
  if differing > 0 then
    raise exception 'price snapshot import: % stored row(s) differ from the files', differing;
  end if;

  select count(*) into differing
  from public.price_snapshots t
  join stage_snapshots s using (source_file)
  where t.row_count <> (select count(*) from public.price_snapshot_rows r where r.source_file = t.source_file);
  if differing > 0 then
    raise exception 'price snapshot import: % snapshot(s) hold a different number of rows than the file', differing;
  end if;
end $$;

commit;

select s.source_file || '|' || s.row_count || '|' || count(r.row_index)
from public.price_snapshots s
left join public.price_snapshot_rows r using (source_file)
group by s.source_file, s.row_count
order by s.source_file;`);
  return `${out.join("\n")}\n`;
}

function snapshotRecords() {
  const paths = DIRS.flatMap((dir) => readdirSync(join(ROOT, "public/data", dir)).map((file) => `${dir}/${file}`))
    .filter((path) => FILE.test(path))
    .sort();
  const missing = EXPECTED_FILES.filter((path) => !paths.includes(path));
  const unexpected = paths.filter((path) => !EXPECTED_FILES.includes(path));
  if (missing.length || unexpected.length) {
    throw new Error(`snapshot files differ from expected set: missing [${missing.join(", ")}]; unexpected [${unexpected.join(", ")}]`);
  }
  return paths.map((path) => snapshotRecord(path, readFileSync(join(ROOT, "public/data", path), "utf8")));
}

const CONNECTION_PARAMETERS = {
  host: "PGHOST", hostaddr: "PGHOSTADDR", port: "PGPORT", user: "PGUSER",
  password: "PGPASSWORD", dbname: "PGDATABASE", service: "PGSERVICE",
  passfile: "PGPASSFILE", connect_timeout: "PGCONNECT_TIMEOUT",
  client_encoding: "PGCLIENTENCODING", options: "PGOPTIONS",
  application_name: "PGAPPNAME", sslmode: "PGSSLMODE",
  requiressl: "PGREQUIRESSL", sslcompression: "PGSSLCOMPRESSION",
  sslcert: "PGSSLCERT", sslkey: "PGSSLKEY", sslpassword: "PGSSLPASSWORD",
  sslrootcert: "PGSSLROOTCERT", sslcrl: "PGSSLCRL", sslcrldir: "PGSSLCRLDIR",
  sslsni: "PGSSLSNI", ssl_min_protocol_version: "PGSSLMINPROTOCOLVERSION",
  ssl_max_protocol_version: "PGSSLMAXPROTOCOLVERSION", sslnegotiation: "PGSSLNEGOTIATION",
  gssencmode: "PGGSSENCMODE", krbsrvname: "PGKRBSRVNAME",
  gsslib: "PGGSSLIB", channel_binding: "PGCHANNELBINDING",
  target_session_attrs: "PGTARGETSESSIONATTRS", load_balance_hosts: "PGLOADBALANCEHOSTS",
  require_auth: "PGREQUIREAUTH",
};

export function connectionEnvironment(dbUrl, inherited = process.env) {
  let connection;
  let hosts;
  try {
    const match = /^(postgres(?:ql)?:\/\/)([^/?#]*)(.*)$/i.exec(dbUrl);
    if (!match) throw new Error();
    const at = match[2].lastIndexOf("@");
    const userinfo = at < 0 ? "" : match[2].slice(0, at + 1);
    const authority = match[2].slice(at + 1);
    hosts = authority.split(",").map((host) => {
      const parts = /^(\[[^\]]+\]|[^:]*)(?::(\d*))?$/.exec(host);
      if (!parts) throw new Error();
      const name = parts[1].startsWith("[") ? parts[1].slice(1, -1) : parts[1];
      return [decodeURIComponent(name), parts[2] ?? ""];
    });
    connection = new URL(`${match[1]}${userinfo}localhost${match[3]}`);
  } catch {
    throw new Error("invalid database URL");
  }
  const env = { ...inherited };
  for (const name of Object.keys(env)) {
    if (name.startsWith("PG")) delete env[name];
  }
  Object.assign(env, {
    PGHOST: hosts.map(([host]) => host).join(","),
    PGPORT: hosts.map(([, port]) => port).join(","),
    PGUSER: decodeURIComponent(connection.username),
    PGPASSWORD: decodeURIComponent(connection.password),
    PGDATABASE: decodeURIComponent(connection.pathname.slice(1)),
  });
  for (const [name, value] of connection.searchParams) {
    if (!Object.hasOwn(CONNECTION_PARAMETERS, name)) {
      const safeName = /^[a-z_]+$/.test(name) ? name : "(invalid name)";
      throw new Error(`unsupported database connection parameter: ${safeName}`);
    }
    env[CONNECTION_PARAMETERS[name]] = value;
  }
  return env;
}

function main() {
  const records = snapshotRecords();
  const sql = snapshotImportSql(records);
  const dbUrl = process.env.PRICE_SNAPSHOT_DATABASE_URL;
  if (!dbUrl) throw new Error("set PRICE_SNAPSHOT_DATABASE_URL");
  const env = connectionEnvironment(dbUrl);
  const result = spawnSync("psql", ["-X", "-q", "-t", "-A", "-f", "-"], {
    input: sql,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env,
  });
  if (result.error || result.status !== 0) {
    const stderr = (result.stderr || "").replaceAll(dbUrl, "[redacted]");
    let safeStderr = stderr;
    const encodedPassword = /^[^:]+:\/\/[^/@:]*:([^@]*)@/.exec(dbUrl)?.[1];
    for (const secret of [env.PGPASSWORD, env.PGSSLPASSWORD, encodedPassword]) {
      if (secret) safeStderr = safeStderr.replaceAll(secret, "[redacted]");
    }
    console.error(`price snapshot import: psql failed${safeStderr ? `\n${safeStderr.trimEnd()}` : ""}`);
    process.exit(1);
  }
  const stored = result.stdout;
  const inTable = new Map(
    stored.trim().split("\n").filter(Boolean).map((line) => {
      const [file, , count] = line.split("|");
      return [file, Number(count)];
    }),
  );
  console.log("source_file\tfile_rows\ttable_rows");
  let mismatch = false;
  for (const record of records) {
    const count = inTable.get(record.sourceFile) ?? 0;
    if (count !== record.rows.length) mismatch = true;
    console.log(`${record.sourceFile}\t${record.rows.length}\t${count}`);
  }
  if (mismatch) throw new Error("a snapshot holds a different number of rows in the table than in its file");
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
