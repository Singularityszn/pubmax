import { describe, expect, it } from "vitest";

import {
  assessPubmaxxDisplayName,
  assessPubmaxxHandle,
} from "@/lib/pubmaxxIdentity";

describe("owner impersonation handle policy", () => {
  it.each([
    "karansdad",
    "karan_father",
    "karanmom",
    "karanfucker",
    "xkarandad",
    "karan_sdad",
    "karansdadd",
    "karansdadreal",
    "karansdadofficial",
  ])(
    "rejects handle %s",
    (handle) => {
      expect(assessPubmaxxHandle(handle)).toMatchObject({ ok: false });
    },
  );

  it.each([
    "Karan's dad",
    "Karan dad",
    "karan_dad",
    "Dad of Karan",
    "KaransDad",
    "The real karansdad",
    "Karan'sDad",
    "Karan’sDad",
    "KaransDadOfficial",
  ])(
    "rejects display name %s",
    (name) => {
      expect(assessPubmaxxDisplayName(name)).toMatchObject({ ok: false });
    },
  );
});
