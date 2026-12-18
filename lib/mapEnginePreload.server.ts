import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// The map shell discovers PubMap and the canvas only after it runs. These
// strings survive minification, so the prerender can name the built files.
const FAIR_PINT_MISS = "Could not load the map. Your fair pint is still here.";
const BIG_CHUNK = 100_000;

function distRoot(): string {
  const configured = process.env.NEXT_DIST_DIR?.trim() || ".next";
  return configured.startsWith("/") ? configured : join(process.cwd(), configured);
}

function assetHref(fileName: string): string {
  const id = process.env.NEXT_DEPLOYMENT_ID || process.env.DEPLOYMENT_VERSION || "";
  const path = `/_next/static/chunks/${fileName}`;
  return id ? `${path}?dpl=${id}` : path;
}

function jsFilesIn(body: string): string[] {
  return [...body.matchAll(/static\/chunks\/([a-z0-9_.-]+\.js)/g)].map((match) => match[1]);
}

function readChunk(chunksDir: string, name: string): string {
  return readFileSync(join(chunksDir, name), "utf8");
}

function bigJs(chunksDir: string, names: Iterable<string>): string[] {
  const kept: string[] = [];
  for (const name of names) {
    const path = join(chunksDir, name);
    if (!existsSync(path)) continue;
    if (statSync(path).size >= BIG_CHUNK) kept.push(name);
  }
  return kept;
}

/**
 * Hashed script URLs for the MapLibre, PubMap and canvas chunks of this build.
 * Empty outside a production prerender: tests have no client chunks yet.
 */
export function mapEngineScriptHrefs(): string[] {
  if (process.env.NODE_ENV === "test") return [];
  const root = distRoot();
  const chunksDir = join(root, "static/chunks");
  if (!existsSync(chunksDir)) return [];
  const names = discoverMapEngineChunks(root, chunksDir);
  if (names.length < 3 && process.env.NEXT_PHASE === "phase-production-build") {
    throw new Error(`Map engine preload named ${names.length} scripts: ${names.join(", ")}`);
  }
  return names.map(assetHref);
}

function discoverMapEngineChunks(root: string, chunksDir: string): string[] {
  const manifestPath = join(root, "server/app/map/page_client-reference-manifest.js");
  const manifest = existsSync(manifestPath) ? readFileSync(manifestPath, "utf8") : "";
  const all = readdirSync(chunksDir).filter((name) => name.endsWith(".js"));
  const referenced = manifest ? all.filter((name) => manifest.includes(name)) : all;
  const bySize = (name: string) => statSync(join(chunksDir, name)).size;

  let maplibre = "";
  for (const name of all) {
    if (bySize(name) < 800_000) continue;
    if (!readChunk(chunksDir, name).includes("maplibre-gl")) continue;
    if (!maplibre || bySize(name) > bySize(maplibre)) maplibre = name;
  }

  const shell = referenced
    .filter((name) => bySize(name) > 60_000 && bySize(name) < 280_000)
    .map((name) => ({ name, text: readChunk(chunksDir, name) }))
    .filter((entry) => entry.text.includes(FAIR_PINT_MISS))
    .sort((a, b) => bySize(b.name) - bySize(a.name))[0];

  let pubMap = "";
  let canvas = "";
  if (shell) {
    const marker = shell.text.indexOf(FAIR_PINT_MISS);
    const before = shell.text.slice(Math.max(0, marker - 4000), marker);
    const pubMapId = [...before.matchAll(/a\.A\((\d+)\)/g)].at(-1)?.[1];
    if (pubMapId) pubMap = largestChunk(chunksInLoader(shell.text, pubMapId, chunksDir), chunksDir);

    // loadMapCanvas is the shell function whose body is only the engine import.
    // Keep its largest body besides MapLibre. Shared module chunks in that
    // loader are not requested again, and preloading them only spends the pipe.
    for (const moduleId of shell.text.matchAll(/function\(\)\{return a\.A\((\d+)\)\}/g)) {
      const names = chunksInLoader(shell.text, moduleId[1], chunksDir).filter((name) => name !== maplibre);
      if (names.length === 0) continue;
      const biggest = largestChunk(names, chunksDir);
      if (!canvas || bySize(biggest) > bySize(canvas)) canvas = biggest;
    }
  }

  return [maplibre, canvas, pubMap].filter((name) => name.length > 0);
}

function largestChunk(names: string[], chunksDir: string): string {
  return names.reduce((best, name) => statSync(join(chunksDir, name)).size > statSync(join(chunksDir, best)).size ? name : best);
}

function chunksInLoader(source: string, moduleId: string, chunksDir: string): string[] {
  const token = `${moduleId},a=>{a.v(b=>Promise.all([`;
  const at = source.indexOf(token);
  const end = at < 0 ? -1 : source.indexOf("].map(", at);
  if (at < 0 || end < at) return [];
  return bigJs(chunksDir, jsFilesIn(source.slice(at, end)));
}
