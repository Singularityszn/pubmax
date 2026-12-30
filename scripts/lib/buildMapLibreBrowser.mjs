import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

import { trimMapLibre } from "./maplibreUnusedModules.mjs";

// MapLibre ships its engine and worker as separate builds. Compiling the
// installed sources together lets both import a single cached copy of the
// style parser, tile decoders and geometry code.
export async function buildMapLibreBrowser(target) {
  const root = dirname(fileURLToPath(import.meta.resolve("maplibre-gl/package.json")));
  const bundle = await rolldown({
    input: {
      "maplibre-gl": fileURLToPath(new URL("./maplibreBrowserEntry.ts", import.meta.url)),
      "maplibre-gl-worker": join(root, "src/source/worker.ts"),
    },
    resolve: { alias: { "maplibre-gl": join(root, "src/index.ts") } },
    plugins: [trimMapLibre(root)],
    platform: "browser",
    tsconfig: false,
    preserveEntrySignatures: "strict",
    transform: {
      // MapLibre's StructArray sets typed views in the base constructor.
      // Emitting the subclass's type declarations would erase those views.
      assumptions: { setPublicClassFields: true },
      typescript: { removeClassFieldsWithoutInitializer: true },
      define: { "process.env.NODE_ENV": '"production"' },
    },
  });
  try {
    const { output } = await bundle.generate({
      format: "esm",
      entryFileNames: "[name].mjs",
      // Automatic splitting keeps the runtime in the shared module. A manual
      // group makes the engine wait for another request after common.mjs.
      // Rolldown also asks for a name for the empty runtime chunk it drops.
      chunkFileNames: ({ moduleIds }) => moduleIds.length ? "common.mjs" : "[name].mjs",
      minify: true,
      banner: "/*! MapLibre GL JS · BSD-3-Clause · see ../../LICENSE.txt */",
    });
    const shared = output.filter((file) => file.type === "chunk" && !file.isEntry);
    if (shared.length !== 1 || shared[0].fileName !== "common.mjs") {
      throw new Error("MapLibre must emit one shared module for the map to preload");
    }
    const hash = createHash("sha256");
    for (const file of output) hash.update(file.fileName).update(file.code);
    const id = hash.digest("hex").slice(0, 16);
    const dir = join(target, id);
    mkdirSync(dir, { recursive: true });
    for (const file of output) writeFileSync(join(dir, file.fileName), file.code);
    // The license and the build pointer have fixed URLs. Only the modules
    // belong under the version prefix that the CDN caches for one year.
    copyFileSync(join(root, "LICENSE.txt"), join(dirname(target), "LICENSE.txt"));
    const pointer = join(dirname(target), `browser-${basename(target)}.txt`);
    const temp = `${pointer}.${process.pid}.tmp`;
    writeFileSync(temp, id);
    renameSync(temp, pointer);
  } finally {
    await bundle.close();
  }
}
