import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { readWorkingTreeCommitSha, requireDataRevision } from "@/lib/dataRevision.mjs";
import { UK_BASE_SHARD_HINTS_FILE } from "@/lib/ukBaseShardHintsFile.mjs";

async function main() {
  // The shared map readers need the revision at import time, before Next runs.
  process.env.NEXT_PUBLIC_SW_VERSION = requireDataRevision(process.env, { workingTreeSha: readWorkingTreeCommitSha() });
  const { UK_BASE_MANIFEST_PATH } = await import("@/lib/ukBasePubs");
  const { encodeUkBaseShardHints } = await import("@/lib/ukBaseShardHints");
  const readPublic = (url: string) => readFileSync(join(process.cwd(), "public", url), "utf8");
  const hints = encodeUkBaseShardHints(readPublic(UK_BASE_MANIFEST_PATH), readPublic);
  const output = join(process.cwd(), UK_BASE_SHARD_HINTS_FILE);
  const temporary = `${output}.${process.pid}.tmp`;
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(temporary, hints);
  renameSync(temporary, output);
  console.log(`UK base shard hints → ${hints.byteLength} bytes`);
}

void main();
