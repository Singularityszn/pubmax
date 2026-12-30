import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, it, expect } from "vitest";

function ignoredPrefixes(): string[] {
  const source = readFileSync(join(process.cwd(), ".vercelignore"), "utf8");
  return source
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => line.replace(/^\/+/, "").replace(/\/+$/, ""));
}

function isIgnored(name: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => {
    if (pattern === name) return true;
    if (pattern.endsWith("*")) return name.startsWith(pattern.slice(0, -1));
    return false;
  });
}

describe(".vercelignore covers what a deploy would otherwise upload", () => {
  it("lists every gitignored secret-bearing path, whatever its size", () => {
    // Size is not the test for these: each can hold a credential or private
    // data, and the deploy's dirty-tree check (`git status --porcelain`) never
    // shows a gitignored file, so nothing else would see one in an upload.
    // Vercel's own default skips only `.env.local` and `.env.*.local`.
    const lines = readFileSync(join(process.cwd(), ".vercelignore"), "utf8")
      .split("\n")
      .map((line) => line.trim());
    for (const pattern of [
      ".env*",
      "*.env",
      "/.clerk/",
      "/.mcp.json",
      "/.tavily/",
      "/.context/",
      "/.codex/",
      "/.data/",
      "*.dump",
      "/pubmax-backups/",
      "/price-evidence/",
    ]) {
      expect({ pattern, listed: lines.includes(pattern) }).toEqual({ pattern, listed: true });
    }
    const patterns = ignoredPrefixes();
    for (const name of [".env", ".env.local", ".env.production", ".env.production.local"]) {
      expect({ name, listed: isIgnored(name, patterns) }).toEqual({ name, listed: true });
    }
    // The committed template carries no values and stays in the upload.
    expect(lines).toContain("!.env.example");
  });
});
