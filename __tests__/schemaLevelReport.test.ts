// schema-level-report.mjs compares repo migration labels with an applied list
// by label. A later label that is applied while an earlier one is missing is
// out of order. The version in the applied list may differ from the filename.

import { existsSync, readFileSync, rmSync, statSync } from "node:fs";

import { afterEach, describe, expect, it } from "vitest";

import {
  APPLIED_LIST_SQL,
  fetchAppliedList,
} from "../scripts/qa/schema-level-report.mjs";

const temporaryRoots: string[] = [];

afterEach(() => {
  while (temporaryRoots.length > 0) {
    const dir = temporaryRoots.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("schema-level report", () => {
  it("fetches with one read-only select and does not repeat the connection string", () => {
    const url = "postgres://report:secret@db.example:5432/postgres";
    const neverRun = () => {
      throw new Error("psql must not run");
    };
    expect(() => fetchAppliedList({}, neverRun)).toThrow(/SCHEMA_LEVEL_DATABASE_URL/);
    expect(() =>
      fetchAppliedList({ SUPABASE_DB_URL: url, DATABASE_URL: url }, neverRun),
    ).toThrow(/SCHEMA_LEVEL_DATABASE_URL/);
    expect(() =>
      fetchAppliedList({ SCHEMA_LEVEL_DATABASE_URL: "host=db.example password=secret" }, neverRun),
    ).toThrow(/postgres:\/\/ URL/);

    let seen: { args: readonly string[]; pgoptions: string | undefined; serviceFile: string; service: string; mode: number } | undefined;
    const fetched = fetchAppliedList(
      { SCHEMA_LEVEL_DATABASE_URL: url, PSQL: "/not/psql" },
      (file, args, options) => {
        const serviceFile = options.env.PGSERVICEFILE;
        if (!serviceFile) throw new Error("Missing service file");
        seen = { args, pgoptions: options.env.PGOPTIONS, serviceFile, service: readFileSync(serviceFile, "utf8"), mode: statSync(serviceFile).mode & 0o777 };
        expect(file).toBe("psql");
        return "20261003050416\t0170_profiles_table_door\n";
      },
    );

    expect(fetched.text).toContain("0170_profiles_table_door");
    expect(fetched.target).toBe("db.example:5432");
    expect(fetched.target).not.toContain("secret");
    expect(seen?.args).not.toContain(url);
    expect(seen?.service).toContain("host=db.example");
    expect(seen?.service).toContain("password=secret");
    expect(seen?.mode).toBe(0o600);
    expect(existsSync(seen!.serviceFile)).toBe(false);
    expect(seen?.args).toContain(APPLIED_LIST_SQL);
    expect(APPLIED_LIST_SQL.startsWith("select ")).toBe(true);
    expect(seen?.pgoptions).toContain("default_transaction_read_only=on");

    let failure: unknown;
    try {
      fetchAppliedList({ SCHEMA_LEVEL_DATABASE_URL: url }, () => {
        throw new Error(
          `Command failed: psql ${url} --no-psqlrc\npsql: error: password authentication failed for user "report"`,
        );
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    const message = (failure as Error).message;
    expect(message).toContain("psql <SCHEMA_LEVEL_DATABASE_URL> --no-psqlrc");
    expect(message).toContain("password authentication failed");
    expect(message).not.toContain("secret");
  });

  it("redacts a decoded TLS password from psql errors", () => {
    const url = "postgres://user:other@db.example/postgres?sslpassword=fake-tls-pass";
    expect(() => fetchAppliedList({ SCHEMA_LEVEL_DATABASE_URL: url }, () => {
      throw new Error("could not use fake-tls-pass");
    })).toThrow("could not use <REDACTED>");
  });
});
