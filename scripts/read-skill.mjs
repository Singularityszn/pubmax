#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const [name, ...extra] = process.argv.slice(2);
if (!name || extra.length || !/^[a-z0-9][a-z0-9_-]*$/i.test(name)) {
  console.error("Usage: npm run --silent agent:skill -- <skill-name>");
  process.exit(2);
}

const home = homedir();
const roots = [
  join(process.cwd(), ".agents"),
  join(home, ".agents"),
  process.env.CODEX_HOME || join(home, ".codex"),
  join(home, ".claude"),
];
function readSkill() {
  for (const root of new Set(roots)) {
    const path = join(root, "skills", name, "SKILL.md");
    try {
      const body = readFileSync(path, "utf8");
      console.error("Reading " + path);
      process.stdout.write(body);
      return;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  console.error("Missing skill " + name + ". Check the host catalog for plugin skills.");
  process.exitCode = 1;
}

readSkill();
