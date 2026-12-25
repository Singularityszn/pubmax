import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { DATE_ONLY_TIME_EVIDENCE } from "@/lib/whatson/eventNormalise.mjs";
import {
  readExistingRowsForLabels,
  runEventsRefresh,
} from "../scripts/whatson/eventsRefresh.mjs";
import {
  EVENTS_REFRESH_NODE_ARGS,
} from "../scripts/local-refresh/scheduler.mjs";

const temporaryDirs: string[] = [];
afterAll(() => {
  for (const dir of temporaryDirs) rmSync(dir, { recursive: true, force: true });
});

const tmTheatre = {
  id: "tm-theatre-1",
  name: "A Night at the Playhouse",
  url: "https://www.ticketmaster.co.uk/event/tm-theatre-1",
  dates: { start: { dateTime: "2026-08-16T19:00:00Z" } },
  classifications: [{ segment: { name: "Arts & Theatre" }, genre: { name: "Theatre" } }],
  images: [{ url: "https://img.ticketmaster.com/theatre.jpg" }],
  priceRanges: [{ currency: "GBP", min: 28 }],
  _embedded: {
    venues: [
      {
        name: "Soho Theatre",
        location: { latitude: "51.5145", longitude: "-0.132" },
      },
    ],
  },
};

describe("runEventsRefresh end to end", () => {
  const NOW_MS = Date.parse("2026-08-16T09:00:00.000Z");

  function temporaryOutPath() {
    const dir = mkdtempSync(join(tmpdir(), "events-refresh-"));
    temporaryDirs.push(dir);
    return join(dir, "events_london.json");
  }

  function ticketmasterResponse() {
    return new Response(JSON.stringify({ _embedded: { events: [tmTheatre] } }), { status: 200 });
  }

  it("writes the file with both source descriptors on a keyed run", async () => {
    const outPath = temporaryOutPath();
    const commonCalls: unknown[] = [];
    const result = await runEventsRefresh({
      argv: ["node", "eventsRefresh.mjs", "--with-common"],
      env: { TICKETMASTER_API_KEY: "test-key" },
      nowMs: NOW_MS,
      fetchImpl: (async () => ticketmasterResponse()) as unknown as typeof fetch,
      outPath,
      loadVenueIndex: () => null,
      runCommonLane: async (options) => {
        commonCalls.push(options);
        return { rows: [] };
      },
      log: () => {},
      logError: () => {},
    });

    expect(result.ok).toBe(true);
    expect(result.provider.status).toBe("wrote");
    const written = JSON.parse(readFileSync(outPath, "utf8"));
    // payload.sources is where the two source constants are read. A binding
    // that only re-exported them made this line a ReferenceError, and nothing
    // was ever written.
    expect(written.sources.map((source: { label: string }) => source.label)).toEqual([
      "Ticketmaster",
      "Context.dev registered sources",
    ]);
    expect(written.generatedAt).toBe(new Date(NOW_MS).toISOString());
    expect(written.rows).toHaveLength(1);
    expect(commonCalls).toHaveLength(1);
  });

  it("reads back one lane's own held rows, which is the per-provider clobber guard", async () => {
    const outPath = temporaryOutPath();
    const row = (id: string, label: string) => ({
      id,
      placeName: "Soho Theatre",
      kind: "event",
      startsAt: "2026-08-16T19:00:00.000Z",
      title: id,
      source: { label, url: `https://example.com/${id}` },
      observedAt: "2026-08-15T09:00:00.000Z",
      confidence: "listed",
      sourceId: id,
    });
    writeFileSync(
      outPath,
      JSON.stringify({
        generatedAt: "2026-08-15T09:00:00.000Z",
        kind: "events",
        region: "greater-london",
        rows: [row("tm-1", "Ticketmaster"), row("cd-1", "Context.dev"), row("cm-1", "common")],
      }),
    );

    expect(readExistingRowsForLabels(outPath, ["Ticketmaster"]).map((r) => r.id)).toEqual(["tm-1"]);
    expect(readExistingRowsForLabels(outPath, ["context.dev", "common"]).map((r) => r.id)).toEqual([
      "cd-1",
      "cm-1",
    ]);
    expect(readExistingRowsForLabels(outPath, [])).toEqual([]);
    expect(readExistingRowsForLabels(join(outPath, "missing.json"), ["Ticketmaster"])).toEqual([]);
  });

  it("asks every provider lane after one of them fails, and writes nothing", async () => {
    // A failed lane must not abort the others: the run owes an operator each
    // lane's own outcome. The WRITE is what the failure stops, because the file
    // is overwritten whole and a partial write publishes the failed lane empty.
    const outPath = temporaryOutPath();
    const logs: string[] = [];
    const errors: string[] = [];
    const result = await runEventsRefresh({
      argv: ["node", "eventsRefresh.mjs"],
      env: { TICKETMASTER_API_KEY: "tm-key" },
      nowMs: NOW_MS,
      fetchImpl: (async () =>
        new Response("upstream down", { status: 503 })) as unknown as typeof fetch,
      outPath,
      loadVenueIndex: () => null,
      log: (message) => logs.push(message),
      logError: (message) => errors.push(message),
    });

    expect(result.provider.status).toBe("failed");
    expect(result.provider.wrote).toBe(false);
    expect(result.provider.reason).toContain("ticketmaster");
    expect(existsSync(outPath)).toBe(false);
    // The Context.dev lane still reported its own outcome, so the log describes
    // what really happened rather than a per-provider skip that did not.
    expect(logs.some((line) => line.includes("Context.dev lane not-configured"))).toBe(true);
    expect(errors.some((line) => line.includes(`not writing ${outPath}`))).toBe(true);
  });

  it("still refuses to clobber when held Common rows are the only rows left", async () => {
    // The guard counts the rows THIS run fetched. Held Common rows are merged
    // afterwards, so one carried-over listing can never keep the count non-zero
    // and let a quiet Ticketmaster window quietly drop yesterday's provider rows.
    const outPath = temporaryOutPath();
    const held = {
      generatedAt: "2026-08-15T09:00:00.000Z",
      kind: "events",
      region: "greater-london",
      city: "london",
      sources: [],
      rows: [
        {
          id: "events-common-1",
          placeName: "The Ivy House",
          kind: "event",
          startsDate: "2026-08-16",
          timeEvidence: DATE_ONLY_TIME_EVIDENCE,
          title: "Sunday session",
          source: { label: "Common", url: "https://common.example/e/1" },
          observedAt: "2026-08-15T09:00:00.000Z",
          confidence: "listed",
          sourceId: "common-1",
        },
        {
          id: "events-tm-9",
          placeName: "Soho Theatre",
          kind: "event",
          startsAt: "2026-08-16T19:00:00.000Z",
          title: "Yesterday's provider row",
          source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/9" },
          observedAt: "2026-08-15T09:00:00.000Z",
          confidence: "listed",
          sourceId: "9",
        },
      ],
    };
    writeFileSync(outPath, JSON.stringify(held, null, 2));

    const result = await runEventsRefresh({
      argv: ["node", "eventsRefresh.mjs"],
      env: { TICKETMASTER_API_KEY: "test-key" },
      nowMs: NOW_MS,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ _embedded: { events: [] } }), {
          status: 200,
        })) as unknown as typeof fetch,
      outPath,
      loadVenueIndex: () => null,
      runCommonLane: async () => ({ rows: [] }),
      log: () => {},
      logError: () => {},
    });

    expect(result.provider.status).toBe("refused");
    const onDisk = JSON.parse(readFileSync(outPath, "utf8"));
    expect(onDisk.generatedAt).toBe("2026-08-15T09:00:00.000Z");
    expect(onDisk.rows.map((row: { id: string }) => row.id)).toEqual([
      "events-common-1",
      "events-tm-9",
    ]);
  });
});

describe("CLI entry point", () => {
  // `npm run refresh:events` and the local scheduler both spawn this script as
  // a node CLI, which resolves no tsconfig `@/*` alias. Vitest reaches the same
  // module through Vite, which resolves one - so a specifier regression inside
  // the Context.dev lane is invisible to every other test here while it kills
  // the CLI at module load. This is the fence for that.
  //
  // It spawns with the SAME flags the shipped invocations carry, taken from
  // EVENTS_REFRESH_NODE_ARGS. The lane statically imports a `.ts` module, so
  // those flags are the loader contract rather than bare `node` type stripping.

  function runCli(source: string, env: NodeJS.ProcessEnv): string {
    return String(
      execFileSync(
        process.execPath,
        [...EVENTS_REFRESH_NODE_ARGS, "--input-type=module", "-e", source],
        { cwd: process.cwd(), env, stdio: ["ignore", "pipe", "pipe"] },
      ),
    );
  }

  it("loads as a CLI and answers for the Context.dev lane", () => {
    const childEnv = { ...process.env };
    delete childEnv.CONTEXT_DEV_API_KEY;

    const stdout = runCli(
      [
        'const mod = await import("./scripts/whatson/eventsRefresh.mjs");',
        "process.stdout.write(JSON.stringify(mod.providerLaneStatus({})));",
      ].join("\n"),
      childEnv,
    );

    expect(JSON.parse(stdout)).toMatchObject({
      contextdev: "not-configured",
      ticketmaster: "not-configured",
    });
  });
});
