import { describe, expect, it } from "vitest";

// Contract tests for Explore launch, native onboarding and explicit
// destinations. Session revisits retain the existing Home behavior.
import {
  consumeDeepLinkBootEntry,
  decideEntry,
  hasConsumedSessionEntry,
  type EntryContext,
} from "@/lib/entryDecision";

const WEB_ROOT: EntryContext = {
  path: "/",
  isNativeShell: false,
  isStandaloneDisplay: false,
  isNativeFirstRun: false,
  sessionEntryConsumed: false,
};

describe("decideEntry", () => {
  it("web default: a browser visit at the root keeps the landing page", () => {
    expect(decideEntry(WEB_ROOT)).toEqual({ kind: "stay", reason: "web-default" });
  });

  it("returning native shell cold start at the root opens Explore", () => {
    expect(decideEntry({ ...WEB_ROOT, isNativeShell: true })).toEqual({
      kind: "route",
      href: "/map#explore",
      reason: "shell-cold-start",
    });
  });

  it("deep links bypass even when the first-run gate is open", () => {
    expect(
      decideEntry({
        ...WEB_ROOT,
        path: "/add/karan",
        isNativeShell: true,
        isNativeFirstRun: true,
      }),
    ).toEqual({ kind: "stay", reason: "deep-link" });
  });
});

describe("consumeDeepLinkBootEntry", () => {

  it("no storage: stamping is a silent no-op and boots keep the old behavior", () => {
    expect(consumeDeepLinkBootEntry("/map", null)).toBe(true);
    expect(hasConsumedSessionEntry(null)).toBe(false);
  });
});
