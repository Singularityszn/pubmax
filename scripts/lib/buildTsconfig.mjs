import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

// Next adds `<distDir>/types` to the build tsconfig itself only when that file
// has no `extends`, and a static list cannot follow NEXT_DIST_DIR. So the build
// and `npm run typecheck` read a generated config: the base include list
// without its dist dir globs, plus the active dist dir's generated types. The
// base exclude list loses its dist dir entries, or `.next-*` would hide them.
// Turbopack cannot read a tsconfig inside the dist dir, so it lives in
// node_modules/.cache.
export function writeDistTsconfig(projectRoot, distDir, baseConfig) {
  const base = JSON.parse(readFileSync(path.join(projectRoot, baseConfig), "utf8"));
  const configDir = path.join(projectRoot, "node_modules", ".cache", "pubmax-tsconfig", path.basename(baseConfig, ".json"));
  const fromConfig = (target) => path.relative(configDir, path.resolve(projectRoot, target)).split(path.sep).join("/");
  const notDistDir = (entry) => !/^\.next[^/]*(\/|$)/.test(entry);
  const config = {
    extends: fromConfig(baseConfig),
    include: [
      ...base.include.filter(notDistDir).map(fromConfig),
      fromConfig(path.join(distDir, "types/**/*.ts")),
      fromConfig(path.join(distDir, "dev/types/**/*.ts")),
    ],
    ...(base.exclude ? { exclude: base.exclude.filter(notDistDir).map(fromConfig) } : {}),
  };
  const distKey = path.relative(projectRoot, path.resolve(projectRoot, distDir)).split(path.sep).join("/");
  const file = path.join(configDir, `${encodeURIComponent(distKey)}.json`);
  const content = `${JSON.stringify(config, null, 2)}\n`;
  let current = null;
  try {
    current = readFileSync(file, "utf8");
  } catch {}
  if (current !== content) {
    mkdirSync(configDir, { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, content);
    renameSync(temporary, file);
  }
  return path.relative(projectRoot, file).split(path.sep).join("/");
}
