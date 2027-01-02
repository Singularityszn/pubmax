import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";

const codex = process.argv[2] === "--codex";
const output = codex
  ? resolve(process.argv[3] ?? "artifacts/pubmaxx-codex")
  : resolve(process.argv[2] ?? "artifacts/pubmaxx.zip");

function writeCodexMarketplace(dir) {
  const path = "./plugins/pubmaxx";
  const mcpFile = resolve(dir, "mcp.json");
  const mcp = JSON.parse(readFileSync(mcpFile, "utf8"));
  const server = mcp.mcpServers.pubmaxx;
  // Codex 0.179 rejects the OpenAI publisher extension in the portable MCP schema.
  if (server.extensions["com.openai"].auth.type !== "none") {
    throw new Error("Review the Codex connection before adding authentication.");
  }
  delete server.extensions;
  writeFileSync(mcpFile, JSON.stringify(mcp, null, 2) + "\n");
  const marketplace = {
    name: "pubmaxxing-local",
    interface: { displayName: "PUBMAXX" },
    plugins: [{
      name: "pubmaxx", category: "Travel", source: { source: "local", path },
      policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
    }],
  };
  const registry = resolve(output, ".agents/plugins/marketplace.json");
  if (existsSync(registry) && JSON.parse(readFileSync(registry, "utf8")).name !== marketplace.name) {
    throw new Error("Use a separate directory for the PUBMAXX marketplace.");
  }
  mkdirSync(dirname(registry), { recursive: true });
  cpSync(dir, resolve(output, path), { recursive: true });
  writeFileSync(registry, JSON.stringify(marketplace, null, 2) + "\n");
}
const dir = mkdtempSync(resolve(tmpdir(), "pubmaxx-plugin-"));
try {
  // The plugin format reads its skill from skills/<name>/SKILL.md. The repo keeps
  // the source outside any skills/ tree, because .agents/skills/ is the only
  // project skill root.
  const directory = codex ? "local-codex" : "openai-plugin";
  const sources = {
    "plugin.json": "plugin.json",
    "mcp.json": "mcp.json",
    "skills/pubmaxx/SKILL.md": "pubmaxx-skill.md",
  };
  const files = Object.keys(sources);
  for (const file of files) {
    const target = resolve(dir, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(new URL(`../integrations/${directory}/${sources[file]}`, import.meta.url), target);
  }
  copyFileSync(new URL("../public/brand/icon-512.png", import.meta.url), resolve(dir, "icon-512.png"));
  const plugin = JSON.parse(readFileSync(resolve(dir, "plugin.json"), "utf8"));
  const cases = plugin.extensions["com.openai"].review.test_cases;
  if (cases.positive.length !== 5 || cases.negative.length !== 3) {
    throw new Error("OpenAI requires five positive and three negative review cases.");
  }
  if (codex) {
    writeCodexMarketplace(dir);
  } else {
    const zip = execFileSync("zip", ["-qX", "-", ...files, "icon-512.png"], { cwd: dir });
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, zip);
  }
  console.log(output);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
