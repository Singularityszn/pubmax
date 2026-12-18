import "server-only";

import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Read a public script's executable bytes without allowing HTML raw-text escapes. */
function readInlineScript(file: string): string {
  const source = readFileSync(
    join(/* turbopackIgnore: true */ process.cwd(), "public", file),
    "utf8",
  );
  if (/<\/script|<!--|-->/i.test(source)) {
    throw new Error(`${file} contains an unsafe HTML script delimiter.`);
  }
  return source;
}

export function readThemeInitSource(): string {
  return readInlineScript("theme-init.js");
}

export function readMapEngineBootSource(): string {
  return readInlineScript("map-engine-boot.js");
}
