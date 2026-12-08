import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { writeDistTsconfig } from "@/scripts/lib/buildTsconfig.mjs";

const DIST_DIRS = [".next", ".next-prod", ".next-e2e", ".next-isolated/1-a", ".next-isolated_1-a"];

describe("writeDistTsconfig", () => {
  it.each([
    ["tsconfig.build.json", { include: ["app/**/*.ts", ".next/types/**/*.ts", ".next/dev/types/**/*.ts"] }],
    ["tsconfig.json", {
      include: ["**/*.ts", ".next/types/**/*.ts", ".next/dev/types/**/*.ts"],
      exclude: ["node_modules", ".next-*"],
    }],
  ])("type-checks %s with only the active dist dir's route types", (baseConfig, base) => {
    const root = mkdtempSync(join(tmpdir(), "pubmax-dist-tsconfig-"));
    const write = (file: string, content: string) => {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), content);
    };
    try {
      write("tsconfig.compiler.json", JSON.stringify({ compilerOptions: { noEmit: true } }));
      write(baseConfig, JSON.stringify({ extends: "./tsconfig.compiler.json", ...base }));
      write("app/page.ts", "export {};\n");
      for (const distDir of DIST_DIRS) write(`${distDir}/types/link.d.ts`, "export {};\n");

      const configs = new Map(DIST_DIRS.map((distDir) => [distDir, writeDistTsconfig(root, distDir, baseConfig)]));
      expect(new Set(configs.values()).size).toBe(DIST_DIRS.length);
      for (const [distDir, config] of configs) {
        const resolved = JSON.parse(execFileSync(
          process.execPath,
          [join(process.cwd(), "node_modules/typescript/bin/tsc"), "--showConfig", "-p", config],
          { cwd: root, encoding: "utf8" },
        )) as { files: string[]; compilerOptions: { noEmit?: boolean } };
        const files = resolved.files.map((file) => join(root, dirname(config), file));
        expect(files.sort(), distDir).toEqual(
          [join(root, "app/page.ts"), join(root, distDir, "types/link.d.ts")].sort(),
        );
        expect(resolved.compilerOptions.noEmit, distDir).toBe(true);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
