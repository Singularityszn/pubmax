import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { UK_BASE_MANIFEST_PATH } from "@/lib/ukBasePubs";
import { encodeUkBaseShardHints } from "@/lib/ukBaseShardHints";
import { UK_BASE_SHARD_HINTS_FILE } from "@/lib/ukBaseShardHintsFile.mjs";

const readPublic = (url: string) => readFileSync(join(process.cwd(), "public", url), "utf8");
const hints = encodeUkBaseShardHints(readPublic(UK_BASE_MANIFEST_PATH), readPublic);
const output = join(process.cwd(), UK_BASE_SHARD_HINTS_FILE);
mkdirSync(dirname(output), { recursive: true });
writeFileSync(`${output}.tmp`, hints);
renameSync(`${output}.tmp`, output);
console.log(`UK base shard hints → ${hints.byteLength} bytes`);
