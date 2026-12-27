/**
 * Preload for a data builder (`node --import`): records every file it reads, with the state each file
 * had before the read. `__tests__/helpers/buildOnce.ts` skips the next build while none of them changed.
 */
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { fileState } from "./fileState.mjs";

const { PUBMAX_TRACE_INPUTS: report } = process.env;
const root = process.cwd();
const inputs = new Map();
const { writeFileSync } = fs;

function record(target, state = fileState) {
  const file = target instanceof URL ? fileURLToPath(target) : target;
  if (typeof file !== "string") return;
  const absolute = path.resolve(file);
  // node_modules is covered by its lockfile entry in buildOnce.ts.
  if (!absolute.startsWith(root + path.sep) || absolute.includes(`${path.sep}node_modules${path.sep}`)) return;
  if (!inputs.has(absolute)) inputs.set(absolute, state(absolute));
}

for (const owner of [fs, fs.promises]) {
  for (const name of ["readFile", "readFileSync", "existsSync", "createReadStream", "open", "openSync", "readdir", "readdirSync", "stat", "statSync"]) {
    const original = owner[name];
    if (typeof original !== "function") continue;
    owner[name] = function traced(target, ...rest) {
      record(target);
      return original.call(this, target, ...rest);
    };
  }
}
syncBuiltinESMExports();

registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) record(fileURLToPath(url.replace(/[?#].*$/, "")));
    return nextLoad(url, context);
  },
});

process.on("exit", (code) => {
  if (code === 0) writeFileSync(report, JSON.stringify([...inputs]));
});
