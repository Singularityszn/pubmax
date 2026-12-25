import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = new URL("..", import.meta.url).pathname;

function routeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? routeFiles(path) : entry.name === "route.ts" ? [path] : [];
  });
}

const ALL_ROUTES = routeFiles(join(ROOT, "app/api"));
const APP_ROUTE_FILES = routeFiles(join(ROOT, "app"));
// ---------------------------------------------------------------------------
// Static call scanner: find JSON-emitting calls that carry an `error:` payload
// field and a 4xx/5xx status, without executing the route.
// ---------------------------------------------------------------------------

// Call names that produce a JSON Response. Local wrappers (json, jsonResponse,
// privateJson) are included so a new route cannot mint a fresh rogue envelope
// behind a helper name the sweep has seen before.

// Documented exemptions from the flat-envelope sweep. Each names what it emits
// instead and why. This list may only shrink; it is not a mute button.

// ---------------------------------------------------------------------------
// Rate-limit fence: every non-cron mutating route must reference a limiter or
// a named delegation whose helper rate-limits for it.
// ---------------------------------------------------------------------------

// Tokens that prove a route (or its named gate) consults a rate limiter.
// `preparePlanGeneration` is a delegation: lib/planGeneration.server.ts
// rate-limits generation before loading planning data. `socialCrewActor` is a delegation: lib/socialCrewHttp.ts rate-limits every
// write actor before the route body runs. `handleProfileImage*` are the same
// shape: lib/profileImageRoute.server.ts owns the per-actor budget for the
// avatar and cover slots, which take one identical journey.
// `handleProfileCoverPhoto*` is that same delegation for the cover ROTATION:
// lib/profileCoverPhotoRoute.server.ts spends a per-actor budget on every add,
// remove and reorder, and a per-actor budget on every reader flag.
// `leagueDoor` in lib/leagueHttp.server.ts checks the account and per-actor budget.
// A COMMENT IS NOT A LIMITER AND NEITHER IS AN IMPORT. The sweep below decides
// on code, and on a CALL, so a route that only NAMES a limiter in prose or on
// its import line cannot answer for a call it does not make.
//
// The stripper tracks quote state and drops `//` and `/* */`. It does NOT model
// regex literals, so a `/` inside a character class can be read as the start of
// a comment, and a regex holding an odd number of quote characters opens a
// quote that never closes.
//
// IT IS RED BY CONSTRUCTION. A source it cannot read to the end in a balanced
// state is a source it FAILED to strip, and it answers null rather than handing
// back text it did not understand. The sweep then reports that route as an
// offender. Everything else it does is deletion, and the sweep asks whether a
// limiter CALL is present in what is left, so no route with no limiter can
// pass, whether the stripper understood it or gave up.
function codeWithoutComments(source: string): string | null {
  let out = "";
  let quote: string | null = null;
  let i = 0;

  while (i < source.length) {
    const character = source[i];
    const next = source[i + 1];

    if (quote) {
      if (character === "\\") {
        out += character + (next ?? "");
        i += 2;
        continue;
      }
      if (character === quote) quote = null;
      out += character;
      i += 1;
      continue;
    }

    if (character === '"' || character === "'" || character === "`") {
      quote = character;
      out += character;
      i += 1;
      continue;
    }

    if (character === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }

    if (character === "/" && next === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      out += " ";
      continue;
    }

    out += character;
    i += 1;
  }

  return quote === null ? out : null;
}

/** True when the CODE of `source` consults a limiter or a named delegation. */
function consultsLimiter(source: string): boolean {
  const code = codeWithoutComments(source);
  return code !== null && LIMITER_TOKENS.test(code);
}

const LIMITER_TOKENS =
  /(?:\bisLimited|[a-zA-Z]+RateLimited|\bis[A-Z][a-zA-Z]*Limited|\bpreparePlanGeneration|\bsocialCrewActor|\bleagueDoor|\bbusinessCaller|\bhandleProfileImage(?:Upload|Delete|Report)|\bhandleProfileCoverPhoto(?:Upload|Delete|Move|Report))\s*\(/;

const LIMITER_HTTP_TESTED_ROUTES = new Set([
  "app/api/invite/[token]/vote/route.ts",
  "app/api/plans/[id]/shortlist/route.ts",
]);

// A ROUTE THAT ONLY EVER REFUSES SPENDS NO BUDGET.
//
// `app/api/[[...unmatched]]` is the API tree's own 404: it writes nothing, so
// there is nothing for a limiter to protect, and a durable budget read on an
// unknown address would make a typo cost more than a real request. The
// exemption is proved rather than listed -
// `__tests__/writeSurfaceCertification.test.ts` holds that route to one import
// and one refusal call per method - so it cannot hide a write. Like the
// envelope exemptions above, this list may only shrink.
const LIMITER_EXEMPT_REFUSAL_ROUTES = new Set([
  "app/api/[[...unmatched]]/route.ts",
]);

// A MUTATING ROUTE OUTSIDE app/api IS STILL A MUTATING ROUTE. `/ingest` is the
// owned PostHog proxy: anyone may POST up to 1 MB into the billed EU project
// through it, and it shipped unlimited because the sweep read `app/api` and
// nothing else, so no fence ever looked at it. The sweep now walks the whole
// `app` tree, so a mutating route cannot escape it by living outside `app/api`
// and nothing has to be listed by hand. `/ingest` is NOT an envelope route: a
// browser SDK reads its status, never a JSON body.
const MUTATING_METHODS = ["POST", "PUT", "PATCH", "DELETE"] as const;

function hasExportModifier(node: ts.Node): boolean {
  return ts.canHaveModifiers(node)
    && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
}

/** Exported route handler names, or `indirect` when the module re-exports without listing them. */
function exportedRouteHandlerNames(source: string, file: string): string[] | "indirect" {
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const names: string[] = [];

  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      if (!statement.exportClause) return "indirect";
      if (!ts.isNamedExports(statement.exportClause)) {
        names.push(statement.exportClause.name.text);
        continue;
      }
      for (const element of statement.exportClause.elements) {
        if (!element.isTypeOnly) names.push(element.name.text);
      }
      continue;
    }
    if (ts.isExportAssignment(statement)) return "indirect";
    if (!hasExportModifier(statement)) continue;
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.push(declaration.name.text);
      }
      continue;
    }
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      names.push(statement.name.text);
    }
  }

  return names;
}

// ONE ANSWER TO "DOES THIS ROUTE MUTATE": the handlers the module really
// exports. A static export scan is enough for every route today; `export *` /
// `export =` still fall back to a runtime import so an indirect handler cannot
// hide.
async function exportsMutatingHandler(load: () => Promise<unknown>): Promise<boolean> {
  const mod = (await load()) as Record<string, unknown>;
  return MUTATING_METHODS.some((method) => typeof mod[method] === "function");
}

async function routeExportsMutatingHandler(file: string, source: string): Promise<boolean> {
  const exported = exportedRouteHandlerNames(source, file);
  if (exported === "indirect") return exportsMutatingHandler(() => import(file));
  return MUTATING_METHODS.some((method) => exported.includes(method));
}

describe("app/api rate limiting (tree-wide)", () => {
  it("gates every cron route with assertCronRequest instead of a limiter", () => {
    for (const file of ALL_ROUTES.filter((path) => path.includes("/cron/"))) {
      const source = readFileSync(file, "utf8");
      expect(source, relative(ROOT, file)).toMatch(/assertCronRequest\s*\(/);
    }
  });

  it("references a rate limiter (or a named delegation) in every non-cron mutating route", async () => {
    const failures: string[] = [];
    for (const file of APP_ROUTE_FILES) {
      if (file.includes("/cron/")) continue;
      if (LIMITER_EXEMPT_REFUSAL_ROUTES.has(relative(ROOT, file))) continue;
      if (LIMITER_HTTP_TESTED_ROUTES.has(relative(ROOT, file))) continue;
      const source = readFileSync(file, "utf8");
      if (!(await routeExportsMutatingHandler(file, source))) continue;
      if (consultsLimiter(source)) continue;
      failures.push(relative(ROOT, file));
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
});
