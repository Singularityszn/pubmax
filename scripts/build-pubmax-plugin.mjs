import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";

const output = resolve(process.argv[2] ?? "artifacts/pubmaxx.zip");
const dir = mkdtempSync(resolve(tmpdir(), "pubmaxx-plugin-"));
try {
  // The plugin format reads its skill from skills/<name>/SKILL.md. The repo keeps
  // the source outside any skills/ tree, because .agents/skills/ is the only
  // project skill root.
  const sources = {
    "plugin.json": "plugin.json",
    "mcp.json": "mcp.json",
    "skills/pubmaxx/SKILL.md": "pubmaxx-skill.md",
  };
  const files = Object.keys(sources);
  for (const file of files) {
    const target = resolve(dir, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(new URL(`../integrations/openai-plugin/${sources[file]}`, import.meta.url), target);
  }
  copyFileSync(new URL("../public/brand/icon-512.png", import.meta.url), resolve(dir, "icon-512.png"));
  const zip = execFileSync("zip", ["-qX", "-", ...files, "icon-512.png"], { cwd: dir });
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, zip);
  console.log(output);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
